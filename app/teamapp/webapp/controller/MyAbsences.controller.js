sap.ui.define([
    "sap/ui/core/mvc/Controller",
    "sap/ui/core/Fragment",
    "sap/ui/Device",
    "sap/ui/model/json/JSONModel",
    "sap/ui/model/Filter",
    "sap/ui/model/FilterOperator",
    "sap/ui/model/Sorter",
    "sap/base/i18n/Localization",
    "sap/m/MessageBox",
    "sap/m/MessageToast",
    "teamapp/teamapp/model/api",
    "teamapp/teamapp/model/formatter"
], (Controller, Fragment, Device, JSONModel, Filter, FilterOperator, Sorter, Localization, MessageBox, MessageToast, api, formatter) => {
    "use strict";

    const RANGE_SET = Device.media.RANGESETS.SAP_STANDARD;
    const ALL = "ALL";
    const BASE = "/odata/v4/absence";
    const STATUS_LABELS = {
        [ALL]: "myAbsences.tabAll", INCOMPLETE: "myAbsences.tabIncomplete",
        PENDING: "myAbsences.tabPending", CHANGE_PENDING: "myAbsences.changePending", APPROVED: "myAbsences.tabApproved",
        REJECTED: "myAbsences.tabRejected", WITHDRAWN: "myAbsences.tabWithdrawn"
    };
    const CALENDAR_SHORT_LABELS = {
        VACATION: "myAbsences.calendarType.VACATION",
        SICK: "myAbsences.calendarType.SICK",
        EMERGENCY: "myAbsences.calendarType.EMERGENCY",
        FAMILY: "myAbsences.calendarType.FAMILY",
        HOLIDAY: "myAbsences.calendarType.HOLIDAY",
        EDUCATION: "myAbsences.calendarType.EDUCATION",
        UNPAID: "myAbsences.calendarType.UNPAID",
        UNSET: "myAbsences.calendarType.UNSET"
    };
    // Sorteeropties: veld in het absences-model → kolomtitel
    const SORT_LABELS = {
        sortType: "myAbsences.colType", startDate: "myAbsences.colPeriod", sortDays: "myAbsences.colDays",
        sortStatus: "myAbsences.colStatus", createdAt: "myAbsences.colSubmitted"
    };
    const DETAIL_FIELDS = ["ID", "type_code", "status_code", "startDate", "endDate", "startDayPart_code",
        "endDayPart_code", "days", "createdAt", "modifiedAt", "comment", "registeredBy_ID", "knownUntil", "attachmentName",
        "changeKind", "requestedStartDate", "requestedEndDate", "requestedStartDayPart", "requestedEndDayPart",
        "changeDecisionReason"].join(",");
    const attachmentFields = ({ attachment, attachmentType, attachmentName }) =>
        attachment ? { attachment, attachmentType, attachmentName } : {};
    const appointmentDate = (iso, hour, minute = 0) => {
        const [year, month, day] = iso.split("-").map(Number);
        return new Date(year, month - 1, day, hour, minute);
    };

    return Controller.extend("teamapp.teamapp.controller.MyAbsences", {

        onInit() {
            this.getView().setModel(new JSONModel(this._emptyForm()), "form");
            this.getView().setModel(new JSONModel([]), "absenceTypes");
            this.getView().setModel(new JSONModel([]), "absences");
            this.getView().setModel(new JSONModel({
                narrow: Device.media.getCurrentRange(RANGE_SET).name === "Phone",
                loading: false,
                loaded: false,
                error: false,
                filterKey: ALL,
                displayMode: "LIST",
                calendarDay: appointmentDate(formatter.todayIso(), 0),
                dayAppointments: [],
                // Standaard: laatst ingediend eerst
                sort: { path: "createdAt", descending: true },
                detailSaving: false,
                absenceCount: 0,
                statusOptions: Object.entries(STATUS_LABELS).map(([key, label]) => ({ key, text: this._text(label) }))
            }), "view");
            Device.media.attachHandler(this._onMediaChange, this, RANGE_SET);

            const router = this.getOwnerComponent().getRouter();
            router.getRoute("RouteMyAbsences").attachPatternMatched(this._onMatched, this);
        },

        onExit() {
            Device.media.detachHandler(this._onMediaChange, this, RANGE_SET);
        },

        // Telefoon (< 600 px): bestaande lijst; breder: tabel
        _onMediaChange(range) {
            this.getView().getModel("view").setProperty("/narrow", range.name === "Phone");
        },

        _onMatched() {
            this.getOwnerComponent().getSessionPromise()
                .then((user) => user && this._loadAbsences())
                .catch((error) => {
                    if (!api.isAuthenticationRequired(error)) {
                        this._setLoadState({ error: true });
                    }
                });
        },

        // Enkel de eigen afwezigheden, voor elke rol (userId komt uit me() via het session-model)
        async _loadAbsences() {
            const userId = this.getOwnerComponent().getModel("session").getProperty("/userId");
            const filter = encodeURIComponent(`employee/userId eq '${String(userId).replace(/'/g, "''")}'`);
            const url = "/odata/v4/absence/Absences?$expand=type($select=code,name),status($select=code,name)"
                + `&$select=${DETAIL_FIELDS}&$orderby=startDate desc,ID&$filter=${filter}`;

            this._setLoadState({ loading: true, error: false });
            try {
                const data = await api.request(url, { cache: "no-store" });
                this._setAbsences(data.value || [], userId);
                this._setLoadState({ loading: false, loaded: true });
            } catch (error) {
                this._setAbsences([]);
                this._setLoadState({ loading: false, loaded: false, error: !api.isAuthenticationRequired(error) });
            }
        },

        _setLoadState(state) {
            const model = this.getView().getModel("view");
            for (const [key, value] of Object.entries(state)) {
                model.setProperty("/" + key, value);
            }
        },

        _setAbsences(absences, userId) {
            const model = this.getView().getModel("absences");
            const view = this.getView().getModel("view");
            const expandedByYear = new Map(model.getData().map(({ year, expanded }) => [year, expanded]));
            const byYear = new Map();
            for (const absence of absences) {
                const displayStatus = absence.changeKind ? "CHANGE_PENDING" : absence.status_code;
                const changeRejected = displayStatus === "APPROVED" && Boolean(absence.changeDecisionReason);
                const readKey = `teamapp.absenceRead:${encodeURIComponent(userId)}:${absence.ID}`;
                // Include the effective period so an approved date change can become unread again.
                const statusVersion = JSON.stringify([displayStatus, absence.changeKind, changeRejected,
                    absence.startDate, absence.endDate, absence.startDayPart_code, absence.endDayPart_code,
                    changeRejected ? absence.modifiedAt : null]);
                const unread = this._readVersion(readKey) !== statusVersion;
                const year = (absence.startDate || absence.createdAt || "").slice(0, 4);
                const filterStatus = displayStatus === "DRAFT" ? "INCOMPLETE" : displayStatus;
                if (!byYear.has(year)) byYear.set(year, []);
                byYear.get(year).push({
                    ...absence, displayStatus, filterStatus, changeRejected, readKey, statusVersion, unread,
                    // Sorteren op wat de gebruiker ziet: getoonde namen, echte datums en getallen
                    sortType: absence.type?.name || this._text("myAbsences.typeNotSet"),
                    sortStatus: absence.changeKind ? this._text("myAbsences.changePending") : (absence.status?.name || ""),
                    sortDays: Number(absence.days) || 0
                });
            }
            const years = [...byYear.keys()].sort().reverse().map(year => ({
                year, items: byYear.get(year), expanded: expandedByYear.get(year) ?? true
            }));
            model.setSizeLimit(Math.max(100, absences.length));
            model.setData(years);
            this._applySort();
            this._applyStatusFilter(view.getProperty("/filterKey"));
            view.setProperty("/absenceCount", absences.length);
        },

        _readVersion(key) {
            try {
                return globalThis.localStorage.getItem(key);
            } catch {
                return this._readVersions?.get(key);
            }
        },

        _markRead(context, absence) {
            if (!absence.unread || context.getObject() !== absence) return;
            try {
                globalThis.localStorage.setItem(absence.readKey, absence.statusVersion);
            } catch {
                this._readVersions ??= new Map();
                this._readVersions.set(absence.readKey, absence.statusVersion);
            }
            context.getModel().setProperty("unread", false, context);
            this._applySort();
        },

        onRetry() {
            this._loadAbsences();
        },

        onStatusFilterChange(event) {
            this._applyStatusFilter(event.getSource().getSelectedKey());
        },

        onDisplayModeChange(mode) {
            this.getView().getModel("view").setProperty("/displayMode", mode);
            this.byId(mode === "LIST" ? "listMode" : "calendarMode").setPressed(true);
        },

        _applyStatusFilter(key) {
            const view = this.getView().getModel("view");
            view.setProperty("/filterKey", key);
            const filters = key === ALL ? [] : [new Filter("filterStatus", FilterOperator.EQ, key)];
            let hasResults = false;
            for (const panel of this.byId("yearSections").getItems()) {
                const context = panel.getBindingContext("absences");
                const matches = key === ALL || context.getProperty("items").some(item => item.filterStatus === key);
                context.getModel().setProperty("matchesFilter", matches, context);
                hasResults ||= matches;
                for (const list of panel.getContent()) list.getBinding("items")?.filter(filters);
            }
            view.setProperty("/hasFilteredResults", hasResults);
            this._updateCalendar(key);
        },

        _updateCalendar(key) {
            const years = this.getView().getModel("absences").getData();
            const view = this.getView().getModel("view");
            const appointments = years.flatMap(({ items }) => items
                .filter(item => item.startDate && (key === ALL || item.filterStatus === key))
                .map(item => {
                    const endDate = item.endDate || item.knownUntil || item.startDate;
                    const shortLabel = CALENDAR_SHORT_LABELS[item.type_code || "UNSET"];
                    const status = item.changeKind ? this._text("myAbsences.changePending") : item.status?.name;
                    const description = item.changeRejected
                        ? [status, this._text("hrAbsences.changeRejected")].filter(Boolean).join(" · ")
                        : status;
                    return {
                        id: item.ID,
                        title: item.sortType,
                        phoneTitle: item.startDate === endDate && shortLabel ? this._text(shortLabel) : item.sortType,
                        description,
                        calendarTooltip: [item.sortType, description].filter(Boolean).join(" · "),
                        absence: item,
                        start: appointmentDate(item.startDate, item.startDayPart_code === "PM" ? 12 : 0),
                        end: appointmentDate(endDate,
                            item.endDayPart_code === "AM" ? 12 : 23, item.endDayPart_code === "AM" ? 0 : 59),
                        calendarType: item.status_code === "REJECTED" ? "Type03"
                            : item.displayStatus === "APPROVED" ? "Type08" : "Type01"
                    };
                }));
            view.setSizeLimit(Math.max(100, appointments.length));
            view.setProperty("/appointments", appointments);
            this._updateDayAgenda();
        },

        _updateDayAgenda() {
            const view = this.getView().getModel("view");
            const date = view.getProperty("/calendarDay");
            const dayStart = new Date(date.getFullYear(), date.getMonth(), date.getDate());
            const nextDay = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1);
            const appointments = view.getProperty("/appointments") || [];
            view.setProperty("/dayAppointments", appointments.filter(({ start, end }) => start < nextDay && end >= dayStart));
        },

        onCalendarMonthChange(event) {
            if (!this.getView().getModel("view").getProperty("/narrow")) return;
            const date = event.getParameter("date");
            const today = appointmentDate(formatter.todayIso(), 0);
            const currentMonth = date.getFullYear() === today.getFullYear() && date.getMonth() === today.getMonth();
            this._selectMobileDay(currentMonth ? today : date);
        },

        onCalendarMorePress(event) {
            if (this.getView().getModel("view").getProperty("/narrow")) {
                this._selectMobileDay(event.getParameter("date"));
            }
        },

        _selectMobileDay(date) {
            this.getView().getModel("view").setProperty("/calendarDay", date);
            this._updateDayAgenda();
        },

        // Sorteerknop: ViewSettingsDialog (lazy geladen, hergebruikt; wordt mee met de view vernietigd)
        async onOpenSortDialog() {
            this._sortDialog ??= await this.loadFragment({ name: "teamapp.teamapp.view.MyAbsencesSortDialog" });
            const { path, descending } = this.getView().getModel("view").getProperty("/sort");
            // Huidige sortering voorselecteren (de eerste keer: Submitted, aflopend)
            this._sortDialog.setSortDescending(descending);
            this._sortDialog.setSelectedSortItem(this._sortDialog.getSortItems().find((item) => item.getKey() === path));
            this._sortDialog.open();
        },

        onConfirmSort(event) {
            const item = event.getParameter("sortItem");
            if (!item) return;
            this.getView().getModel("view").setProperty("/sort", {
                path: item.getKey(), descending: event.getParameter("sortDescending")
            });
            this._applySort();
        },

        // Bv. "Sorted by Submitted ↓"
        formatSortInfo(path, descending) {
            const label = SORT_LABELS[path];
            if (!label) return "";
            return this._text(descending ? "myAbsences.sortedDescending" : "myAbsences.sortedAscending", [this._text(label)]);
        },

        // Sortering blijft behouden bij het wisselen van statusfilter (filter en sorter staan los op de binding)
        _applySort() {
            const { path, descending } = this.getView().getModel("view").getProperty("/sort");
            const sorters = [new Sorter("unread", true), new Sorter(path, descending), new Sorter("ID")];
            for (const panel of this.byId("yearSections").getItems()) {
                for (const list of panel.getContent()) list.getBinding("items")?.sort(sorters);
            }
        },

        async onAbsencePress(event) {
            const context = event.getParameter("listItem").getBindingContext("absences");
            await this._openAbsenceDetail(context);
        },

        async onCalendarAppointmentSelect(event) {
            const appointment = event.getParameter("appointment");
            if (!appointment) return;
            const context = this._findAbsenceContext(appointment.getKey());
            if (context) await this._openAbsenceDetail(context);
        },

        async onDayAppointmentPress(event) {
            const id = event.getParameter("listItem").getBindingContext("view").getProperty("id");
            const context = this._findAbsenceContext(id);
            if (context) await this._openAbsenceDetail(context);
        },

        async onCalendarDatePress(event) {
            const date = event.getParameter("startDate");
            if (!date) return;
            if (this.getView().getModel("view").getProperty("/narrow")) {
                this._selectMobileDay(date);
                return;
            }
            await this._openRequestForDate(date);
        },

        async _openRequestForDate(date) {
            const day = [date.getFullYear(), date.getMonth() + 1, date.getDate()]
                .map((part, index) => String(part).padStart(index === 0 ? 4 : 2, "0"))
                .join("-");
            await this._openAbsenceDialog({ ...this._emptyForm(), startDate: day, endDate: day });
        },

        _findAbsenceContext(id) {
            const model = this.getView().getModel("absences");
            const years = model.getData();
            const yearIndex = years.findIndex(({ items }) => items.some(item => item.ID === id));
            if (yearIndex < 0) return null;
            const itemIndex = years[yearIndex].items.findIndex(item => item.ID === id);
            return model.getContext(`/${yearIndex}/items/${itemIndex}`);
        },

        async _openAbsenceDetail(context) {
            const absence = context.getObject();
            this._detailDialog ??= await this.loadFragment({ name: "teamapp.teamapp.view.AbsenceDetailDialog" });
            const view = this.getView().getModel("view");
            view.setProperty("/rejectReason", "");
            this._detailDialog.bindElement({ path: context.getPath(), model: "absences" });
            view.setProperty("/changeProposal", absence.changeKind === "CANCEL"
                ? this._text("myAbsences.requestCancellation")
                : this.formatPeriod(absence.requestedStartDate, absence.requestedEndDate,
                    absence.requestedStartDayPart, absence.requestedEndDayPart));
            this._detailDialog.open();
            this._markRead(context, absence);
            if (absence.status_code !== "REJECTED") return;
            try {
                const result = await api.request(`/odata/v4/absence/myRejectionReason(absenceID=${absence.ID})`, { cache: "no-store" });
                if (this._detailDialog.getBindingContext("absences")?.getProperty("ID") === absence.ID) {
                    view.setProperty("/rejectReason", result?.value || "");
                }
            } catch (error) {
                if (!api.isAuthenticationRequired(error)) MessageToast.show(this._text("myAbsences.reasonLoadError"));
            }
        },

        onCloseDetail() {
            this._detailDialog.close();
        },

        formatAttachmentUrl(ID) {
            return ID ? `${BASE}/Absences(${encodeURIComponent(ID)})/attachment` : "";
        },

        async onRequestAbsence() {
            const view = this.getView().getModel("view");
            if (view.getProperty("/narrow") && view.getProperty("/displayMode") === "CALENDAR") {
                await this._openRequestForDate(view.getProperty("/calendarDay"));
                return;
            }
            await this._openAbsenceDialog(this._emptyForm());
        },

        async onEditRequest() {
            const absence = this._detailDialog.getBindingContext("absences").getObject();
            await this._openAbsenceDialog({
                ...this._emptyForm(),
                editId: absence.ID,
                changeKind: absence.status_code === "APPROVED" ? "MODIFY" : "",
                modifiedAt: absence.modifiedAt,
                type: absence.type_code,
                startDate: absence.startDate,
                endDate: absence.endDate,
                startDayPart: absence.startDayPart_code || "FULL",
                endDayPart: absence.endDayPart_code || "FULL",
                comment: absence.comment || ""
            });
        },

        onRequestCancellation() {
            const { ID, modifiedAt } = this._detailDialog.getBindingContext("absences").getObject();
            MessageBox.confirm(this._text("myAbsences.confirmCancellation"), {
                onClose: async action => {
                    if (action !== MessageBox.Action.OK) return;
                    await this._saveEdit({ editId: ID, modifiedAt, changeKind: "CANCEL" });
                }
            });
        },

        // Registratie door de lead aanvullen: zelfde dialoog, vooraf ingevuld
        async onCompleteAbsence(event) {
            const absence = event.getSource().getBindingContext("absences").getObject();
            await this._openAbsenceDialog({
                ...this._emptyForm(),
                completeId: absence.ID,
                startDate: absence.startDate,
                startDayPart: absence.startDayPart_code || "FULL",
                endDayPart: absence.endDayPart_code || "FULL",
                endDate: absence.endDate || absence.knownUntil || absence.startDate,
                comment: absence.comment || ""
            });
        },

        async _openAbsenceDialog(formData) {
            if (!this._absenceDialog) {
                this._absenceDialog = await Fragment.load({
                    id: this.getView().getId(),
                    name: "teamapp.teamapp.view.RequestAbsenceDialog",
                    controller: this
                });
                this.getView().addDependent(this._absenceDialog);
            }
            await this._requestAbsenceTypes();
            this.getView().getModel("form").setData(formData);
            this.onTypeChange();
            ["typeSelect", "startDate", "endDate"].forEach((id) => this.byId(id).setValueState("None"));
            this._absenceDialog.open();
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
                completeId: null, editId: null, changeKind: "", saving: false,
                type: "", startDate: null, endDate: null,
                startDayPart: "FULL", endDayPart: "FULL",
                comment: "",
                attachment: null, attachmentType: "", attachmentName: ""
            };
        },

        onChooseFile() {
            const input = document.createElement("input");
            input.type = "file";
            input.accept = "application/pdf,image/jpeg,image/png";
            input.onchange = () => this._readFile(input.files[0]);
            input.click();
        },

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
            const reader = new FileReader();
            reader.onload = () => {
                const form = this.getView().getModel("form");
                form.setProperty("/attachment", reader.result.split(",")[1]);
                form.setProperty("/attachmentType", file.type);
                form.setProperty("/attachmentName", file.name);
            };
            reader.readAsDataURL(file);
        },

        onRemoveAttachment() {
            const form = this.getView().getModel("form");
            form.setProperty("/attachment", null);
            form.setProperty("/attachmentType", "");
            form.setProperty("/attachmentName", "");
        },

        onTypeChange() {
            const form = this.getView().getModel("form");
            const code = form.getProperty("/type");
            const type = this.getView().getModel("absenceTypes").getData().find(item => item.code === code);
            const allowed = code === "SICK" || !!type?.certificateAfterDays;
            form.setProperty("/attachmentAllowed", allowed);
            if (!allowed) this.onRemoveAttachment();
        },

        onAttachDraftCertificate() {
            const { ID } = this._detailDialog.getBindingContext("absences").getObject();
            const input = document.createElement("input");
            input.type = "file";
            input.accept = "application/pdf,image/jpeg,image/png";
            input.onchange = () => this._uploadDraftCertificate(ID, input.files[0]);
            input.click();
        },

        _uploadDraftCertificate(ID, file) {
            if (!file) return;
            if (!["application/pdf", "image/jpeg", "image/png"].includes(file.type)) {
                MessageBox.error(this._text("attachmentWrongType"));
                return;
            }
            if (file.size > 10 * 1024 * 1024) {
                MessageBox.error(this._text("attachmentTooLarge"));
                return;
            }
            const view = this.getView().getModel("view");
            if (view.getProperty("/detailSaving")) return;
            view.setProperty("/detailSaving", true);
            const reader = new FileReader();
            reader.onerror = () => {
                view.setProperty("/detailSaving", false);
                MessageBox.error(this._text("myAbsences.certificateUploadFailed"));
            };
            reader.onload = async () => {
                try {
                    await api.write(BASE, `Absences(${encodeURIComponent(ID)})`, "PATCH", {
                        attachment: reader.result.split(",")[1],
                        attachmentType: file.type,
                        attachmentName: file.name
                    });
                    MessageToast.show(this._text("certificateAdded"));
                    await this._loadAbsences();
                    const context = this._findAbsenceContext(ID);
                    if (this._detailDialog.isOpen() && context) {
                        this._detailDialog.bindElement({ path: context.getPath(), model: "absences" });
                    }
                } catch (error) {
                    if (!api.isAuthenticationRequired(error)) {
                        MessageBox.error(error.message || this._text("myAbsences.certificateUploadFailed"));
                    }
                } finally {
                    view.setProperty("/detailSaving", false);
                }
            };
            reader.readAsDataURL(file);
        },

        async onSubmitDraft() {
            const absence = this._detailDialog.getBindingContext("absences").getObject();
            const view = this.getView().getModel("view");
            if (view.getProperty("/detailSaving")) return;
            view.setProperty("/detailSaving", true);
            try {
                await api.postAction(BASE, `Absences(${encodeURIComponent(absence.ID)})/AbsenceService.submit`, {});
                this._detailDialog.close();
                MessageToast.show(this._text("draftSubmitted"));
                await this._loadAbsences();
            } catch (error) {
                if (!api.isAuthenticationRequired(error)) {
                    MessageBox.error(error.message || this._text("certificateRequired"));
                }
            } finally {
                view.setProperty("/detailSaving", false);
            }
        },
        onWithdrawRequest() {
            const absence = this._detailDialog.getBindingContext("absences").getObject();
            MessageBox.confirm(this._text("withdrawConfirm"), {
                title: this._text("withdrawRequest"),
                actions: [MessageBox.Action.OK, MessageBox.Action.CANCEL],
                emphasizedAction: MessageBox.Action.OK,
                onClose: async (action) => {
                    if (action !== MessageBox.Action.OK) return;
                    try {
                        await api.postAction(BASE, `Absences(${absence.ID})/AbsenceService.withdraw`, {});
                        this._detailDialog.close();
                        MessageToast.show(this._text("requestWithdrawn"));
                        await this._loadAbsences();
                    } catch (error) {
                        if (!api.isAuthenticationRequired(error)) {
                            MessageBox.error(error.message || this._text("withdrawFailed"));
                        }
                    }
                }
            });
        },

        onCancelAbsence() {
            this._absenceDialog.close();
        },

        _validate(form) {
            const errors = [];
            const mark = (id, bad, key) => {
                this.byId(id).setValueState(bad ? "Error" : "None");
                if (bad) { errors.push(this._text(key)); }
            };
            mark("typeSelect", !form.editId && !form.type, "typeRequired");
            mark("startDate", !form.startDate, "startRequired");
            mark("endDate",
                !form.endDate || (form.startDate && form.endDate < form.startDate),
                form.endDate ? "endBeforeStart" : "endRequired");
            if (errors.length) {
                MessageBox.error(errors.join("\n"));
            }
            return !errors.length;
        },

        async onSubmitAbsence() {
            const model = this.getView().getModel("form");
            const form = model.getData();
            if (form.saving) return;
            if (!this._validate(form)) { return; }
            if (form.editId) {
                await this._saveEdit(form);
                return;
            }
            model.setProperty("/saving", true);
            try {
                const absence = form.completeId
                    ? await api.postAction(BASE, "completeAbsence", {
                        absenceID: form.completeId,
                        startDayPart: form.startDayPart,
                        endDate: form.endDate,
                        endDayPart: form.endDayPart,
                        type: form.type,
                        comment: form.comment || null,
                        ...attachmentFields(form)
                    })
                    : await api.write(BASE, "Absences", "POST", {
                        type_code: form.type,
                        startDate: form.startDate,
                        endDate: form.endDate,
                        comment: form.comment || null,
                        startDayPart_code: form.startDayPart,
                        endDayPart_code: form.endDayPart,
                        ...attachmentFields(form)
                    });
                this._absenceDialog.close();
                if (form.completeId) this._detailDialog?.close();
                MessageToast.show(this._text(
                    absence?.status_code === "DRAFT" ? "draftSaved" : "requestSent"
                ));
                await this._loadAbsences();
            } catch (error) {
                if (!api.isAuthenticationRequired(error)) {
                    MessageBox.error(error.message || this._text("submitFailed"));
                }
            } finally {
                model.setProperty("/saving", false);
            }
        },

        async _saveEdit(form) {
            const { editId, modifiedAt, changeKind, startDate, endDate, startDayPart, endDayPart, comment } = form;
            const model = this.getView().getModel("form");
            model.setProperty("/saving", true);
            try {
                if (changeKind) {
                    const period = changeKind === "MODIFY" ? { startDate, endDate, startDayPart, endDayPart } : {};
                    await api.postAction(BASE, "requestAbsenceChange", {
                        absenceID: editId, expectedModifiedAt: modifiedAt ?? null, kind: changeKind, ...period
                    });
                } else {
                    await api.write(BASE, `Absences(${editId})`, "PATCH", {
                        startDate, endDate, startDayPart_code: startDayPart, endDayPart_code: endDayPart, comment: comment || null
                    });
                }
                if (changeKind !== "CANCEL") this._absenceDialog.close();
                this._detailDialog.close();
                MessageToast.show(this._text(changeKind ? "myAbsences.changeSent" : "myAbsences.editSaved"));
                await this._loadAbsences();
            } catch (error) {
                if (!api.isAuthenticationRequired(error)) MessageBox.error(error.message || this._text("submitFailed"));
            } finally {
                model.setProperty("/saving", false);
            }
        },

        _text(key, args) {
            return this._bundle().getText(key, args);
        },

        _bundle() {
            return this.getOwnerComponent().getModel("i18n").getResourceBundle();
        },

        _locale() {
            return Localization.getLanguageTag().toString();
        },

        formatState(code) {
            return formatter.statusState(code);
        },

        formatIcon(code) {
            return formatter.statusIcon(code);
        },

        formatCalendarDay(date) {
            return date && new Intl.DateTimeFormat(this._locale(), {
                weekday: "long", day: "numeric", month: "long", year: "numeric"
            }).format(date);
        },

        // Altijd met jaartal, bv. "Thu 11 Feb 2027 – Fri 12 Feb 2027" en "Fri 27 Nov 2026 PM".
        // Zelfde regel in de tabel, de lijst en de detaildialoog.
        formatPeriod(startDate, endDate, startPart, endPart) {
            if (!startDate) return "";
            const startSuffix = startPart === "PM" ? "PM" : "";
            // Lead-registratie zonder einddatum
            if (!endDate) {
                return this._text("myAbsences.periodOpenEnded", [this._formatDay(startDate, startSuffix)]);
            }
            if (startDate === endDate) {
                return this._formatDay(startDate, startSuffix || (endPart === "AM" ? "AM" : ""));
            }
            return this._formatDay(startDate, startSuffix) + " – " + this._formatDay(endDate, endPart === "AM" ? "AM" : "");
        },

        // Eén dag via de bestaande helper ("Thu 11 Feb"), plus jaartal en eventueel AM/PM
        _formatDay(isoDate, part) {
            const day = formatter.period(isoDate, isoDate, "FULL", "FULL", this._bundle(), this._locale());
            const text = day + " " + isoDate.slice(0, 4);
            return part ? text + " " + this._text(part === "PM" ? "partPM" : "partAM") : text;
        },

        formatDays(days) {
            return formatter.days(days, this._bundle());
        },

        formatSubmitted(createdAt) {
            return formatter.submitted(createdAt, this._locale());
        }
    });
});
