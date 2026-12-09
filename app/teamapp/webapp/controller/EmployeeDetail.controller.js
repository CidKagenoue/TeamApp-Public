sap.ui.define([
    "teamapp/teamapp/controller/Employees.controller",
    "sap/ui/core/routing/History",
    "sap/ui/core/Fragment",
    "sap/ui/model/json/JSONModel",
    "sap/m/MessageToast",
    "sap/m/MessageBox",
    "teamapp/teamapp/model/api"
], (Employees, History, Fragment, JSONModel, MessageToast, MessageBox, api) => {
    "use strict";

    const BASE = "/odata/v4/admin";

    // Detailpagina van één medewerker. Hergebruikt de handlers van de lijst
    // (rol wijzigen, project roles, deactiveren, verwijderen, afwezigheden):
    // de pagina is gebonden aan emp>/current, dus getBindingContext("emp") geeft die medewerker.
    return Employees.extend("teamapp.teamapp.controller.EmployeeDetail", {

        onInit() {
            this._initModels();
            this.getView().setModel(new JSONModel({ title: "", name: "", descr: "", busy: false, error: "" }), "newSkill");
            this.getView().setModel(new JSONModel({}), "employeeEdit");
            this.getOwnerComponent().getRouter()
                .getRoute("RouteEmployeeDetail")
                .attachPatternMatched(this._onDetailMatched, this);
        },

        _onDetailMatched(oEvent) {
            this._employeeId = oEvent.getParameter("arguments").employeeId;
            const roles = this.getOwnerComponent().getModel("session").getProperty("/roles");
            this.getView().getModel("emp").setProperty("/canEditProfile", roles.includes("Admin"));
            // Functies bewerken: zelfde regel als het vroegere "Edit functions" (HR en Admin, zie AdminService)
            this.getView().getModel("emp").setProperty("/canEditFunctions", ["HR", "Admin"].some((role) => roles.includes(role)));
            this.getView().getModel("emp").setProperty("/current", null);
            this._onMatched();
        },

        // Na elke (her)laadbeurt de getoonde medewerker verversen;
        // bestaat die niet meer (bv. net verwijderd), terug naar de lijst.
        _afterLoad() {
            const current = this._all.find((e) => e.id === this._employeeId);
            if (!current) {
                this.getOwnerComponent().getRouter().navTo("RouteEmployees", {}, true);
                return;
            }
            // Skills van de medewerker: alfabetisch, met de ID van de koppeling om te verwijderen
            const skillCatalog = this._catalogs?.skills || [];
            current.skillRows = skillCatalog
                .filter(({ code }) => current.skillCodes.includes(code))
                .map(({ code, name }) => ({ code, name, linkId: current.skillLinks[code] }))
                .sort((a, b) => a.name.localeCompare(b.name));
            // Enkel skills die de medewerker nog niet heeft, komen in de keuzelijst
            current.addableSkills = skillCatalog.filter(({ code }) => !current.skillCodes.includes(code));
            // Enkel functies die de medewerker nog niet heeft, komen in de keuzelijst "Add function"
            current.addableFunctions = (this._catalogs?.functions || []).filter(({ code }) => !current.projectRoleCodes.includes(code));
            this.getView().getModel("emp").setProperty("/current", current);
        },

        onNavBack() {
            if (History.getInstance().getPreviousHash() !== undefined) {
                window.history.go(-1);
                return;
            }
            this.getOwnerComponent().getRouter().navTo("RouteEmployees", {}, true);
        },

        async onEditProfile() {
            const employee = this.getView().getModel("emp").getProperty("/current");
            this.getView().getModel("employeeEdit").setData({ ...employee, saving: false, error: "" });
            try {
                this._editProfileDialog ??= this.loadFragment({ name: "teamapp.teamapp.view.EditEmployeeProfile" }).catch(error => {
                    this._editProfileDialog = null;
                    throw error;
                });
                (await this._editProfileDialog).open();
            } catch (error) {
                this._fail(error, "empActionFailed", true);
            }
        },

        async onCancelProfile() {
            if (!this.getView().getModel("employeeEdit").getProperty("/saving")) (await this._editProfileDialog).close();
        },

        async onSaveProfile() {
            const model = this.getView().getModel("employeeEdit");
            const { id, firstName, lastName, departmentKey, location, saving } = model.getData();
            if (saving) return;
            model.setProperty("/saving", true);
            model.setProperty("/error", "");
            try {
                await api.write(BASE, `Employees(${id})`, "PATCH", {
                    firstName: firstName.trim(), lastName: lastName.trim(), department_ID: departmentKey || null, location: location.trim()
                });
                (await this._editProfileDialog).close();
                MessageToast.show(this._text("settings.employeeSaved"));
                await this._load();
            } catch (error) {
                if (!api.isAuthenticationRequired(error)) model.setProperty("/error", error.message || this._text("empActionFailed"));
            } finally {
                model.setProperty("/saving", false);
            }
        },

        // ---- Skills: de keuzelijst dient enkel om toe te voegen; daarna wordt ze leeggemaakt ----
        async onAddSkill(oEvent) {
            const item = oEvent.getParameter("selectedItem");
            if (!item) return;
            const combo = oEvent.getSource();
            const row = combo.getBindingContext("emp").getObject();
            const code = item.getKey();
            combo.setSelectedKey(null);
            combo.setValue("");
            await this._save(() => this._addSkill(row.id, code), "empSkillAdded");
        },

        // Verwijderknop in de lijst met skills
        async onRemoveSkill(oEvent) {
            const skill = oEvent.getParameter("listItem").getBindingContext("emp").getObject();
            if (!skill.linkId) return;
            await this._save(() => api.write(BASE, `EmployeeSkills(${skill.linkId})`, "DELETE"), "empSkillRemoved");
        },

        _addSkill(employeeID, code) {
            return api.write(BASE, "EmployeeSkills", "POST", { employee_ID: employeeID, skill_code: code });
        },

        // ---- Functies: toevoegen via de keuzelijst, verwijderen per rij ----
        // Zelfde backendactie als het vroegere dialoog (setEmployeeProjectRoles met de volledige lijst);
        // bestaande koppelingen (met hun seniority) blijven staan (zie admin-service.js).
        _setFunctions(employee, roleCodes) {
            return api.postAction(BASE, "setEmployeeProjectRoles", { employeeID: employee.id, roleCodes });
        },

        async onAddFunction(oEvent) {
            const item = oEvent.getParameter("selectedItem");
            if (!item) return;
            const combo = oEvent.getSource();
            const employee = this.getView().getModel("emp").getProperty("/current");
            const code = item.getKey();
            combo.setSelectedKey(null);
            combo.setValue("");
            await this._save(() => this._setFunctions(employee, [...employee.projectRoleCodes, code]), "empFunctionAdded");
            // Nieuwe rij: seniority is leeg ("-"); de keuzelijst krijgt meteen de focus
            const row = this.byId("empDetailFunctionsTable").getItems()
                .find((entry) => entry.getBindingContext("emp")?.getProperty("code") === code);
            if (row) setTimeout(() => row.getCells()[1].focus());
        },

        onRemoveFunction(oEvent) {
            const row = oEvent.getSource().getBindingContext("emp").getObject();
            const employee = this.getView().getModel("emp").getProperty("/current");
            const remove = () => this._save(() => this._setFunctions(employee,
                employee.projectRoleCodes.filter((code) => code !== row.code)), "empFunctionRemoved");
            // Zonder seniority meteen verwijderen, anders eerst bevestigen (de seniority gaat mee weg)
            if (!row.seniorityKey) return remove();
            MessageBox.confirm(this._text("empRemoveFunctionConfirm", [row.name, row.seniorityName]), {
                onClose: (action) => action === MessageBox.Action.OK && remove()
            });
        },

        // ---- Seniority per functie (rij in de tabel Functions): bewaren bij wijzigen ----
        async onFunctionSeniorityChange(oEvent) {
            const row = oEvent.getSource().getBindingContext("emp").getObject();
            const key = oEvent.getParameter("selectedItem")?.getKey() || "";
            if (!row.linkId || key === row.seniorityKey) return;
            await this._save(() => api.write(BASE, `EmployeeFunctions(${row.linkId})`, "PATCH",
                { seniority_code: key || null }), "empSenioritySaved");
        },

        // Bewaren, toast tonen, servermelding tonen bij fout en altijd herladen
        // (zo toont de pagina weer de echte toestand, ook na een fout).
        async _save(action, toastKey) {
            const state = this.getView().getModel("loadState");
            if (state.getProperty("/loading")) return;
            state.setProperty("/loading", true);
            try {
                await action();
                MessageToast.show(this._text(toastKey));
            } catch (error) {
                this._fail(error, "empActionFailed", true);
            }
            await this._load();
        },

        // ---- Nieuwe skill of functie aan de catalogus toevoegen (HR/Admin) en meteen aan deze medewerker geven ----
        // Eén dialoog met dezelfde velden als "Add · Skills" in Admin settings: naam en optionele beschrijving
        _catalogKinds() {
            const employee = () => this.getView().getModel("emp").getProperty("/current");
            return {
                skill: {
                    title: "settings.skills", entity: "Skills", catalog: () => this._catalogs?.skills || [],
                    owned: () => employee()?.skillCodes || [], give: (code) => this._addSkill(employee().id, code),
                    length: "empSkillNameLength", created: "empSkillCreated", exists: "empSkillExistsAdded", owns: "empSkillExistsOwned"
                },
                // Functie: zelfde catalogus als "Add function" en Role requirements; seniority blijft leeg
                function: {
                    title: "empFunction", entity: "ProjectRoles", catalog: () => this._catalogs?.functions || [],
                    owned: () => employee()?.projectRoleCodes || [],
                    give: (code) => this._setFunctions(employee(), [...employee().projectRoleCodes, code]),
                    length: "empFunctionNameLength", created: "empFunctionCreated", exists: "empFunctionExistsAdded",
                    owns: "empFunctionExistsOwned"
                }
            };
        },

        onNewSkill() { return this._openCatalogDialog("skill"); },

        onNewFunction() { return this._openCatalogDialog("function"); },

        async _openCatalogDialog(kind) {
            this.getView().getModel("newSkill").setData({
                kind, title: this._text("settings.addItem", [this._text(this._catalogKinds()[kind].title)]),
                name: "", descr: "", busy: false, error: ""
            });
            try {
                if (!this._newSkillDialog) {
                    this._newSkillDialog = await Fragment.load({
                        id: this.getView().getId(),
                        name: "teamapp.teamapp.view.EmployeeSkillDialog",
                        controller: this
                    });
                    this.getView().addDependent(this._newSkillDialog);
                }
                this._newSkillDialog.open();
            } catch (error) {
                this._fail(error, "empActionFailed", true);
            }
        },

        onCancelNewSkill() { this._newSkillDialog.close(); },

        async onCreateSkill() {
            const model = this.getView().getModel("newSkill");
            const kind = this._catalogKinds()[model.getProperty("/kind") || "skill"];
            const name = (model.getProperty("/name") || "").trim();
            if (model.getProperty("/busy")) return;
            if (!name) {
                model.setProperty("/error", this._text("settings.nameRequired"));
                return;
            }
            if (name.length < 2 || name.length > 60) {
                model.setProperty("/error", this._text(kind.length));
                return;
            }
            // Bestaat de naam al (hoofdletters maken niet uit), dan krijgt de medewerker het bestaande item
            const existing = kind.catalog().find((item) => item.name?.toLowerCase() === name.toLowerCase());
            if (existing && kind.owned().includes(existing.code)) {
                model.setProperty("/error", this._text(kind.owns));
                return;
            }
            model.setProperty("/busy", true);
            model.setProperty("/error", "");
            try {
                if (existing) {
                    await kind.give(existing.code);
                    this._newSkillDialog.close();
                    MessageToast.show(this._text(kind.exists));
                    await this._load();
                    return;
                }
                const descr = (model.getProperty("/descr") || "").trim() || null;
                const created = await api.write(BASE, kind.entity, "POST", { name, descr });
                if (created?.code) await kind.give(created.code);
                this._newSkillDialog.close();
                MessageToast.show(this._text(kind.created));
                await this._load();
            } catch (error) {
                if (api.isAuthenticationRequired(error)) return;
                model.setProperty("/error", error.message || this._text("empActionFailed"));
            } finally {
                model.setProperty("/busy", false);
            }
        }
    });
});
