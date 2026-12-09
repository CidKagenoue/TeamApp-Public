sap.ui.define([
    "sap/ui/core/mvc/Controller",
    "sap/ui/core/Fragment",
    "sap/ui/core/format/DateFormat",
    "sap/ui/model/json/JSONModel",
    "sap/m/MessageBox",
    "sap/m/MessageToast",
    "teamapp/teamapp/model/api"
], (Controller, Fragment, DateFormat, JSONModel, MessageBox, MessageToast, api) => {
    "use strict";

    const periodFormat = DateFormat.getDateInstance({ pattern: "d MMM yyyy", UTC: true });
    const DAY_KEYS = { MON: "dayMon", TUE: "dayTue", WED: "dayWed", THU: "dayThu", FRI: "dayFri" };
    const ALL = "ALL";
    const ACTIVE = "ACTIVE";
    const INACTIVE = "INACTIVE";
    const BASE = "/odata/v4/admin";
    const URL = `${BASE}/Employees`
        + "?$expand=role($select=code,name),department($select=ID,name)"
        + "&$orderby=lastName,firstName";

    return Controller.extend("teamapp.teamapp.controller.Employees", {

        onInit() {
            this._initModels();
            this.getOwnerComponent().getRouter()
                .getRoute("RouteEmployees")
                .attachPatternMatched(this._onMatched, this);
        },

        // Gedeeld met de detailpagina (EmployeeDetail breidt deze controller uit)
        _initModels() {
            this._all = [];
            this.getView().setModel(new JSONModel({
                visible: [], search: "", roleKey: ALL, departmentKey: ALL, statusKey: ALL,
                functionKey: ALL, seniorityKey: ALL,
                roleOptions: [], departmentOptions: [], statusOptions: this._statusOptions(),
                functionFilterOptions: [], seniorityFilterOptions: [],
                rowRoles: [], rowDepartments: [], skillOptions: [], rowSeniorities: [],
                count: "", canViewAbsences: false, canDeleteEmployee: false,
                // Filterpaneel: zelfde gedrag als Absence requests (standaard dicht, aantal actieve filters op de knop)
                filtersOpen: false, filterCount: 0, filtersLabel: this._text("hrAbsences.filters")
            }), "emp");
            this.getView().setModel(new JSONModel({}), "new");
            this.getView().setModel(new JSONModel({ loading: false, error: false }), "loadState");
        },

        _statusOptions() {
            return [
                { key: ALL, text: this._text("empStatusAll") },
                { key: ACTIVE, text: this._text("empStatusActive") },
                { key: INACTIVE, text: this._text("empStatusInactive") }
            ];
        },

        _onMatched() {
            this.getOwnerComponent().getSessionPromise()
                .then((user) => user && this._load())
                .catch((error) => this._failLoad(error));
        },

        onRetry() {
            this._load();
        },

        async _load() {
            const state = this.getView().getModel("loadState");
            state.setData({ loading: true, error: false });
            try {
                const session = await this.getOwnerComponent().getSessionPromise();
                this._userId = session?.userId;
                const sessionRoles = session?.roles || [];
                const isHR = sessionRoles.includes("HR");
                const model = this.getView().getModel("emp");
                model.setProperty("/canViewAbsences", isHR);
                model.setProperty("/canOpenCalendar", isHR || sessionRoles.includes("LeadEmployee"));
                model.setProperty("/canDeleteEmployee", sessionRoles.includes("Admin") && !isHR);
                const [data, counts, roles, departments, projectRoles, functionLinks, assignments,
                    skills, seniorities, employeeSkills] = await Promise.all([
                    api.request(URL),
                    api.request(`${BASE}/teamCounts()`),
                    api.request(`${BASE}/Roles?$select=code,name&$orderby=name`),
                    api.request(`${BASE}/Departments?$select=ID,name&$orderby=name`),
                    api.request(BASE + "/ProjectRoles?$select=code,name&$orderby=name"),
                    api.request(`${BASE}/EmployeeFunctions?$select=ID,employee_ID,projectRole_code,seniority_code`),
                    api.request(`${BASE}/teamAssignments()`),
                    api.request(`${BASE}/Skills?$select=code,name&$orderby=name`),
                    api.request(`${BASE}/Seniorities?$select=code,name`),
                    api.request(`${BASE}/EmployeeSkills?$select=ID,employee_ID,skill_code`)
                ]);
                model.setProperty("/rowRoles", [{ key: "", text: "-" }]
                    .concat((roles.value || []).map((r) => ({ key: r.code, text: r.name }))));
                model.setProperty("/rowDepartments", [{ key: "", text: "-" }]
                    .concat((departments.value || []).map((d) => ({ key: d.ID, text: d.name }))));
                const catalog = projectRoles.value || [];
                model.setProperty("/projectRoleOptions", catalog);
                // Per medewerker: functie-code -> koppeling (ID + seniority van die functie)
                const functionsOf = new Map();
                (functionLinks?.value || []).forEach(({ ID, employee_ID, projectRole_code, seniority_code }) => {
                    if (!functionsOf.has(employee_ID)) functionsOf.set(employee_ID, new Map());
                    functionsOf.get(employee_ID).set(projectRole_code, { linkId: ID, seniorityKey: seniority_code || "" });
                });

                const skillCatalog = skills?.value || [];
                const seniorityCatalog = seniorities?.value || [];
                model.setProperty("/skillOptions", skillCatalog);
                model.setProperty("/rowSeniorities", [{ key: "", text: "-" }]
                    .concat(seniorityCatalog.map((s) => ({ key: s.code, text: s.name }))));
                this._catalogs = { functions: catalog, skills: skillCatalog, seniorities: seniorityCatalog };
                const seniorityNames = new Map(seniorityCatalog.map(({ code, name }) => [code, name]));
                // Per medewerker: skill-code -> ID van de koppeling (nodig om te verwijderen)
                const skillLinksOf = new Map();
                (employeeSkills?.value || []).forEach(({ ID, employee_ID, skill_code }) => {
                    if (!skillLinksOf.has(employee_ID)) skillLinksOf.set(employee_ID, {});
                    skillLinksOf.get(employee_ID)[skill_code] = ID;
                });

                const teamsOf = Object.fromEntries((counts.value || []).map((c) => [c.employeeID, c.teams]));
                const assignmentsOf = new Map();
                (assignments.value || []).forEach((a) => {
                    if (!assignmentsOf.has(a.employeeID)) assignmentsOf.set(a.employeeID, []);
                    assignmentsOf.get(a.employeeID).push({ text: this._assignmentText(a), ...this._assignmentParts(a) });
                });
                this._all = (data.value || []).map((e) => {
                    const active = e.active !== false;
                    const links = functionsOf.get(e.ID) || new Map();
                    // Functie en seniority blijven aparte gegevens; enkel "label" combineert ze.
                    const functionRows = catalog.filter(({ code }) => links.has(code)).map(({ code, name }) => {
                        const { linkId, seniorityKey } = links.get(code);
                        const seniorityName = seniorityNames.get(seniorityKey) || "";
                        return { code, name, linkId, seniorityKey, seniorityName, label: [seniorityName, name].filter(Boolean).join(" · ") };
                    });
                    const functionLabels = functionRows.map(({ label }) => label);
                    const skillLinks = skillLinksOf.get(e.ID) || {};
                    const ownSkills = skillCatalog.filter(({ code }) => code in skillLinks);
                    return {
                        id: e.ID,
                        firstName: e.firstName || "",
                        lastName: e.lastName || "",
                        name: [e.firstName, e.lastName].filter(Boolean).join(" ") || e.userId,
                        email: e.email || "",
                        roleKey: e.role?.code || "",
                        roleName: e.role?.name || "",
                        departmentKey: e.department?.ID || "",
                        departmentName: e.department?.name || "",
                        location: e.location || "",
                        projectRoleCodes: functionRows.map(({ code }) => code),
                        projectRoleLabels: functionLabels.join(", "),
                        functionsShort: this._functionsShort(functionLabels),
                        functionRows,
                        skillCodes: ownSkills.map(({ code }) => code),
                        skillLinks,
                        skillLabels: ownSkills.map(({ name }) => name).join(", "),
                        teams: teamsOf[e.ID] || 0,
                        assignments: assignmentsOf.get(e.ID) || [],
                        active,
                        statusText: this._text(active ? "empStatusActive" : "empStatusInactive"),
                        statusState: active ? "Success" : "Error",
                        statusIcon: active ? "sap-icon://sys-enter-2" : "sap-icon://decline",
                        actionText: this._text(active ? "empDeactivate" : "empReactivate"),
                        actionType: active ? "Reject" : "Default",
                        canAct: e.userId !== this._userId
                    };
                });
                this._afterLoad();
                state.setProperty("/loading", false);
            } catch (error) {
                this._failLoad(error);
            }
        },

        // Lijst: filters opbouwen en toepassen. De detailpagina overschrijft dit.
        _afterLoad() {
            this._buildOptions();
            this._apply();
        },

        // Lijst toont max. 2 functies, de rest als "+n"; de volledige lijst staat op de detailpagina
        _functionsShort(names) {
            if (names.length <= 2) return names.join(", ");
            return `${names.slice(0, 2).join(", ")} ${this._text("empMoreFunctions", [names.length - 2])}`;
        },

        // Laadfout: melding in de pagina met "Try again" in plaats van een popup
        _failLoad(error) {
            this.getView().getModel("loadState").setData({
                loading: false,
                error: !api.isAuthenticationRequired(error)
            });
        },

        _buildOptions() {
            const model = this.getView().getModel("emp");
            const options = (keyProp, nameProp) => {
                const seen = new Map();
                this._all.forEach((e) => { if (e[keyProp]) seen.set(e[keyProp], e[nameProp]); });
                return [{ key: ALL, text: this._text("empAll") }]
                    .concat([...seen].map(([key, text]) => ({ key, text }))
                        .sort((a, b) => a.text.localeCompare(b.text)));
            };
            model.setProperty("/roleOptions", options("roleKey", "roleName"));
            model.setProperty("/departmentOptions", options("departmentKey", "departmentName"));
            // Functie en seniority: alle waarden uit de lijsten, niet enkel de gebruikte
            const all = [{ key: ALL, text: this._text("empAll") }];
            const fromCatalog = (list) => all.concat((list || []).map(({ code, name }) => ({ key: code, text: name })));
            model.setProperty("/functionFilterOptions", fromCatalog(this._catalogs?.functions));
            model.setProperty("/seniorityFilterOptions", fromCatalog(this._catalogs?.seniorities));
        },

        _apply() {
            const model = this.getView().getModel("emp");
            const q = (model.getProperty("/search") || "").trim().toLowerCase();
            const role = model.getProperty("/roleKey");
            const department = model.getProperty("/departmentKey");
            const status = model.getProperty("/statusKey");
            const fn = model.getProperty("/functionKey") || ALL;
            const seniority = model.getProperty("/seniorityKey") || ALL;

            const visible = this._all.filter((e) =>
                (role === ALL || e.roleKey === role)
                && (department === ALL || e.departmentKey === department)
                && (status === ALL || (status === ACTIVE ? e.active : !e.active))
                && ((fn === ALL && seniority === ALL) || e.functionRows.some((row) =>
                    (fn === ALL || row.code === fn) && (seniority === ALL || row.seniorityKey === seniority)))
                && (!q || e.name.toLowerCase().includes(q) || e.email.toLowerCase().includes(q)));

            model.setProperty("/visible", visible);
            model.setProperty("/count", this._text("empShowing", [visible.length, this._all.length]));
            const filterCount = [q, role !== ALL, department !== ALL, status !== ALL, fn !== ALL, seniority !== ALL]
                .filter(Boolean).length;
            model.setProperty("/filterCount", filterCount);
            model.setProperty("/filtersLabel", filterCount
                ? this._text("hrAbsences.queueCount", [this._text("hrAbsences.filters"), filterCount])
                : this._text("hrAbsences.filters"));
        },

        onToggleFilters() {
            const model = this.getView().getModel("emp");
            model.setProperty("/filtersOpen", !model.getProperty("/filtersOpen"));
        },

        // Alle filters terug naar "All"/leeg en de lijst (en "Showing x of y") opnieuw opbouwen
        onClearFilters() {
            const model = this.getView().getModel("emp");
            ["/roleKey", "/departmentKey", "/statusKey", "/functionKey", "/seniorityKey"]
                .forEach((path) => model.setProperty(path, ALL));
            model.setProperty("/search", "");
            this._apply();
        },

        onSearch(oEvent) {
            const value = oEvent.getParameter("newValue") ?? oEvent.getParameter("query") ?? "";
            this.getView().getModel("emp").setProperty("/search", value);
            this._apply();
        },

        onFilter() { this._apply(); },

        // ---- Rol wijzigen ----
        async onRoleChange(oEvent) {
            const row = oEvent.getSource().getBindingContext("emp").getObject();
            const key = oEvent.getParameter("selectedItem").getKey();
            if (!key || key === row.roleKey) {
                await this._load();
                return;
            }
            try {
                await api.write(BASE, `Employees(${row.id})`, "PATCH", { role_code: key });
                MessageToast.show(this._text("empRoleChanged"));
            } catch (error) {
                this._fail(error, "empActionFailed", true);
            }
            await this._load();
        },

        // Rij (chevron) opent de detailpagina met de acties
        onOpenDetail(oEvent) {
            const row = oEvent.getSource().getBindingContext("emp").getObject();
            this.getOwnerComponent().getRouter().navTo("RouteEmployeeDetail", { employeeId: row.id });
        },

        // Agenda van deze medewerker openen
        onOpenCalendar(oEvent) {
            const row = oEvent.getSource().getBindingContext("emp").getObject();
            this.getOwnerComponent().getRouter().navTo("RouteEmployeeCalendar", { employeeId: row.id });
        },

        onOpenAbsences(event) {
            const employee = event.getSource().getBindingContext("emp").getObject();
            this.getOwnerComponent().getRouter().navTo("RouteHRAbsences", { "?query": { employee: employee.id } });
        },

        // ---- Deactiveren / heractiveren ----
        onToggleActive(oEvent) {
            const row = oEvent.getSource().getBindingContext("emp").getObject();
            if (!row.active) {
                this._run(row, "reactivate", "empReactivated");
                return;
            }
            MessageBox.confirm(this._text("empDeactivateConfirm", [row.name]), {
                onClose: (action) => {
                    if (action === MessageBox.Action.OK) {
                        this._run(row, "deactivate", "empDeactivated");
                    }
                }
            });
        },

        async _run(row, action, toastKey) {
            try {
                await api.postAction(BASE, `Employees(${row.id})/AdminService.${action}`, {});
                MessageToast.show(this._text(toastKey));
                await this._load();
            } catch (error) {
                this._fail(error, "empActionFailed", true);
            }
        },

        // ---- Verwijderen ----
        onDelete(oEvent) {
            if (!this.getView().getModel("emp").getProperty("/canDeleteEmployee")) return;
            const row = oEvent.getSource().getBindingContext("emp").getObject();
            MessageBox.confirm(this._text("empDeleteConfirm", [row.name]), {
                onClose: async (action) => {
                    if (action !== MessageBox.Action.OK) return;
                    try {
                        await api.write(BASE, `Employees(${row.id})`, "DELETE");
                        MessageToast.show(this._text("empDeletedToast"));
                        await this._load();
                    } catch (error) {
                        this._fail(error, "empActionFailed", true);
                    }
                }
            });
        },

        // ---- Nieuwe medewerker ----
        async onNewEmployee() {
            this.getView().getModel("new").setData({
                firstName: "", lastName: "", email: "", roleKey: "", departmentKey: "", location: ""
            });
            if (!this._dialog) {
                this._dialog = await Fragment.load({
                    id: this.getView().getId(),
                    name: "teamapp.teamapp.view.EmployeeDialog",
                    controller: this
                });
                this.getView().addDependent(this._dialog);
            }
            this._dialog.open();
        },

        onCancelDialog() { this._dialog.close(); },

        async onCreateEmployee() {
            const d = this.getView().getModel("new").getData();
            if (!d.firstName.trim() || !d.lastName.trim()) {
                MessageToast.show(this._text("empNameRequired"));
                return;
            }
            if (!d.email.includes("@")) {
                MessageToast.show(this._text("empEmailRequired"));
                return;
            }
            if (!d.roleKey) {
                MessageToast.show(this._text("empRoleRequired"));
                return;
            }
            try {
                await api.write(BASE, "Employees", "POST", {
                    firstName: d.firstName,
                    lastName: d.lastName,
                    email: d.email,
                    role_code: d.roleKey,
                    department_ID: d.departmentKey || null,
                    location: d.location
                });
                this._dialog.close();
                MessageToast.show(this._text("empCreated"));
                await this._load();
            } catch (error) {
                this._fail(error, "empActionFailed", true);
            }
        },

        // showServerMessage: toon de reden van de server (bv. "Deactivate instead of deleting")
        _fail(error, key, showServerMessage) {
            if (api.isAuthenticationRequired(error)) return;
            MessageBox.error(showServerMessage && error.message ? error.message : this._text(key));
        },

        // "Team · 1 Sep 2026 – 31 Dec 2026 · Mon, Tue" (#437)
        _assignmentText(a) {
            const { project, period, days } = this._assignmentParts(a);
            return [project, period, days].filter(Boolean).join(" · ");
        },

        // Losse delen voor de tabel Projects op de detailpagina
        _assignmentParts(a) {
            return {
                project: a.teamName || "",
                period: periodFormat.format(new Date(a.startDate)) + " – " + periodFormat.format(new Date(a.endDate)),
                days: (a.weekdays || []).map((d) => this._text(DAY_KEYS[d])).join(", ")
            };
        },

        _text(key, args) {
            return this.getOwnerComponent().getModel("i18n").getResourceBundle().getText(key, args);
        }
    });
});
