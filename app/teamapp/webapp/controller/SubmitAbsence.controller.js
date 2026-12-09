sap.ui.define([
    "sap/ui/core/mvc/Controller",
    "sap/ui/model/json/JSONModel",
    "sap/m/MessageToast",
    "sap/m/MessageBox",
    "teamapp/teamapp/model/api"
], (Controller, JSONModel, MessageToast, MessageBox, api) => {
    "use strict";

    return Controller.extend("teamapp.teamapp.controller.SubmitAbsence", {

        onInit() {
            this.getView().setModel(new JSONModel(this._emptyForm()), "form");
            this.getView().setModel(new JSONModel([]), "absenceTypes");
            this.getOwnerComponent().getRouter()
                .getRoute("RouteSubmitAbsence")
                .attachPatternMatched(this._loadAbsenceTypes, this);
        },

        async _loadAbsenceTypes() {
            this._fileReader?.abort();
            this.getView().getModel("form").setData(this._emptyForm());
            for (const id of ["typeSelect", "startDate", "endDate"]) {
                this.byId(id).setValueState("None");
            }
            this.getOwnerComponent().getSessionPromise()
                .then((user) => user && this._requestAbsenceTypes())
                .catch((error) => {
                    if (!api.isAuthenticationRequired(error)) {
                        MessageBox.error(this._text("loadAbsenceTypesFailed"));
                    }
                });
        },

        async _requestAbsenceTypes() {
            try {
                const data = await api.request(
                    "/odata/v4/absence/AbsenceTypes?$select=code,name,certificateAfterDays&$filter=requestable%20eq%20true"
                );
                this.getView().getModel("absenceTypes").setData(data.value || []);
            } catch (error) {
                this.getView().getModel("absenceTypes").setData([]);
                if (!api.isAuthenticationRequired(error)) {
                    MessageBox.error(this._text("loadAbsenceTypesFailed"));
                }
            }
        },

        _emptyForm() {
            return {
                type: "", startDate: null, endDate: null,
                comment: "",
                busy: false, reading: false, attachmentAllowed: false,
                attachment: null, attachmentType: "", attachmentName: ""
            };
        },

        // Open the file picker (works on desktop and mobile)
        _pickFile() {
            const input = document.createElement("input");
            input.type = "file";
            input.accept = "application/pdf,image/jpeg,image/png";
            input.onchange = () => this._readFile(input.files[0]);
            input.click();
        },

        // Validate the file and keep it as base64 in the form model
        _readFile(file) {
            if (!file) { return; }
            if (!["application/pdf", "image/jpeg", "image/png"].includes(file.type)) {
                MessageBox.error(this._text("attachmentWrongType"));
                return;
            }
            if (file.size > 10 * 1024 * 1024) {
                MessageBox.error(this._text("attachmentTooLarge"));
                return;
            }
            this.onRemoveAttachment();
            const form = this.getView().getModel("form");
            const reader = this._fileReader = new FileReader();
            form.setProperty("/reading", true);
            reader.onloadend = () => {
                if (this._fileReader !== reader) return;
                this._fileReader = null;
                form.setProperty("/reading", false);
            };
            reader.onerror = () => MessageBox.error(this._text("attachmentReadFailed"));
            reader.onload = () => {
                form.setProperty("/attachment", reader.result.split(",")[1]);
                form.setProperty("/attachmentType", file.type);
                form.setProperty("/attachmentName", file.name);
            };
            reader.readAsDataURL(file);
        },

        onChooseFile() { this._pickFile(); },

        onTypeChange() {
            const form = this.getView().getModel("form");
            const code = form.getProperty("/type");
            const type = this.getView().getModel("absenceTypes").getData().find(item => item.code === code);
            const allowed = code === "SICK" || !!type?.certificateAfterDays;
            form.setProperty("/attachmentAllowed", allowed);
            if (!allowed) this.onRemoveAttachment();
        },

        onRemoveAttachment() {
            this._fileReader?.abort();
            const form = this.getView().getModel("form");
            form.setProperty("/attachment", null);
            form.setProperty("/attachmentType", "");
            form.setProperty("/attachmentName", "");
        },

        _text(key) {
            return this.getOwnerComponent().getModel("i18n").getResourceBundle().getText(key);
        },

        _validate(form) {
            const check = (id, bad, key) => {
                const c = this.byId(id);
                c.setValueState(bad ? "Error" : "None");
                c.setValueStateText(bad ? this._text(key) : "");
                return !bad;
            };
            const t = check("typeSelect", !form.type, "typeRequired");
            const s = check("startDate", !form.startDate, "startRequired");
            const e = check("endDate",
                !form.endDate || (form.startDate && form.endDate < form.startDate),
                form.endDate ? "endBeforeStart" : "endRequired");
            return t && s && e;
        },

        async onSubmitAbsence() {
            const form = this.getView().getModel("form").getData();
            if (form.busy || form.reading || !this._validate(form)) { return; }
            const url = this.getView().getModel().getServiceUrl() + "Absences";
            this.getView().getModel("form").setProperty("/busy", true);
            try {
                const csrfResponse = await fetch(this.getView().getModel().getServiceUrl(), {
                    credentials: "include",
                    headers: {
                        "X-CSRF-Token": "Fetch"
                    }
                });
                if (api.isAuthenticationResponse(csrfResponse)) {
                    throw api.authenticationRequired(csrfResponse);
                }
                if (!csrfResponse.ok) {
                    throw new Error(`CSRF token request failed with status ${csrfResponse.status}`);
                }

                const response = await fetch(url, {
                    method: "POST",
                    credentials: "include",
                    headers: {
                        "Content-Type": "application/json",
                        "X-CSRF-Token": csrfResponse.headers.get("X-CSRF-Token") || ""
                    },
                    body: JSON.stringify({
                        type_code: form.type,
                        startDate: form.startDate || null,
                        endDate: form.endDate || null,
                        comment: form.comment || null,
                        startDayPart_code: "FULL", // tijdelijk, dagdelen komen in de volgende taak
                        endDayPart_code: "FULL",
                        // Only sent when a file was chosen (attachment is optional)
                        ...(form.attachment && {
                            attachment: form.attachment,
                            attachmentType: form.attachmentType,
                            attachmentName: form.attachmentName
                        })
                    })
                });

                if (api.isAuthenticationResponse(response)) {
                    throw api.authenticationRequired(response);
                }
                if (!response.ok) {
                    const body = await response.json().catch(() => null);
                    MessageBox.error(body?.error?.message || this._text("submitFailed"));
                    return;
                }

                const absence = await response.json();
                MessageToast.show(this._text(
                    absence.status_code === "DRAFT" ? "draftSaved" : "requestSent"
                ));
                this.onNavBack();
            } catch (error) {
                if (!api.isAuthenticationRequired(error)) {
                    MessageBox.error(this._text("submitFailed"));
                }
            } finally {
                this.getView().getModel("form").setProperty("/busy", false);
            }
        },

        onNavBack() {
            this.getOwnerComponent().getRouter().navTo("RouteMyAbsences");
        }
    });
});
