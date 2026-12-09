sap.ui.define([
    "sap/ui/core/mvc/Controller",
    "sap/ui/core/Fragment",
    "sap/ui/model/json/JSONModel",
    "sap/ui/model/Filter",
    "sap/ui/model/FilterOperator",
    "sap/m/MessageBox",
    "sap/m/MessageToast",
    "teamapp/teamapp/model/api"
], (Controller, Fragment, JSONModel, Filter, FilterOperator, MessageBox, MessageToast, api) => {

    return Controller.extend("teamapp.teamapp.controller.MyTeams", {

        onInit() {
            this.getView().setModel(new JSONModel({ active: 0, ended: 0, all: 0 }), "view");
            this.getView().setModel(new JSONModel([]), "teams");
            this.getView().setModel(new JSONModel({ loading: false, loaded: false, error: false }), "loadState");
            this.getOwnerComponent().getRouter()
                .getRoute("RouteMyTeams")
                .attachPatternMatched(this._onMatched, this);
        },

        _onMatched() {
            this.getOwnerComponent().getSessionPromise()
                .then((user) => {
                    if (!user) return;
                    if (user.roles.some((role) => role === "HR" || role === "LeadEmployee")) {
                        this.getOwnerComponent().getRouter().navTo("RouteProjects", {}, true);
                        return;
                    }
                    return this._loadTeams();
                })
                .catch((error) => {
                    if (!api.isAuthenticationRequired(error)) {
                        this.getView().getModel("loadState").setProperty("/error", true);
                    }
                });
        },

        onRetry() {
            this._loadTeams();
        },

        async _loadTeams() {
            const state = this.getView().getModel("loadState");
            state.setData({ loading: true, loaded: false, error: false });
            try {
                const data = await api.request(
                    "/odata/v4/team/Teams?$expand=assignments($select=employee_ID)&$orderby=name"
                );
                this.getView().getModel("teams").setData(data.value || []);
                state.setData({ loading: false, loaded: true, error: false });
            } catch (error) {
                this.getView().getModel("teams").setData([]);
                state.setData({ loading: false, loaded: false, error: !api.isAuthenticationRequired(error) });
            }
            this._updateTabs(this.getView().getModel("teams").getData());
        },
        async onCreateTeam() {
            if (!this._dialog) {
                this._dialog = await Fragment.load({
                    id: this.getView().getId(),
                    name: "teamapp.teamapp.view.CreateTeamDialog",
                    controller: this
                });
                this.getView().addDependent(this._dialog);
            }
            this._resetDialog();
            this._dialog.open();
        },

        _resetDialog() {
            this.byId("teamNameInput").setValue("").setValueState("None");
            this.byId("teamStartInput").setValue("").setValueState("None");
            this.byId("teamEndInput").setValue("").setValueState("None");
        },

        onTeamNameChange() {
            this.byId("teamNameInput").setValueState("None");
        },

        onTeamDateChange() {
            this.byId("teamEndInput").setValueState("None");
        },

        onCancelTeam() {
            this._dialog.close();
        },

        async onSaveTeam() {
            const nameInput = this.byId("teamNameInput");
            const endInput = this.byId("teamEndInput");
            const name = nameInput.getValue().trim();
            const startDate = this.byId("teamStartInput").getValue();
            const endDate = endInput.getValue();

            const errors = [];
            if (!name) {
                nameInput.setValueState("Error");
                errors.push(this._text("teamNameRequired"));
            }
            if (startDate && endDate && endDate < startDate) {
                endInput.setValueState("Error");
                errors.push(this._text("teamEndBeforeStart"));
            }
            if (errors.length) {
                MessageBox.error(errors.join("\n"));
                return;
            }
            const body = { name };
            if (startDate) body.startDate = startDate;
            if (endDate) body.endDate = endDate;

            try {
                await api.request("/odata/v4/team/Teams", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(body)
                });
                this._dialog.close();
                MessageToast.show(this._text("teamCreated"));
                await this._loadTeams();
            } catch (error) {
                if (!api.isAuthenticationRequired(error)) {
                    MessageBox.error(error.message || this._text("createTeamFailed"));
                }
            }
        },
        onTabSelect(event) {
            this._tab = event.getParameter("key");
            this._applyFilter();
        },

        _updateTabs(teams) {
            const ended = teams.filter((t) => t.status === "CLOSED").length;
            this.getView().getModel("view").setData({
                active: teams.length - ended,
                ended,
                all: teams.length
            });
            this._applyFilter();
        },

        _applyFilter() {
            const filters = {
                active: [new Filter("status", FilterOperator.NE, "CLOSED")],
                ended: [new Filter("status", FilterOperator.EQ, "CLOSED")],
                all: []
            }[this._tab || "active"];
            this.byId("teamsTable").getBinding("items")?.filter(filters);
        },

        onTeamPress(event) {
            const team = event.getSource().getBindingContext("teams").getObject();
            this.getOwnerComponent().getRouter().navTo("RouteTeamDetail", { teamId: team.ID });
        },
        _text(key, args) {
            return this.getOwnerComponent().getModel("i18n")
                .getResourceBundle().getText(key, args);
        },

        formatMemberCount(members) {
            return String((members || []).length);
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
