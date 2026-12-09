sap.ui.define([
    "sap/ui/core/Fragment",
    "sap/ui/model/json/JSONModel",
    "sap/m/MessageBox",
    "sap/m/MessageToast",
    "teamapp/teamapp/model/api",
    "teamapp/teamapp/model/formatter"
], (Fragment, JSONModel, MessageBox, MessageToast, api, formatter) => {
    "use strict";

    // Lead registreert een afwezigheid voor een teamlid (RegisterAbsenceDialog).
    // Gedeeld zodat een scherm de dialoog kan openen met een keuzelijst van teamleden.
    // Functies worden met .call(controller) opgeroepen. Nooit type of reden (AGENTS.md §6).
    const text = (controller, key, args) =>
        controller.getOwnerComponent().getModel("i18n").getResourceBundle().getText(key, args);

    const dialog = {
        // members: [{ ID, name }]; de lead kiest eerst een teamlid
        async open(members) {
            const view = this.getView();
            if (!view.getModel("registerForm")) view.setModel(new JSONModel({}), "registerForm");
            if (!this._registerDialog) {
                this._registerDialog = await Fragment.load({
                    id: view.getId(),
                    name: "teamapp.teamapp.view.RegisterAbsenceDialog",
                    controller: this
                });
                view.addDependent(this._registerDialog);
            }
            view.getModel("registerForm").setData({
                pickMember: true,
                members,
                employeeID: "",
                employeeName: "",
                startDate: formatter.todayIso(),
                endDate: "",
                comment: ""
            });
            ["registerMemberSelect", "registerStartDate", "registerEndDate"].forEach((id) => this.byId(id).setValueState("None"));
            this._registerDialog.open();
        },

        // Geen dagdelen meer te kiezen (altijd volledige dag): niets af te leiden
        formChange() {},

        cancel() {
            this._registerDialog.close();
        },

        // Geeft true terug als de registratie gelukt is
        async submit() {
            const model = this.getView().getModel("registerForm");
            const form = model.getData();
            const member = (form.members || []).find((m) => m.ID === form.employeeID);
            const endBeforeStart = !!form.endDate && !!form.startDate && form.endDate < form.startDate;
            // Enkel werkdagen (de server controleert dit ook)
            const weekend = (iso) => !!iso && [0, 6].includes(new Date(iso + "T00:00:00Z").getUTCDay());
            const startWeekend = weekend(form.startDate);
            const endWeekend = weekend(form.endDate);
            this.byId("registerMemberSelect").setValueState(member ? "None" : "Error");
            this.byId("registerStartDate").setValueState(form.startDate && !startWeekend ? "None" : "Error");
            this.byId("registerEndDate").setValueState(endBeforeStart || endWeekend ? "Error" : "None");
            if (!member) {
                MessageBox.error(text(this, "registerAbsenceMemberRequired"));
                return false;
            }
            if (!form.startDate || endBeforeStart || startWeekend || endWeekend) {
                let key = "registerAbsenceInvalid";
                if (startWeekend || endWeekend) key = "registerAbsenceWeekend";
                else if (endBeforeStart) key = "endBeforeStart";
                MessageBox.error(text(this, key));
                return false;
            }

            try {
                await api.request("/odata/v4/absence/registerForMember", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        employeeID: member.ID,
                        startDate: form.startDate,
                        // Leeg = einde onbekend; de duur volgt enkel uit de einddatum
                        endDate: form.endDate || null,
                        // Altijd volledige dag; de backend zet dit ook zelf
                        startDayPart: "FULL",
                        endDayPart: "FULL",
                        comment: form.comment || null
                    })
                });
                this._registerDialog.close();
                MessageToast.show(text(this, "registerAbsenceDone", [member.name]));
                return true;
            } catch (error) {
                if (!api.isAuthenticationRequired(error)) {
                    MessageBox.error(error.message || text(this, "registerAbsenceFailed"));
                }
                return false;
            }
        }
    };

    return dialog;
});
