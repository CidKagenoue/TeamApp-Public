sap.ui.define([
    "sap/ui/core/mvc/Controller",
    "sap/ui/core/Fragment",
    "sap/ui/model/json/JSONModel",
    "sap/ui/Device",
    "sap/ui/core/format/DateFormat",
    "sap/ui/core/routing/History",
    "sap/m/MessageBox",
    "sap/m/MessageToast",
    "teamapp/teamapp/model/api",
    "teamapp/teamapp/model/formatter"
], (Controller, Fragment, JSONModel, Device, DateFormat, History, MessageBox, MessageToast, api, formatter) => {
    "use strict";

    const WEEKDAYS = ["dayMon", "dayTue", "dayWed", "dayThu", "dayFri"];
    const RANGE_SET = Device.media.RANGESETS.SAP_STANDARD;

    return Controller.extend("teamapp.teamapp.controller.TeamPlanning", {

        onInit() {
            this.getView().setModel(new JSONModel({}), "detail");
            this.getView().setModel(new JSONModel([]), "teams");
            this.getView().setModel(new JSONModel({ isHR: false, error: false, items: [] }), "assign");
            this.getView().setModel(new JSONModel([]), "employees");
            this.getView().setModel(new JSONModel({}), "assignForm");
            this.getOwnerComponent().getRouter()
                .getRoute("RouteTeamPlanning")
                .attachPatternMatched(this._onMatched, this);
            this.getView().setModel(new JSONModel(this._emptyPreview()), "preview");
            this._previewToken = 0;
            this.getView().setModel(new JSONModel({
                visible: false, weekStart: "", days: [], activeDay: "0", displayRows: [], error: false, loading: false,
                compact: Device.media.getCurrentRange(RANGE_SET).name === "Phone"
            }), "occ");
            this._dateFormat = DateFormat.getDateInstance({ pattern: "d MMM", UTC: true });
            Device.media.attachHandler(this._onMediaChange, this, RANGE_SET);
            this.getView().setModel(new JSONModel({ loading: false, error: false }), "loadState");
            this.getView().setModel(new JSONModel({
                availability: "", location: "", department: "", locations: [], departments: [], expanded: false
            }), "filters");
            this._occToken = 0;
            this._routeToken = 0;
        },

        onExit() {
            Device.media.detachHandler(this._onMediaChange, this, RANGE_SET);
        },

        _onMediaChange(range) {
            this.getView().getModel("occ").setProperty("/compact", range.name === "Phone");
        },

        _onMatched(event) {
            return this._loadPlanning(event.getParameter("arguments").teamId);
        },

        async _loadPlanning(teamId) {
            this._lastTeamId = teamId;
            const token = ++this._routeToken;
            this._occToken++;
            const state = this.getView().getModel("loadState");
            const detail = this.getView().getModel("detail");
            const occ = this.getView().getModel("occ");
            state.setData({ loading: true, error: false });
            detail.setData({});
            occ.setProperty("/visible", false);
            occ.setProperty("/displayRows", []);
            this._planningRows = [];

            try {
                const user = await this.getOwnerComponent().getSessionPromise();
                if (!user || token !== this._routeToken) return;
                this._canOpenProject = user.roles.some((role) => role === "HR" || role === "LeadEmployee");
                const isHR = ["HR", "Admin"].some((role) => user.roles.includes(role));
                const validTeamId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(teamId);
                if (!validTeamId || !(isHR || user.roles.includes("LeadEmployee"))) {
                    detail.setData({ notFound: true });
                    return;
                }

                const response = await api.request("/odata/v4/team/Teams?$select=ID,name,startDate,endDate,projectType&$filter=ID eq "
                    + encodeURIComponent(teamId));
                if (token !== this._routeToken) return;
                const team = response.value?.[0];
                detail.setData({ team, notFound: !team });
                if (!team) return;

                if (this._teamId !== team.ID) {
                    this.getView().getModel("filters").setData({
                        availability: "", location: "", department: "", locations: [], departments: [], expanded: false
                    });
                    this.byId("employeeSearch").setValue("");
                }
                this._teamId = team.ID;
                this.getView().getModel("assign").setProperty("/isHR", isHR);
                const today = this._toIso(new Date());
                const end = team.projectType === "TIME_AND_MATERIAL" ? null : team.endDate;
                const focus = team.startDate && today < team.startDate ? team.startDate
                    : end && today > end ? end : today;
                this._setWeek(this._mondayOfIso(focus));
                occ.setProperty("/visible", true);
                await this._loadOccupancy();
            } catch (error) {
                if (token === this._routeToken) state.setProperty("/error", !api.isAuthenticationRequired(error));
            } finally {
                if (token === this._routeToken) state.setProperty("/loading", false);
            }
        },

        onRetry() {
            return this._loadPlanning(this._lastTeamId);
        },

        onRetryOccupancy() {
            this._loadOccupancy();
        },

        onOccupancyFilterChange() {
            this._loadOccupancy();
        },

        onEmployeeSearch(event) {
            this._showPlanningRows(event.getParameter("newValue") ?? event.getParameter("query"));
        },

        async onAssignEmployee() {
            this._previewToken++;
            this.getView().getModel("preview").setData(this._emptyPreview());
            if (!this._assignDialog) {
                this._assignDialog = await Fragment.load({
                    id: this.getView().getId(),
                    name: "teamapp.teamapp.view.AssignEmployeeDialog",
                    controller: this
                });
                this.getView().addDependent(this._assignDialog);
            }
            try {
                const data = await api.request(
                    "/odata/v4/assignment/Employees?$select=ID,userId,firstName,lastName,active&$orderby=lastName"
                );
                // active null = oude data, telt als actief (zelfde regel als ProjectService)
                const employees = (data.value || []).filter((e) => e.active !== false).map((e) => ({
                    ID: e.ID,
                    name: [e.firstName, e.lastName].filter(Boolean).join(" ") || e.userId
                }));
                this.getView().getModel("employees").setData(employees);
            } catch (error) {
                if (!api.isAuthenticationRequired(error)) {
                    MessageBox.error(this._text("loadEmployeesFailed"));
                }
                return;
            }
            this.getView().getModel("assignForm").setData({
                employeeId: "", startDate: "", endDate: "",
                mon: true, tue: true, wed: true, thu: true, fri: true
            });
            this._assignDialog.open();
        },

        onCancelAssignment() {
            this._assignDialog.close();
        },

        async onSaveAssignment() {
            const f = this.getView().getModel("assignForm").getData();
            const errors = [];
            if (!f.employeeId) errors.push(this._text("assignEmployeeRequired"));
            if (!f.startDate || !f.endDate) errors.push(this._text("assignDatesRequired"));
            else if (f.endDate < f.startDate) errors.push(this._text("teamEndBeforeStart"));
            if (!(f.mon || f.tue || f.wed || f.thu || f.fri)) errors.push(this._text("assignDaysRequired"));
            if (errors.length) {
                MessageBox.error(errors.join("\n"));
                return;
            }
            try {
                await api.request("/odata/v4/assignment/TeamAssignments", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        employee_ID: f.employeeId,
                        team_ID: this._teamId,
                        startDate: f.startDate,
                        endDate: f.endDate,
                        onMonday: !!f.mon,
                        onTuesday: !!f.tue,
                        onWednesday: !!f.wed,
                        onThursday: !!f.thu,
                        onFriday: !!f.fri
                    })
                });
                this._assignDialog.close();
                MessageToast.show(this._text("assignmentCreated"));
                await this._loadAssignments(this._teamId);
            } catch (error) {
                if (!api.isAuthenticationRequired(error)) {
                    MessageBox.error(error.message || this._text("assignFailed"));
                }
            }
        },

        _emptyPreview() {
            return {
                items: [], hasItems: false, conflicts: 0, hasConflicts: false,
                error: false, loading: false
            };
        },

        onPreviewInputChange() {
            this._refreshPreview();
        },

        async _refreshPreview() {
            const model = this.getView().getModel("preview");
            const f = this.getView().getModel("assignForm").getData();
            const days = [["MON", f.mon], ["TUE", f.tue], ["WED", f.wed], ["THU", f.thu], ["FRI", f.fri]]
                .filter(([, on]) => on)
                .map(([key]) => key);
            const token = ++this._previewToken;

            if (!f.employeeId || !f.startDate || !f.endDate || f.endDate < f.startDate || !days.length) {
                model.setData(this._emptyPreview());
                return;
            }

            const url = "/odata/v4/assignment/checkAvailability(employeeID=" + encodeURIComponent(f.employeeId)
                + ",startDate=" + f.startDate
                + ",endDate=" + f.endDate
                + ",weekdays='" + encodeURIComponent(days.join(",")) + "'"
                + ",teamID=" + encodeURIComponent(this._teamId) + ")";

            model.setData({ ...this._emptyPreview(), loading: true });
            try {
                const data = await api.request(url);
                if (token !== this._previewToken) return; // verouderd antwoord negeren
                const items = data.value || [];
                const conflicts = items.filter((d) => d.am !== "AVAILABLE" || d.pm !== "AVAILABLE"
                    || (d.overlaps || []).length).length;
                model.setData({
                    items, hasItems: items.length > 0,
                    conflicts, hasConflicts: conflicts > 0,
                    error: false, loading: false
                });
            } catch (error) {
                if (token !== this._previewToken) return;
                // Fout nooit tonen als "Beschikbaar"
                model.setData({ ...this._emptyPreview(), error: true });
            }
        },

        formatConflictText(count) {
            return this._text("assignConflicts", [count]);
        },

        formatPreviewDay(weekday, date) {
            return this._text("day" + weekday.charAt(0) + weekday.slice(1).toLowerCase()) + " " + date;
        },

        formatAvailText(status) {
            return this._text("avail" + status);
        },

        formatAvailState(status) {
            return { AVAILABLE: "Success", PENDING: "Warning", UNAVAILABLE: "Error" }[status] || "None";
        },

        formatAvailIcon(status) {
            return {
                AVAILABLE: "sap-icon://sys-enter-2",
                PENDING: "sap-icon://pending",
                UNAVAILABLE: "sap-icon://error"
            }[status] || "";
        },

        formatOverlaps(overlaps) {
            return (overlaps || []).filter(Boolean).join(", ") || "–";
        },

        onEndAssignment(event) {
            const assignment = event.getSource().getBindingContext("assign").getObject();
            const name = this.formatEmployeeName(assignment.employee?.firstName, assignment.employee?.lastName);
            MessageBox.confirm(this._text("endAssignmentConfirm", [name]), {
                title: this._text("endAssignment"),
                actions: [MessageBox.Action.OK, MessageBox.Action.CANCEL],
                emphasizedAction: MessageBox.Action.OK,
                onClose: async (action) => {
                    if (action !== MessageBox.Action.OK) {
                        return;
                    }
                    try {
                        await api.request(
                            "/odata/v4/assignment/TeamAssignments(" + encodeURIComponent(assignment.ID)
                            + ")/AssignmentService.endAssignment",
                            {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                body: "{}"
                            }
                        );
                        MessageToast.show(this._text("assignmentEndedToast"));
                    } catch (error) {
                        if (!api.isAuthenticationRequired(error)) {
                            MessageBox.error(error.message || this._text("endAssignmentFailed"));
                        }
                    }
                    await this._loadAssignments(this._teamId);
                }
            });
        },

        async _loadAssignments(teamId) {
            const model = this.getView().getModel("assign");
            try {
                const data = await api.request(
                    "/odata/v4/assignment/TeamAssignments?$filter=team_ID eq "
                    + encodeURIComponent(teamId)
                    + "&$expand=employee($select=firstName,lastName)&$orderby=startDate desc"
                );
                model.setProperty("/items", data.value || []);
                model.setProperty("/error", false);
            } catch (error) {
                if (api.isAuthenticationRequired(error)) {
                    throw error;
                }
                // Fout nooit tonen als "geen toewijzingen"
                model.setProperty("/items", []);
                model.setProperty("/error", true);
            }
        },

        formatEmployeeName(firstName, lastName) {
            return [firstName, lastName].filter(Boolean).join(" ");
        },

        formatAssignmentPeriod(startDate, endDate) {
            return startDate + " – " + endDate;
        },

        formatPlannedDays(mon, tue, wed, thu, fri) {
            return [["dayMon", mon], ["dayTue", tue], ["dayWed", wed], ["dayThu", thu], ["dayFri", fri]]
                .filter(([, planned]) => planned)
                .map(([key]) => this._text(key))
                .join(", ");
        },

        _isAssignmentActive(endedAt, endDate) {
            const today = formatter.todayIso();
            return !endedAt && endDate >= today;
        },

        formatAssignmentStatus(endedAt, endDate) {
            return this._text(this._isAssignmentActive(endedAt, endDate) ? "assignmentActive" : "assignmentEnded");
        },

        formatAssignmentState(endedAt, endDate) {
            return this._isAssignmentActive(endedAt, endDate) ? "Success" : "None";
        },

        _toIso(date) {
            const month = String(date.getMonth() + 1).padStart(2, "0");
            const day = String(date.getDate()).padStart(2, "0");
            return date.getFullYear() + "-" + month + "-" + day;
        },

        _addDays(iso, days) {
            const [y, m, d] = iso.split("-").map(Number);
            return this._toIso(new Date(y, m - 1, d + days));
        },

        _mondayOf(date) {
            return this._mondayOfIso(this._toIso(date));
        },

        _mondayOfIso(iso) {
            const offset = (new Date(iso + "T00:00:00Z").getUTCDay() + 6) % 7;
            return this._addDays(iso, -offset);
        },

        _showPlanningRows(search = this.byId("employeeSearch").getValue()) {
            const model = this.getView().getModel("occ");
            const filters = this.getView().getModel("filters");
            const query = search.trim().toLocaleLowerCase();
            const rows = (this._planningRows || []).filter(row =>
                [row.name, row.department, row.location, row.roleSummary].join(" ").toLocaleLowerCase().includes(query));
            const totals = WEEKDAYS.map(() => ({ planned: 0, available: 0, unavailable: 0, pending: 0 }));
            for (const row of rows) {
                row.days.forEach(({ am, pm }, index) => {
                    for (const status of [am, pm]) {
                        if (!status) continue;
                        totals[index].planned += 0.5;
                        totals[index][status.toLowerCase()] += 0.5;
                    }
                });
            }
            const summary = { planned: 0, available: 0, pending: 0, unavailable: 0 };
            for (const day of totals) {
                for (const field of Object.keys(summary)) summary[field] += day[field];
            }
            model.setProperty("/summary", summary);
            model.setProperty("/hasFilters", !!(query || filters.getProperty("/location") || filters.getProperty("/department")
                || filters.getProperty("/availability")));
            const capacityRow = {
                kind: "CAPACITY",
                days: totals.map((total) => ({
                    quantity: this._text("occCapacityValue", [total.available, total.planned]),
                    exceptions: [
                        total.pending && this._text("calPending", [total.pending]),
                        total.unavailable && this._text("calUnavailable", [total.unavailable])
                    ].filter(Boolean).join(" · ")
                }))
            };
            model.setSizeLimit(Math.max(100, rows.length + 1));
            model.setProperty("/displayRows", rows.length ? [capacityRow, ...rows] : []);
        },

        async _loadOccupancy() {
            const model = this.getView().getModel("occ");
            const token = ++this._occToken;
            const filters = this.getView().getModel("filters");
            const escapeODataString = (value) => encodeURIComponent(value.replace(/'/g, "''"));
            const url = "/odata/v4/occupancy/teamOccupancy(teamID="
                + encodeURIComponent(this._teamId)
                + ",weekStart=" + model.getProperty("/weekStart")
                + ",location='" + escapeODataString(filters.getProperty("/location"))
                + "',department='" + escapeODataString(filters.getProperty("/department"))
                + "',availability='" + escapeODataString(filters.getProperty("/availability")) + "')";
            model.setProperty("/loading", true);
            try {
                const data = await api.request(url);
                if (token !== this._occToken) return;
                const rows = data.rows || [];
                this._planningRows = rows.map(row => {
                    const teams = [...new Set(row.days.flatMap(day => day.otherTeams || []))].sort();
                    const roleSummary = (row.roles || []).map(role => this._formatStaffRole(role)).join(" / ");
                    return { ...row, kind: "EMPLOYEE", roleSummary,
                        weekOverlap: teams.length ? this._text("occWeekOverlap", [teams.join(", ")]) : "" };
                });
                if (!filters.getProperty("/location") && !filters.getProperty("/department")
                    && !filters.getProperty("/availability")) {
                    const locations = [...new Set(rows.map((row) => row.location).filter(Boolean))]
                        .sort()
                        .map((key) => ({ key, text: key }));
                    const departments = [...new Set(rows.map((row) => row.department).filter(Boolean))]
                        .sort()
                        .map((key) => ({ key, text: key }));
                    filters.setProperty("/locations", [
                        { key: "", text: this._text("occAllLocations") },
                        ...locations
                    ]);
                    filters.setProperty("/departments", [
                        { key: "", text: this._text("occAllDepartments") },
                        ...departments
                    ]);
                }
                this._showPlanningRows();
                model.setProperty("/error", false);
                model.setProperty("/loading", false);
            } catch (error) {
                if (token !== this._occToken) return;
                // never show an error as "nobody planned"
                this._planningRows = [];
                model.setProperty("/displayRows", []);
                model.setProperty("/error", true);
                model.setProperty("/loading", false);
            }
        },

        onPrevWeek() {
            this._moveWeek(-7);
        },

        onNextWeek() {
            this._moveWeek(7);
        },

        onThisWeek() {
            this._setWeek(this._mondayOf(new Date()));
            this._loadOccupancy();
        },

        onJumpWeek(event) {
            const picker = event.getSource();
            const date = picker.getDateValue();
            if (!event.getParameter("valid") || !date) {
                picker.setValueState("Error");
                return;
            }
            const week = this._mondayOf(date);
            this._setWeek(week);
            picker.setValue(week);
            this._loadOccupancy();
        },

        _moveWeek(days) {
            const model = this.getView().getModel("occ");
            this._setWeek(this._addDays(model.getProperty("/weekStart"), days));
            this._loadOccupancy();
        },

        _setWeek(weekStart) {
            const model = this.getView().getModel("occ");
            this.byId("planningWeekPicker").setValueState("None");
            model.setProperty("/weekStart", weekStart);
            const todayIndex = [0, 1, 2, 3, 4].find(index => this._addDays(weekStart, index) === this._toIso(new Date()));
            model.setProperty("/activeDay", String(todayIndex ?? 0));
            model.setProperty("/days", WEEKDAYS.map((key, index) => ({
                key: String(index), label: this._text(key) + " " + this._formatDay(this._addDays(weekStart, index))
            })));
        },

        formatFirstHalf(am, pm) {
            if (!am) return "";
            return am === pm ? this.formatAvailText(am) : this._text("occHalfAm") + " · " + this.formatAvailText(am);
        },

        formatSecondHalf(status) {
            return status ? this._text("occHalfPm") + " · " + this.formatAvailText(status) : "";
        },

        formatEmployeeMeta(department, location) {
            return [department, location].filter(Boolean).join(" · ");
        },

        _formatStaffRole({ roleName, seniorityName, qualificationRoleName }) {
            const bundle = this.getOwnerComponent().getModel("i18n").getResourceBundle();
            return formatter.projectStaffRole(roleName, seniorityName, qualificationRoleName, bundle);
        },

        // Overlap met andere teams (#420): tekst naast het icoon, nooit enkel kleur
        formatOverlapText(teams) {
            return (teams || []).length ? this._text("occOverlap", [teams.join(", ")]) : "";
        },

        formatWeekLabel(weekStart) {
            return weekStart ? this._formatDay(weekStart) + " – " + this._formatDay(this._addDays(weekStart, 4)) : "";
        },

        _formatDay(iso) {
            return this._dateFormat.format(new Date(iso + "T00:00:00Z"));
        },

        onNavBack() {
            if (History.getInstance().getPreviousHash() !== undefined) {
                window.history.go(-1);
                return;
            }
            const router = this.getOwnerComponent().getRouter();
            if (this._canOpenProject) router.navTo("RouteProject", { projectId: this._lastTeamId }, true);
            else router.navTo("RouteTeamDetail", { teamId: this._lastTeamId }, true);
        },

        _text(key, args) {
            return this.getOwnerComponent().getModel("i18n")
                .getResourceBundle().getText(key, args);
        },

        formatStatusText(code) {
            return code ? this._text("status" + code) : "";
        },

        formatStatusState(code) {
            return { ACTIVE: "Success", PLANNED: "Information", CLOSED: "None" }[code] || "None";
        },

        formatStatusIcon(code) {
            return {
                ACTIVE: "sap-icon://sys-enter-2",
                PLANNED: "sap-icon://calendar",
                CLOSED: "sap-icon://history"
            }[code] || "";
        }
    });
});
