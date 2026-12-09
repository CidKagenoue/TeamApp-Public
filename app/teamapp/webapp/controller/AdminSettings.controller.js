sap.ui.define([
    "sap/ui/core/mvc/Controller",
    "sap/ui/model/json/JSONModel",
    "sap/m/MessageBox",
    "sap/m/MessageToast",
    "teamapp/teamapp/model/api"
], (Controller, JSONModel, MessageBox, MessageToast, api) => {
    "use strict";

    const BASE = "/odata/v4/admin";
    const SECTIONS = {
        skills: "Skills", seniorities: "Seniorities", projectRoles: "ProjectRoles", departments: "Departments",
        leaveTypes: "AbsenceTypes", balances: "LeaveEntitlements", closures: "OfficeClosures"
    };
    const nameOf = employee => [employee.firstName, employee.lastName].filter(Boolean).join(" ") || employee.userId;
    const odataString = value => `'${encodeURIComponent(String(value).replaceAll("'", "''"))}'`;
    const integer = (value, min, max) => value !== "" && Number.isInteger(Number(value)) && Number(value) >= min && Number(value) <= max;
    const validDays = value => value !== "" && Number.isFinite(Number(value)) && Number(value) >= 0 && Number(value) <= 366;
    const isoDate = value => {
        const date = new Date(`${value}T00:00:00Z`);
        return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
    };

    async function readRows(path) {
        const rows = [];
        let next = `${BASE}/${path}`;
        while (next) {
            const result = await api.request(next, { cache: "no-store" });
            rows.push(...(result.value || []));
            const link = result["@odata.nextLink"];
            const url = link && new URL(link, new URL(next, window.location.origin));
            next = url ? url.pathname + url.search : "";
        }
        return rows;
    }

    return Controller.extend("teamapp.teamapp.controller.AdminSettings", {
        onInit() {
            this._loadNumber = 0;
            this._state = new JSONModel({
                section: "skills", sections: Object.keys(SECTIONS).map(key => ({ key, text: this._text("settings." + key) })),
                rows: [], employees: [], leaveTypes: [], employee: "", search: "", loading: false, error: ""
            });
            this._form = new JSONModel({});
            this.getView().setModel(this._state, "settings");
            this.getView().setModel(this._form, "settingsForm");
            this._route = this.getOwnerComponent().getRouter().getRoute("RouteAdminSettings");
            this._route.attachPatternMatched(this._onMatched, this);
        },

        onExit() {
            this._loadNumber++;
            this._route.detachPatternMatched(this._onMatched, this);
        },

        _onMatched() {
            const component = this.getOwnerComponent();
            if (!component.getModel("session").getProperty("/roles").includes("Admin")) {
                component.getRouter().navTo("RouteHome", {}, true);
                return;
            }
            return this._load();
        },

        onSectionChange(event) {
            this._state.setProperty("/section", event.getSource().getSelectedKey());
            this._state.setProperty("/search", "");
            return this._load();
        },

        onEmployeeChange(event) {
            const picker = event.getSource();
            const key = picker.getSelectedKey();
            this._state.setProperty("/employee", key);
            if (!key) picker.setValue("");
            return this._load();
        },

        onRetry() { return this._load(); },

        onSearch(event) {
            this._state.setProperty("/search", event.getParameter("newValue") ?? event.getParameter("query") ?? "");
            this._applySearch();
        },

        _applySearch() {
            const needle = this._state.getProperty("/search").trim().toLocaleLowerCase();
            this._state.setProperty("/rows", (this._rows || []).filter(row =>
                [row.title, row.subtitle].join(" ").toLocaleLowerCase().includes(needle)));
        },

        async _load() {
            const version = ++this._loadNumber;
            const { section, employee } = this._state.getData();
            this._state.setProperty("/error", "");
            this._state.setProperty("/loading", true);
            this._rows = [];
            this._applySearch();
            try {
                let rows;
                if (section === "balances") {
                    const filter = employee ? "?$filter=" + encodeURIComponent(`employee_ID eq ${employee}`) : "";
                    const [employees, leaveTypes, annual, quarterly] = await Promise.all([
                        readRows("Employees?$select=ID,firstName,lastName,userId&$orderby=firstName,lastName"),
                        readRows("AbsenceTypes?$select=code,name,maxDaysPerQuarter&$orderby=name"),
                        employee ? readRows("LeaveEntitlements" + filter) : [],
                        employee ? readRows("QuarterlyLeaveEntitlements" + filter) : []
                    ]);
                    if (version !== this._loadNumber) return;
                    const names = new Map(leaveTypes.map(row => [row.code, row.name]));
                    this._state.setProperty("/employees", employees.map(row => ({ key: row.ID, text: nameOf(row) })));
                    this._state.setProperty("/leaveTypes", leaveTypes);
                    rows = [...annual, ...quarterly].map(row => ({
                        ...row, title: names.get(row.type_code) || row.type_code,
                        subtitle: this._text("settings.balanceSummary", [
                            row.quarter ? this._text("settings.quarterYear", [row.quarter, row.year]) : row.year,
                            Number(row.days)
                        ])
                    })).sort((a, b) => b.year - a.year || a.title.localeCompare(b.title) || (b.quarter || 0) - (a.quarter || 0));
                } else {
                    const closures = section === "closures";
                    const values = await readRows(SECTIONS[section] + (closures ? "?$orderby=date desc" : "?$orderby=name"));
                    rows = values.map(row => ({
                        ...row, title: row.name, subtitle: closures ? row.date : row.descr || "",
                        disabled: section === "leaveTypes" && !row.requestable
                    }));
                }
                if (version !== this._loadNumber) return;
                this._state.setSizeLimit(Math.max(100, rows.length, this._state.getProperty("/employees").length,
                    this._state.getProperty("/leaveTypes").length));
                this._rows = rows;
                this._applySearch();
            } catch (error) {
                if (version === this._loadNumber && !api.isAuthenticationRequired(error)) {
                    this._state.setProperty("/error", error.message || this._text("settings.loadError"));
                }
            } finally {
                if (version === this._loadNumber) this._state.setProperty("/loading", false);
            }
        },

        onAdd() { return this._openEditor(null); },

        onEdit(event) {
            return this._openEditor(event.getSource().getBindingContext("settings").getObject());
        },

        async _openEditor(row) {
            const section = this._state.getProperty("/section");
            const cycle = row?.hasBalance && (row.maxDaysPerQuarter != null || row.maxDaysPerYear != null)
                ? (row.maxDaysPerQuarter != null ? "quarter" : "year")
                : "none";
            const today = new Date();
            this._editingRow = row;
            this._form.setData({
                section, editing: !!row, title: this._text(row ? "settings.editItem" : "settings.addItem", [this._text("settings." + section)]),
                name: row?.name || "", descr: row?.descr || "", date: row?.date || "", leaveType: row?.type_code || "",
                balanceCycle: row?.quarter ? "quarter" : "year",
                year: String(row?.year || today.getFullYear()), quarter: String(row?.quarter || Math.ceil((today.getMonth() + 1) / 3)),
                days: row?.days == null ? "" : String(Number(row.days)),
                requestable: row?.requestable ?? true, requiresAdvance: !!row?.requiresAdvance,
                minNoticeDays: String(row?.minNoticeDays ?? 0), canRegisterAfterwards: !!row?.canRegisterAfterwards,
                reportWithinDays: String(row?.reportWithinDays ?? ""),
                certificateAfterDays: String(row?.certificateAfterDays ?? ""), cycle,
                defaultDays: String((cycle === "quarter" ? row?.maxDaysPerQuarter : row?.maxDaysPerYear) ?? ""),
                error: "", busy: false
            });
            try {
                this._editor ??= this.loadFragment({ name: "teamapp.teamapp.view.AdminSettingsEditor" }).catch(error => {
                    this._editor = null;
                    throw error;
                });
                (await this._editor).open();
            } catch (error) {
                MessageBox.error(error.message || this._text("settings.loadError"));
            }
        },

        async onCancel() {
            if (!this._form.getProperty("/busy")) (await this._editor).close();
        },

        onBalanceTypeChange(event) {
            const type = event.getParameter("selectedItem")?.getBindingContext("settings")?.getObject();
            if (type) this._form.setProperty("/balanceCycle", type.maxDaysPerQuarter != null ? "quarter" : "year");
        },

        _saveInput(form) {
            if (form.section === "balances") {
                const employee = this._state.getProperty("/employee");
                if (!employee || !form.leaveType || !integer(form.year, 1, 9999) || !validDays(form.days)
                    || (form.balanceCycle === "quarter" && !integer(form.quarter, 1, 4))) {
                    throw new Error(this._text("settings.balanceRequired"));
                }
                return { employee_ID: employee, type_code: form.leaveType, year: Number(form.year), days: Number(form.days),
                    ...(form.balanceCycle === "quarter" ? { quarter: Number(form.quarter) } : {}) };
            }
            const name = form.name.trim();
            if (!name) throw new Error(this._text("settings.nameRequired"));
            if (form.section === "closures") {
                if (!isoDate(form.date)) throw new Error(this._text("settings.dateRequired"));
                return { date: form.date, name };
            }
            if (form.section === "departments") return { name };
            const values = { name, descr: form.descr.trim() || null };
            if (form.section === "leaveTypes") {
                const { cycle, defaultDays, requestable, requiresAdvance, minNoticeDays, canRegisterAfterwards,
                    reportWithinDays, certificateAfterDays } = form;
                if (cycle !== "none" && !(cycle === "year" ? integer(defaultDays, 0, 366) : validDays(defaultDays))
                    || requiresAdvance && !integer(minNoticeDays, 0, 366)
                    || canRegisterAfterwards && reportWithinDays !== "" && !integer(reportWithinDays, 0, 366)
                    || certificateAfterDays !== "" && !integer(certificateAfterDays, 1, 366)) {
                    throw new Error(this._text("settings.policyRequired"));
                }
                Object.assign(values, {
                    requestable, requiresAdvance, minNoticeDays: requiresAdvance ? Number(minNoticeDays) : 0, canRegisterAfterwards,
                    reportWithinDays: canRegisterAfterwards && reportWithinDays !== "" ? Number(reportWithinDays) : null,
                    certificateAfterDays: certificateAfterDays === "" ? null : Number(certificateAfterDays),
                    hasBalance: cycle !== "none", maxDaysPerYear: cycle === "year" ? Number(defaultDays) : null,
                    maxDaysPerQuarter: cycle === "quarter" ? Number(defaultDays) : null
                });
            }
            return values;
        },

        _path(section, row) {
            if (section === "balances") {
                const predicate = `employee_ID=${row.employee_ID},type_code=${odataString(row.type_code)},year=${row.year}`;
                return row.quarter ? `QuarterlyLeaveEntitlements(${predicate},quarter=${row.quarter})` : `LeaveEntitlements(${predicate})`;
            }
            const key = row.ID || row.date || odataString(row.code);
            return `${SECTIONS[section]}(${key})`;
        },

        async onSave() {
            const form = this._form.getData();
            if (form.busy) return;
            this._form.setProperty("/busy", true);
            this._form.setProperty("/error", "");
            try {
                const values = this._saveInput(form);
                const existing = this._editingRow;
                const path = existing ? this._path(form.section, existing)
                    : (form.section === "balances" && values.quarter ? "QuarterlyLeaveEntitlements" : SECTIONS[form.section]);
                const payload = !existing ? values : form.section === "balances" ? { days: values.days }
                    : form.section === "closures" ? { name: values.name } : values;
                await api.write(BASE, path, existing ? "PATCH" : "POST", payload);
                (await this._editor).close();
                MessageToast.show(this._text("settings.saved"));
                await this._load();
            } catch (error) {
                if (!api.isAuthenticationRequired(error)) this._form.setProperty("/error", error.message || this._text("settings.saveError"));
            } finally {
                this._form.setProperty("/busy", false);
            }
        },

        onDelete(event) {
            const row = event.getSource().getBindingContext("settings").getObject();
            const section = this._state.getProperty("/section");
            const title = section === "balances" ? `${row.title} · ${row.subtitle}` : row.title;
            MessageBox.confirm(this._text("settings.confirmDelete", [title]), {
                actions: [MessageBox.Action.DELETE, MessageBox.Action.CANCEL],
                onClose: async action => {
                    if (action !== MessageBox.Action.DELETE) return;
                    try {
                        await api.write(BASE, this._path(section, row), "DELETE");
                        MessageToast.show(this._text("settings.deleted"));
                        await this._load();
                    } catch (error) {
                        if (!api.isAuthenticationRequired(error)) MessageBox.error(error.message || this._text("settings.saveError"));
                    }
                }
            });
        },

        _text(key, args) {
            return this.getOwnerComponent().getModel("i18n").getResourceBundle().getText(key, args);
        }
    });
});
