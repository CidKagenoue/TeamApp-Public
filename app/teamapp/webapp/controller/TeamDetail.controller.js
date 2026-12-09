sap.ui.define([
    "sap/ui/core/mvc/Controller",
    "sap/ui/core/Fragment",
    "sap/ui/core/format/DateFormat",
    "sap/ui/model/json/JSONModel",
    "sap/m/MessageBox",
    "sap/m/MessageToast",
    "teamapp/teamapp/model/api",
    "teamapp/teamapp/model/formatter"
], (Controller, Fragment, DateFormat, JSONModel, MessageBox, MessageToast, api, formatter) => {

    return Controller.extend("teamapp.teamapp.controller.TeamDetail", {

        onInit() {
            this.getView().setModel(new JSONModel({}), "detail");
            this.getView().setModel(new JSONModel({ loading: false, error: false }), "loadState");
            this.getView().setModel(new JSONModel([]), "teams");
            this.getView().setModel(new JSONModel([]), "employees");
            this.getView().setModel(new JSONModel({}), "memberForm");
            this.getView().setModel(new JSONModel({}), "editTeam");
            this.getView().setModel(new JSONModel({}), "registerForm");
            this.getView().setModel(new JSONModel(this._emptyPreview()), "preview");
            this._previewToken = 0;
            this.getOwnerComponent().getRouter()
                .getRoute("RouteTeamDetail")
                .attachPatternMatched(this._onMatched, this);
        },

        _onMatched(event) {
            const teamId = event.getParameter("arguments").teamId;
            this.getOwnerComponent().getSessionPromise()
                .then((user) => {
                    if (!user) return;
                    this._user = user;
                    return this._loadWithState(teamId, user);
                })
                .catch((error) => {
                    if (!api.isAuthenticationRequired(error)) {
                        this.getView().getModel("loadState").setData({ loading: false, error: true });
                    }
                });
        },

        onRetry() {
            this._loadWithState(this._teamId, this._user).catch(() => { });
        },

        // Laadstatus rond _load: busy tijdens het laden, foutmelding via _loadDetail
        async _loadWithState(teamId, user) {
            const state = this.getView().getModel("loadState");
            state.setData({ loading: true, error: false });
            try {
                await this._load(teamId, user);
            } finally {
                state.setProperty("/loading", false);
            }
        },

        async _load(teamId, user) {
            this._teamId = teamId;
            this._canManage = ["LeadEmployee", "HR", "Admin"].some((role) => user.roles.includes(role));
            this._canArchive = this._canManage;
            // Deleting is HR only; the service also refuses teams with assignments (ticket 356)
            this._canDelete = user.roles.includes("HR");
            await this._loadTeams();
            await this._loadDetail(teamId);
        },

        async _loadTeams() {
            try {
                const data = await api.request("/odata/v4/team/Teams?$select=ID,name&$orderby=name");
                this.getView().getModel("teams").setData(data.value || []);
            } catch (error) {
                this.getView().getModel("teams").setData([]);
                if (api.isAuthenticationRequired(error)) {
                    throw error;
                }
            }
        },

        async _loadDetail(teamId) {
            const model = this.getView().getModel("detail");
            const url = "/odata/v4/team/Teams?$filter=ID eq " + encodeURIComponent(teamId)
                + "&$expand=assignments($expand=employee($select=firstName,lastName)),owner($select=userId)"; try {
                    const data = await api.request(url);
                    const team = (data.value || [])[0];
                    model.setData(team
                        ? {
                            ...team,
                            canManage: this._canManage && team.status !== "CLOSED",
                            canArchive: this._canArchive && team.status !== "CLOSED",
                            canDelete: this._canDelete,
                            isHR: this._user.roles.includes("HR"),
                            isTeamLead: this._user.roles.includes("LeadEmployee") && team.owner?.userId === this._user.userId,
                            // Enkel de lead die eigenaar is registreert afwezigheden (server controleert ook)
                            canRegister: this._user.roles.includes("LeadEmployee")
                                && team.status === "ACTIVE"
                                && team.owner?.userId === this._user.userId
                        }
                        : { notFound: true });
                } catch (error) {
                    if (api.isAuthenticationRequired(error)) {
                        throw error;
                    }
                    // Onbestaand of onbevoegd team geeft een lege lijst (notFound hierboven);
                    // een fout hier is technisch (server of netwerk): opnieuw proberen
                    model.setData({});
                    this.getView().getModel("loadState").setProperty("/error", true);
                }
        },

        onSwitchTeam(event) {
            const teamId = event.getParameter("selectedItem").getKey();
            this.getOwnerComponent().getRouter().navTo("RouteTeamDetail", { teamId });
        },

        onOpenPlanning() {
            this.getOwnerComponent().getRouter().navTo("RouteTeamPlanning", { teamId: this._teamId });
        },

        onOpenMemberCalendar(event) {
            const employeeId = event.getSource().getBindingContext("detail").getProperty("employee_ID");
            this.getOwnerComponent().getRouter().navTo("RouteEmployeeCalendar", { employeeId });
        },

        async onEditTeam() {
            if (!this._editTeamDialog) {
                this._editTeamDialog = await Fragment.load({
                    id: this.getView().getId(),
                    name: "teamapp.teamapp.view.EditTeamDialog",
                    controller: this
                });
                this.getView().addDependent(this._editTeamDialog);
            }

            const team = this.getView().getModel("detail").getData();
            this.getView().getModel("editTeam").setData({
                name: team.name,
                startDate: team.startDate || "",
                endDate: team.endDate || "",
                status: team.status
            });
            this._editTeamDialog.open();
        },

        onCancelEditTeam() {
            this._editTeamDialog.close();
        },

        async onSaveEditTeam() {
            const team = this.getView().getModel("editTeam").getData();
            const name = team.name?.trim();
            if (!name) {
                MessageBox.error(this._text("teamNameRequired"));
                return;
            }
            if (team.startDate && team.endDate && team.endDate < team.startDate) {
                MessageBox.error(this._text("teamEndBeforeStart"));
                return;
            }

            try {
                await api.request(
                    "/odata/v4/team/Teams(" + encodeURIComponent(this._teamId) + ")",
                    {
                        method: "PATCH",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                            name,
                            startDate: team.startDate || null,
                            endDate: team.endDate || null,
                            status: team.status
                        })
                    }
                );
                this._editTeamDialog.close();
                MessageToast.show(this._text("teamUpdated"));
                await this._load(this._teamId, this._user);
            } catch (error) {
                if (!api.isAuthenticationRequired(error)) {
                    MessageBox.error(error.message || this._text("teamUpdateFailed"));
                }
            }
        },

        async onAddMember() {
            if (!this._memberDialog) {
                this._memberDialog = await Fragment.load({
                    id: this.getView().getId(),
                    name: "teamapp.teamapp.view.ManageTeamMemberDialog",
                    controller: this
                });
                this.getView().addDependent(this._memberDialog);
            }
            try {
                const data = await api.request(
                    // Enkel actieve medewerkers (D19); leeg (null) telt als actief
                    "/odata/v4/team/Employees?$select=ID,userId,firstName,lastName"
                    + "&$filter=" + encodeURIComponent("active eq true or active eq null") + "&$orderby=lastName"
                );
                this.getView().getModel("employees").setData((data.value || []).map((employee) => ({
                    ID: employee.ID,
                    name: [employee.firstName, employee.lastName].filter(Boolean).join(" ") || employee.userId
                })));
            } catch (error) {
                if (!api.isAuthenticationRequired(error)) {
                    MessageBox.error(this._text("loadEmployeesFailed"));
                }
                return;
            }

            const today = formatter.todayIso();
            this.getView().getModel("memberForm").setData({
                employeeId: "",
                startDate: today,
                endDate: this.getView().getModel("detail").getProperty("/endDate") || today,
                mon: true, tue: true, wed: true, thu: true, fri: true
            });
            this._previewToken++;
            this.getView().getModel("preview").setData(this._emptyPreview());
            this._memberDialog.open();
        },

        onCancelMember() {
            this._memberDialog.close();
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

        // Toont per ingeplande dag AM/PM en andere teams; blokkeert opslaan nooit
        async _refreshPreview() {
            const model = this.getView().getModel("preview");
            const form = this.getView().getModel("memberForm").getData();
            const days = [["MON", form.mon], ["TUE", form.tue], ["WED", form.wed], ["THU", form.thu], ["FRI", form.fri]]
                .filter(([, on]) => on)
                .map(([key]) => key);
            const token = ++this._previewToken;

            if (!form.employeeId || !form.startDate || !form.endDate || form.endDate < form.startDate || !days.length) {
                model.setData(this._emptyPreview());
                return;
            }

            const url = "/odata/v4/team/checkAvailability(employeeID=" + encodeURIComponent(form.employeeId)
                + ",startDate=" + form.startDate
                + ",endDate=" + form.endDate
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
            return weekday ? this._text("day" + weekday.charAt(0) + weekday.slice(1).toLowerCase()) + " " + date : "";
        },

        formatAvailText(status) {
            return status ? this._text("avail" + status) : "";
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

        async onSaveMember() {
            const form = this.getView().getModel("memberForm").getData();
            if (!form.employeeId || !form.startDate || !form.endDate || form.endDate < form.startDate
                || !(form.mon || form.tue || form.wed || form.thu || form.fri)) {
                MessageBox.error(this._text("memberFormInvalid"));
                return;
            }

            try {
                await api.request("/odata/v4/team/TeamAssignments", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        employee_ID: form.employeeId,
                        team_ID: this._teamId,
                        startDate: form.startDate,
                        endDate: form.endDate,
                        onMonday: !!form.mon,
                        onTuesday: !!form.tue,
                        onWednesday: !!form.wed,
                        onThursday: !!form.thu,
                        onFriday: !!form.fri
                    })
                });
                this._memberDialog.close();
                MessageToast.show(this._text("memberAdded"));
                await this._loadDetail(this._teamId);
            } catch (error) {
                if (!api.isAuthenticationRequired(error)) {
                    MessageBox.error(error.message || this._text("memberAddFailed"));
                }
            }
        },

        // ---------- Afwezigheid registreren voor een teamlid ----------

        async onRegisterAbsence(event) {
            const assignment = event.getSource().getBindingContext("detail").getObject();
            if (!this._registerDialog) {
                this._registerDialog = await Fragment.load({
                    id: this.getView().getId(),
                    name: "teamapp.teamapp.view.RegisterAbsenceDialog",
                    controller: this
                });
                this.getView().addDependent(this._registerDialog);
            }
            this.getView().getModel("registerForm").setData({
                employeeID: assignment.employee_ID,
                employeeName: this.formatEmployeeName(assignment.employee?.firstName, assignment.employee?.lastName),
                startDate: formatter.todayIso(),
                endDate: "",
                mode: "open",
                firstDay: "FULL",
                endDayPart: "FULL",
                comment: ""
            });
            ["registerStartDate", "registerEndDate"].forEach((id) => this.byId(id).setValueState("None"));
            this._registerDialog.open();
        },

        // single = één dag (einddatum = startdatum), multi = bekende einddatum later,
        // open = geen einddatum (einde onbekend)
        onRegisterFormChange() {
            const model = this.getView().getModel("registerForm");
            const form = model.getData();
            let mode = "open";
            if (form.endDate) {
                mode = form.endDate === form.startDate ? "single" : "multi";
            }
            model.setProperty("/mode", mode);
            // "Morning only" bestaat enkel bij één dag: anders terug naar Full day
            if (mode !== "single" && form.firstDay === "AM") {
                model.setProperty("/firstDay", "FULL");
            }
        },

        onCancelRegisterAbsence() {
            this._registerDialog.close();
        },

        async onSubmitRegisterAbsence() {
            this.onRegisterFormChange();
            const form = this.getView().getModel("registerForm").getData();
            const endBeforeStart = !!form.endDate && !!form.startDate && form.endDate < form.startDate;
            // Enkel werkdagen (de server controleert dit ook)
            const weekend = (iso) => !!iso && [0, 6].includes(new Date(iso + "T00:00:00Z").getUTCDay());
            const startWeekend = weekend(form.startDate);
            const endWeekend = weekend(form.endDate);
            this.byId("registerStartDate").setValueState(form.startDate && !startWeekend ? "None" : "Error");
            this.byId("registerEndDate").setValueState(endBeforeStart || endWeekend ? "Error" : "None");
            if (!form.startDate || endBeforeStart || startWeekend || endWeekend) {
                let key = "registerAbsenceInvalid";
                if (startWeekend || endWeekend) key = "registerAbsenceWeekend";
                else if (endBeforeStart) key = "endBeforeStart";
                MessageBox.error(this._text(key));
                return;
            }

            // Dagdelen zoals de rest van de app: voormiddag = einde AM, namiddag = start PM
            const parts = {
                single: { startDayPart: form.firstDay === "PM" ? "PM" : "FULL", endDayPart: form.firstDay === "AM" ? "AM" : "FULL" },
                multi: { startDayPart: form.firstDay, endDayPart: form.endDayPart },
                open: { startDayPart: form.firstDay, endDayPart: "FULL" }
            }[form.mode];

            try {
                await api.request("/odata/v4/absence/registerForMember", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        employeeID: form.employeeID,
                        startDate: form.startDate,
                        endDate: form.endDate || null,
                        ...parts,
                        comment: form.comment || null
                    })
                });
                this._registerDialog.close();
                MessageToast.show(this._text("registerAbsenceDone", [form.employeeName]));
            } catch (error) {
                if (!api.isAuthenticationRequired(error)) {
                    MessageBox.error(error.message || this._text("registerAbsenceFailed"));
                }
            }
        },

        canRegisterFor(canRegister, startDate, endDate, endedAt) {
            const today = formatter.todayIso();
            return !!canRegister && startDate <= today && endDate >= today && (!endedAt || endedAt > today);
        },

        onRemoveMember(event) {
            const assignment = event.getSource().getBindingContext("detail").getObject();
            MessageBox.confirm(this._text("removeMemberConfirm", [this.formatEmployeeName(
                assignment.employee?.firstName, assignment.employee?.lastName
            )]), {
                title: this._text("removeMember"),
                actions: [MessageBox.Action.OK, MessageBox.Action.CANCEL],
                emphasizedAction: MessageBox.Action.OK,
                onClose: async (action) => {
                    if (action !== MessageBox.Action.OK) return;
                    try {
                        await api.request(
                            "/odata/v4/team/TeamAssignments(" + encodeURIComponent(assignment.ID)
                            + ")/TeamService.endAssignment",
                            {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                body: "{}"
                            }
                        );
                        MessageToast.show(this._text("memberRemoved"));
                        await this._loadDetail(this._teamId);
                    } catch (error) {
                        if (!api.isAuthenticationRequired(error)) {
                            MessageBox.error(error.message || this._text("memberRemoveFailed"));
                        }
                    }
                }
            });
        },

        onArchiveTeam() {
            const name = this.getView().getModel("detail").getProperty("/name");
            MessageBox.confirm(this._text("archiveTeamConfirm", [name]), {
                title: this._text("archiveTeam"),
                actions: [MessageBox.Action.OK, MessageBox.Action.CANCEL],
                emphasizedAction: MessageBox.Action.OK,
                onClose: async (action) => {
                    if (action !== MessageBox.Action.OK) return;
                    try {
                        await api.request(
                            "/odata/v4/team/Teams(" + encodeURIComponent(this._teamId) + ")/TeamService.archive",
                            {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                body: "{}"
                            }
                        );
                        MessageToast.show(this._text("teamArchived"));
                        await this._load(this._teamId, this._user);
                    } catch (error) {
                        if (!api.isAuthenticationRequired(error)) {
                            MessageBox.error(error.message || this._text("teamArchiveFailed"));
                        }
                    }
                }
            });
        },

        onDeleteTeam() {
            const name = this.getView().getModel("detail").getProperty("/name");
            MessageBox.confirm(this._text("deleteTeamConfirm", [name]), {
                title: this._text("deleteTeam"),
                actions: [MessageBox.Action.DELETE, MessageBox.Action.CANCEL],
                emphasizedAction: MessageBox.Action.DELETE,
                onClose: async (action) => {
                    if (action !== MessageBox.Action.DELETE) return;
                    try {
                        await api.request("/odata/v4/team/Teams(" + encodeURIComponent(this._teamId) + ")", {
                            method: "DELETE"
                        });
                        MessageToast.show(this._text("teamDeleted"));
                        this.getOwnerComponent().getRouter().navTo("RouteProjects");
                    } catch (error) {
                        if (!api.isAuthenticationRequired(error)) {
                            MessageBox.error(error.message || this._text("teamDeleteFailed"));
                        }
                    }
                }
            });
        },

        onNavBack() {
            const router = this.getOwnerComponent().getRouter();
            const roles = this._user?.roles || [];
            if (!(roles.includes("HR") || roles.includes("LeadEmployee"))) {
                router.navTo("RouteMyTeams");
            } else if (this.getView().getModel("detail").getProperty("/ID")) {
                router.navTo("RouteProject", { projectId: this._teamId });
            } else {
                router.navTo("RouteProjects");
            }
        },

        _text(key, args) {
            return this.getOwnerComponent().getModel("i18n")
                .getResourceBundle().getText(key, args);
        },

        formatEmployeeName(firstName, lastName) {
            return [firstName, lastName].filter(Boolean).join(" ");
        },

        formatPeriod(startDate, endDate) {
            if (!startDate && !endDate) {
                return "";
            }
            const format = DateFormat.getDateInstance({ style: "medium", UTC: true });
            const from = startDate ? format.format(new Date(startDate)) : "";
            const to = endDate ? format.format(new Date(endDate)) : "";
            if (!to) return this._text("projectPeriodOpen", [from]);
            return from ? from + " – " + to : to;
        },

        formatAssignmentPeriod(startDate, endDate, dayPart, selectedDates) {
            const period = this.formatPeriod(startDate, endDate);
            const schedule = ["AM", "PM"].includes(dayPart) ? period + " · " + this._text("projectPart" + dayPart) : period;
            if (!selectedDates?.length) return schedule;
            return schedule + " · " + this._text(selectedDates.length === 1 ? "projectBookingViewDate" : "projectBookingViewDates",
                [selectedDates.length]);
        },

        canRemoveMember(canManage, endedAt, endDate) {
            return !!canManage && !endedAt && endDate >= formatter.todayIso();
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
