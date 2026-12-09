sap.ui.define([
    "sap/ui/core/mvc/Controller",
    "sap/ui/model/json/JSONModel",
    "sap/ui/model/Filter",
    "sap/ui/model/FilterOperator",
    "sap/base/i18n/Localization",
    "sap/m/MessageBox",
    "sap/m/MessageToast",
    "teamapp/teamapp/model/api",
    "teamapp/teamapp/model/formatter"
], (Controller, JSONModel, Filter, FilterOperator, Localization, MessageBox, MessageToast, api, formatter) => {
    "use strict";

    const BASE = "/odata/v4/absence";
    const NEEDS_DECISION = "NEEDS_DECISION";
    const INCOMPLETE = "INCOMPLETE";
    const statusEquals = status => new Filter("status_code", FilterOperator.EQ, status);
    const pendingChange = () => new Filter("changeKind", FilterOperator.NE, null);
    const needsDecision = () => new Filter({ filters: [statusEquals("PENDING"), pendingChange()], and: false });
    const CHANGE_LABELS = {
        REGISTERED: "hrAbsences.eventRegistered", CORRECTED: "hrAbsences.eventCorrected",
        DECISION: "hrAbsences.eventDecision", REASON_UPDATED: "hrAbsences.eventReason",
        CHANGE_REQUESTED: "hrAbsences.changeRequested", CHANGE_APPROVED: "hrAbsences.changeApproved",
        CHANGE_REJECTED: "hrAbsences.changeRejected"
    };
    const localDate = date => [date.getFullYear(), date.getMonth() + 1, date.getDate()]
        .map((part, index) => String(part).padStart(index ? 2 : 4, "0")).join("-");

    return Controller.extend("teamapp.teamapp.controller.HRAbsences", {
        onInit() {
            this.getView().setModel(new JSONModel({
                employee: null, status: NEEDS_DECISION, type: "", from: "", to: "", historyError: false,
                filtersOpen: false, filterCount: 0, filtersLabel: this._text("hrAbsences.filters"),
                needsDecisionLabel: this._text("hrAbsences.needsDecision"),
                incompleteLabel: this._text("hrAbsences.incompleteQueue"),
                typeOptions: [{ key: "", text: this._text("hrAbsences.allTypes") }]
            }), "worklist");
            this.getView().setModel(new JSONModel({}), "hrForm");
            this.getView().setModel(new JSONModel({}), "hrDetails");
            this.getView().setModel(new JSONModel({ saving: false }), "hrDecision");
            this.getView().setModel(new JSONModel({}), "request");
            this._requestRecord = new JSONModel();
            const detailPage = this.byId("hrAbsenceDetailPage");
            detailPage.setModel(this._requestRecord);
            detailPage.bindElement("/");
            const router = this.getOwnerComponent().getRouter();
            this._route = router.getRoute("RouteHRAbsences");
            this._detailRoute = router.getRoute("RouteHRAbsenceDetail");
            this._queueToken = 0;
            this._detailToken = 0;
            this._route.attachPatternMatched(this._onMatched, this);
            this._detailRoute.attachPatternMatched(this._onDetailMatched, this);
        },

        onExit() {
            this._route.detachPatternMatched(this._onMatched, this);
            this._detailRoute.detachPatternMatched(this._onDetailMatched, this);
            this._queueToken++;
            this._detailToken++;
        },

        _checkHR() {
            const component = this.getOwnerComponent();
            if (component.getModel("session").getProperty("/roles").includes("HR")) return true;
            component.getRouter().navTo("RouteMyAbsences", {}, true);
            return false;
        },

        async _onMatched(event) {
            if (!this._checkHR()) return;
            const nav = this.byId("hrAbsenceNavigation");
            if (nav.getCurrentPage() !== this.byId("hrAbsencesPage")) nav.backToPage(this.byId("hrAbsencesPage").getId(), "show");
            const employeeID = event.getParameter("arguments")["?query"]?.employee;
            const fromDetail = !!this._detailID;
            this._detailID = null;
            this._openedFromWorklist = false;
            this._detailToken++;
            if (fromDetail && this._openedWorklist && this._listEmployeeID === employeeID) {
                this.onRetryHistory();
                return;
            }
            this._openedWorklist = true;
            this._listEmployeeID = employeeID;
            this._loadTypeOptions();
            const worklist = this.getView().getModel("worklist");
            const routeMatch = this._routeMatch = (this._routeMatch || 0) + 1;
            worklist.setData({
                employee: null, status: NEEDS_DECISION, type: "", from: "", to: "", filtersOpen: false
            }, true);
            this.byId("filterPeriod").setValue("").setValueState("None");
            if (employeeID && /^[0-9a-f-]{36}$/i.test(employeeID)) {
                worklist.setProperty("/status", "");
                try {
                    const employee = await api.request(`${BASE}/Employees(${employeeID})?$select=ID,firstName,lastName,userId`);
                    if (routeMatch !== this._routeMatch) return;
                    worklist.setProperty("/employee", employee);
                    worklist.setProperty("/filtersOpen", true);
                } catch {
                    if (routeMatch !== this._routeMatch) return;
                    MessageToast.show(this._text("hrAbsences.employeeLoadError"));
                }
            }
            this._applyFilters();
        },

        onOpenRequest(event) {
            const ID = event.getParameter("listItem").getBindingContext().getProperty("ID");
            this._openedFromWorklist = true;
            this.getOwnerComponent().getRouter().navTo("RouteHRAbsenceDetail", { absenceId: ID });
        },

        _onDetailMatched(event) {
            if (!this._checkHR()) return;
            const page = this.byId("hrAbsenceDetailPage");
            const nav = this.byId("hrAbsenceNavigation");
            if (nav.getCurrentPage() !== page) nav.to(page.getId(), "show");
            this._detailID = event.getParameter("arguments").absenceId;
            this._loadRequestDetail();
        },

        onBackToWorklist() {
            if (this._openedFromWorklist) {
                window.history.back();
                return;
            }
            const query = this._listEmployeeID ? { "?query": { employee: this._listEmployeeID } } : {};
            this.getOwnerComponent().getRouter().navTo("RouteHRAbsences", query, true);
        },

        async _loadRequestDetail() {
            const ID = encodeURIComponent(this._detailID);
            const token = ++this._detailToken;
            const state = this.getView().getModel("request");
            state.setData({ busy: true, balances: [] });
            const [record, context] = await Promise.allSettled([
                api.request(`${BASE}/HRAbsences(${ID})?$expand=employee($select=ID,firstName,lastName,userId),type($select=code,name),status($select=code,name)`),
                api.request(`${BASE}/requestContext(absenceID=${ID})`)
            ]);
            if (token !== this._detailToken) return;
            this._requestRecord.setData(record.status === "fulfilled" ? record.value : {});
            state.setData({
                ...(context.status === "fulfilled" ? context.value : { balances: [] }),
                busy: false, ready: record.status === "fulfilled", error: record.status === "rejected",
                contextError: context.status === "rejected",
                balancePeriod: "request", visibleBalances: context.value?.balances || [],
                attachmentUrl: context.value?.hasAttachment ? `${BASE}/Absences(${ID})/attachment` : ""
            });
        },

        onBalancePeriodChange(event) {
            const model = this.getView().getModel("request");
            const period = event.getParameter("item").getKey();
            model.setProperty("/balancePeriod", period);
            model.setProperty("/visibleBalances", model.getProperty(period === "current" ? "/currentBalances" : "/balances"));
        },

        formatBalanceDays(days) {
            return days == null ? "–" : this._text(Number(days) === 1 ? "daysOne" : "daysOther", [Number(days)]);
        },

        formatRequestSubmitted(date) {
            return formatter.submitted(date, Localization.getLanguageTag().toString());
        },

        formatBalancePeriod(start, end) {
            const locale = Localization.getLanguageTag().toString();
            return start && end ? `${formatter.submitted(start, locale)} – ${formatter.submitted(end, locale)}` : "";
        },

        formatRequestProposal(kind, start, end, startPart, endPart) {
            return kind === "CANCEL" ? this._text("myAbsences.requestCancellation")
                : this.formatPeriod(start, end, startPart, endPart);
        },

        onChooseEmployee() {
            return this._chooseEmployee(false);
        },

        async _chooseEmployee(register) {
            try {
                this._picker ??= this.loadFragment({ name: "teamapp.teamapp.view.HRAbsenceEmployeePicker" })
                    .catch(error => {
                        this._picker = undefined;
                        throw error;
                    });
                const dialog = await this._picker;
                this._registerForSelection = register;
                dialog.getBinding("items").filter([]);
                dialog.open("");
            } catch {
                MessageBox.error(this._text("hrAbsences.employeeLoadError"));
            }
        },

        onSearchEmployee(event) {
            const terms = event.getParameter("value").trim().split(/\s+/).filter(Boolean);
            const filters = terms.map(term => new Filter({
                filters: ["firstName", "lastName", "userId"].map(field => new Filter(field, FilterOperator.Contains, term)),
                and: false
            }));
            event.getParameter("itemsBinding").filter(filters);
        },

        onEmployeeSelected(event) {
            const item = event.getParameter("selectedItem");
            if (!item) return;
            this._routeMatch++;
            const employee = item.getBindingContext().getObject();
            const worklist = this.getView().getModel("worklist");
            worklist.setProperty("/employee", employee);
            this._applyFilters();
            if (this._registerForSelection) return this._openForm(employee);
        },

        onClearEmployee() {
            this._routeMatch++;
            this.getView().getModel("worklist").setProperty("/employee", null);
            this._applyFilters();
        },

        onStatusFilter(event) {
            this._selectStatus(event.getSource().getSelectedKey());
        },

        onSelectQueue(status) {
            this._selectStatus(status);
        },

        onToggleFilters() {
            const model = this.getView().getModel("worklist");
            model.setProperty("/filtersOpen", !model.getProperty("/filtersOpen"));
        },

        onClearFilters() {
            this._routeMatch++;
            const model = this.getView().getModel("worklist");
            const status = model.getProperty("/status");
            model.setData({
                employee: null, type: "", from: "", to: "",
                status: status === NEEDS_DECISION || status === INCOMPLETE ? status : ""
            }, true);
            this.byId("filterPeriod").setValue("").setValueState("None");
            this._applyFilters();
        },

        _selectStatus(status) {
            this.getView().getModel("worklist").setProperty("/status", status);
            this._applyFilters(false);
        },

        onTypeFilter(event) {
            this.getView().getModel("worklist").setProperty("/type", event.getSource().getSelectedKey());
            this._applyFilters();
        },

        // Afwezigheidstypes die op een aanvraag kunnen staan (feestdagen niet: geen aanvraag nodig); eenmalig laden
        async _loadTypeOptions() {
            if (this._typesLoaded) return;
            try {
                const types = await api.request(`${BASE}/AbsenceTypes?$select=code,name&$filter=requestable%20eq%20true&$orderby=name`);
                this.getView().getModel("worklist").setProperty("/typeOptions", [{ key: "", text: this._text("hrAbsences.allTypes") }]
                    .concat((types.value || []).map(({ code, name }) => ({ key: code, text: name }))));
                this._typesLoaded = true;
            } catch (error) {
                if (!api.isAuthenticationRequired(error)) MessageToast.show(this._text("loadAbsenceTypesFailed"));
            }
        },

        onPeriodFilter(event) {
            const valid = event.getParameter("valid");
            const picker = event.getSource();
            const worklist = this.getView().getModel("worklist");
            picker.setValueState(valid ? "None" : "Error");
            if (!valid) return;
            const from = event.getParameter("from");
            const to = event.getParameter("to");
            worklist.setProperty("/from", from ? localDate(from) : "");
            worklist.setProperty("/to", to ? localDate(to) : "");
            this._applyFilters();
        },

        _scopeFilters() {
            const { employee, type, from, to } = this.getView().getModel("worklist").getData();
            const filters = [];
            if (employee) filters.push(new Filter("employee_ID", FilterOperator.EQ, employee.ID));
            if (type) filters.push(new Filter("type_code", FilterOperator.EQ, type));
            if (to) filters.push(new Filter("startDate", FilterOperator.LE, to));
            if (from) filters.push(new Filter({ filters: [
                new Filter("endDate", FilterOperator.GE, from),
                new Filter({ filters: [
                    new Filter("endDate", FilterOperator.EQ, null), new Filter("knownUntil", FilterOperator.GE, from)
                ], and: true })
            ], and: false }));
            return filters;
        },

        _applyFilters(refreshCounts = true) {
            const model = this.getView().getModel("worklist");
            const { employee, status, type, from, to } = model.getData();
            const detailedStatus = status && status !== NEEDS_DECISION && status !== INCOMPLETE;
            const filterCount = [employee, type, from || to, detailedStatus].filter(Boolean).length;
            model.setProperty("/filterCount", filterCount);
            model.setProperty("/filtersLabel", filterCount
                ? this._text("hrAbsences.queueCount", [this._text("hrAbsences.filters"), filterCount])
                : this._text("hrAbsences.filters"));
            const scope = this._scopeFilters();
            const filters = [...scope];
            if (status === NEEDS_DECISION) filters.push(needsDecision());
            else if (status === "CHANGE_PENDING") filters.push(pendingChange());
            else if (status) {
                filters.push(statusEquals(status));
                if (status === "APPROVED") filters.push(new Filter("changeKind", FilterOperator.EQ, null));
            }
            const binding = this.byId("employeeAbsences").getBinding("items");
            binding.filter(filters);
            if (binding.isSuspended()) binding.resume();
            if (refreshCounts) this._refreshQueueCounts(scope);
        },

        async _refreshQueueCounts(scope = this._scopeFilters()) {
            const token = ++this._queueToken;
            const model = this.getView().getModel("worklist");
            const queues = [
                ["needsDecisionLabel", "hrAbsences.needsDecision", needsDecision()],
                ["incompleteLabel", "hrAbsences.incompleteQueue", statusEquals(INCOMPLETE)]
            ];
            queues.forEach(([property, label]) => model.setProperty("/" + property, this._text(label)));
            await Promise.all(queues.map(async ([property, label, filter]) => {
                const binding = this.getView().getModel().bindList("/HRAbsences", undefined, undefined,
                    [...scope, filter], { $select: "ID", $count: true });
                try {
                    await binding.requestContexts(0, 1);
                    const count = binding.getHeaderContext().getProperty("$count");
                    if (token === this._queueToken && Number.isFinite(count)) {
                        model.setProperty("/" + property, this._text("hrAbsences.queueCount", [this._text(label), count]));
                    }
                } catch {
                    // The worklist remains usable if the count request fails.
                } finally {
                    binding.destroy();
                }
            }));
        },

        onHistoryRequested() {
            this.getView().getModel("worklist").setProperty("/historyError", false);
        },

        onHistoryReceived(event) {
            const error = event.getParameter("error");
            if (error && !error.canceled) this.getView().getModel("worklist").setProperty("/historyError", true);
        },

        onRetryHistory() {
            if (this._detailID) return this._loadRequestDetail();
            const binding = this.byId("employeeAbsences").getBinding("items");
            if (binding.isSuspended()) this._applyFilters();
            else {
                binding.refresh();
                this._refreshQueueCounts();
            }
        },

        onRegister() {
            const employee = this.getView().getModel("worklist").getProperty("/employee");
            return employee ? this._openForm(employee) : this._chooseEmployee(true);
        },

        // ---- Beslissen over een aanvraag (enkel PENDING) ----
        // TODO: open vraag (docs/role-access-findings.md): mag HR een eigen aanvraag goedkeuren?
        // Nu beslist de backend; de UI blokkeert dit niet.
        async onApprove(event) {
            const absence = event.getSource().getBindingContext().getObject();
            const summary = this._decisionSummary(absence);
            const balance = absence.changeKind ? "" : await this._approvalBalance(absence.ID);
            MessageBox.confirm(this._text("hrAbsences.approveConfirm", [[summary, balance].filter(Boolean).join("\n")]), {
                actions: [this._text("hrAbsences.approve"), MessageBox.Action.CANCEL],
                emphasizedAction: this._text("hrAbsences.approve"),
                onClose: async (action) => {
                    if (action !== this._text("hrAbsences.approve")) return;
                    if (await this._decide(absence, true)) {
                        MessageToast.show(this._text("hrAbsences.approved"));
                        this.onRetryHistory();
                    }
                }
            });
        },

        async _approvalBalance(ID) {
            try {
                const context = await api.request(`${BASE}/requestContext(absenceID=${ID})`);
                if (context.balanceAfterApproval == null) return "";
                return this._text(context.balanceIsEstimate ? "hrAbsences.balanceEstimate" : "hrAbsences.balanceAfterApproval",
                    [context.balanceAfterApproval]);
            } catch {
                return "";
            }
        },

        async onReject(event) {
            const absence = event.getSource().getBindingContext().getObject();
            this.getView().getModel("hrDecision").setData({
                absence, summary: this._decisionSummary(absence), reason: "", reasonState: "None", saving: false
            });
            try {
                this._rejectDialog ??= this.loadFragment({ name: "teamapp.teamapp.view.HRAbsenceReject" }).catch((error) => {
                    this._rejectDialog = undefined;
                    throw error;
                });
                (await this._rejectDialog).open();
            } catch {
                MessageBox.error(this._text("hrAbsences.formLoadError"));
            }
        },

        async onCancelReject() {
            (await this._rejectDialog).close();
        },

        onRejectReasonChange(event) {
            if (event.getParameter("value").trim()) {
                this.getView().getModel("hrDecision").setProperty("/reasonState", "None");
            }
        },

        async onConfirmReject() {
            const model = this.getView().getModel("hrDecision");
            const { absence, reason, saving } = model.getData();
            if (saving) return;
            // Een afwijzing vraagt altijd een reden
            const text = (reason || "").trim();
            if (!text) {
                model.setProperty("/reasonState", "Error");
                return;
            }
            model.setProperty("/saving", true);
            try {
                if (!await this._decide(absence, false, text)) return;
                (await this._rejectDialog).close();
                MessageToast.show(this._text("hrAbsences.rejected"));
                this.onRetryHistory();
            } finally {
                model.setProperty("/saving", false);
            }
        },

        // Status wijzigen; toont de servermelding bij een fout. Geeft true terug als het gelukt is.
        async _decide(absence, approve, reason = null) {
            try {
                await api.postAction(BASE, "decideAbsence", {
                    absenceID: absence.ID, expectedModifiedAt: absence.modifiedAt ?? null, approve, reason
                });
                return true;
            } catch (error) {
                if (!api.isAuthenticationRequired(error)) {
                    MessageBox.error(error.message || this._text("hrAbsences.decisionError"));
                }
                return false;
            }
        },

        _decisionSummary(absence) {
            const name = this.formatName(absence.employee?.firstName, absence.employee?.lastName, absence.employee?.userId);
            const period = this.formatPeriod(absence.startDate, absence.endDate, absence.startDayPart_code, absence.endDayPart_code);
            const requested = this.formatPeriod(absence.requestedStartDate, absence.requestedEndDate,
                absence.requestedStartDayPart, absence.requestedEndDayPart);
            const proposal = absence.changeKind === "CANCEL" ? this._text("myAbsences.requestCancellation")
                : requested && this._text("myAbsences.proposedPeriod", [requested]);
            return [name, period, proposal].filter(Boolean).join(" · ");
        },

        onCorrect(event) {
            const absence = event.getSource().getBindingContext().getObject();
            return this._openForm(absence.employee, absence);
        },

        async _openForm(employee, absence) {
            const model = this.getView().getModel("hrForm");
            model.setData({
                employee,
                absenceID: absence?.ID || "",
                registrationID: absence ? null : crypto.randomUUID?.(),
                expectedModifiedAt: absence?.modifiedAt ?? null,
                type: absence?.type_code || "",
                startDate: absence?.startDate || "",
                endDate: absence?.endDate || absence?.knownUntil || "",
                autoEnd: !absence || absence.startDate === absence.endDate,
                startDayPart: absence?.startDayPart_code || "FULL",
                endDayPart: absence?.endDayPart_code || "FULL",
                singleDayPart: absence?.startDayPart_code === "PM" ? "PM" : absence?.endDayPart_code === "AM" ? "AM" : "FULL",
                previousNote: absence?.hrNote || "",
                hrNote: "",
                saving: false
            });

            try {
                this._form ??= this.loadFragment({ name: "teamapp.teamapp.view.HRAbsenceForm" })
                    .catch(error => {
                        this._form = undefined;
                        throw error;
                    });
                const dialog = await this._form;
                this.byId("hrStartDate").setValueState("None");
                this.byId("hrEndDate").setValueState("None");
                dialog.open();
            } catch {
                MessageBox.error(this._text("hrAbsences.formLoadError"));
            }
        },

        onDateChange(event) {
            const input = event.getSource();
            const valid = event.getParameter("valid");
            input.setValueState(valid ? "None" : "Error");
            const model = this.getView().getModel("hrForm");
            if (input === this.byId("hrEndDate")) {
                model.setProperty("/autoEnd", valid && !input.getValue());
            } else if (valid && model.getProperty("/autoEnd")) {
                model.setProperty("/endDate", input.getValue());
                this.byId("hrEndDate").setValueState("None");
            }
        },

        async onCancel() {
            const model = this.getView().getModel("hrForm");
            if (!model.getProperty("/saving")) (await this._form).close();
        },

        async onSave() {
            const model = this.getView().getModel("hrForm");
            const { absenceID, registrationID, expectedModifiedAt, employee, type, startDate, endDate, singleDayPart, hrNote, saving } = model.getData();
            if (saving) return;

            const error = this._validateForm({ type, startDate, endDate, hrNote });
            if (error) {
                MessageBox.error(this._text(error));
                return;
            }

            const single = startDate === endDate;
            const startDayPart = single ? (singleDayPart === "PM" ? "PM" : "FULL") : model.getProperty("/startDayPart");
            const endDayPart = single ? (singleDayPart === "AM" ? "AM" : "FULL") : model.getProperty("/endDayPart");
            const fields = { type, startDate, endDate, startDayPart, endDayPart, hrNote: hrNote.trim() };
            model.setProperty("/saving", true);
            try {
                if (!await this._confirmConflicts(employee.ID, fields, absenceID || registrationID)) return;
                if (absenceID) {
                    await api.postAction(BASE, "correctAbsence", { ...fields, absenceID, expectedModifiedAt });
                } else {
                    await api.postAction(BASE, "registerOnBehalf", { ...fields, employeeID: employee.ID, registrationID });
                }
                (await this._form).close();
                MessageToast.show(this._text(absenceID ? "hrAbsences.corrected" : "hrAbsences.registered"));
                this.onRetryHistory();
            } catch (error) {
                MessageBox.error(error.message || this._text("hrAbsences.saveError"));
            } finally {
                model.setProperty("/saving", false);
            }
        },

        async _confirmConflicts(employeeID, { startDate, endDate, startDayPart, endDayPart }, absenceID) {
            const args = `employeeID=${employeeID},startDate=${startDate},endDate=${endDate},startDayPart='${startDayPart}',endDayPart='${endDayPart}',absenceID=${absenceID || "null"}`;
            const warnings = [];
            try {
                const { absence, projects } = await api.request(`${BASE}/hrAbsenceConflicts(${args})`, { cache: "no-store" });
                if (absence) warnings.push(this._text("hrAbsences.overlapAbsence"));
                if (projects.length) warnings.push(this._text("hrAbsences.overlapProjects", [projects.join(", ")]));
            } catch (error) {
                if (api.isAuthenticationRequired(error)) throw error;
                warnings.push(this._text("hrAbsences.overlapUnavailable"));
            }
            if (!warnings.length) return true;
            const save = this._text("hrAbsences.saveAnyway");
            return new Promise(resolve => MessageBox.warning(warnings.join("\n"), {
                title: this._text("hrAbsences.overlapTitle"), actions: [MessageBox.Action.CANCEL, save],
                emphasizedAction: MessageBox.Action.CANCEL, onClose: action => resolve(action === save)
            }));
        },

        _validateForm({ type, startDate, endDate, hrNote }) {
            if (!type) return "typeRequired";
            if (!startDate || !endDate || ["hrStartDate", "hrEndDate"].some(id => this.byId(id).getValueState() === "Error")) {
                return "hrAbsences.datesRequired";
            }
            if (endDate < startDate) return "endBeforeStart";
            if (!hrNote.trim()) return "hrAbsences.noteRequired";
        },

        async onShowChanges(event) {
            const absence = event.getSource().getBindingContext().getObject();
            const model = this.getView().getModel("hrDetails");
            model.setData({
                ID: absence.ID, modifiedAt: absence.modifiedAt ?? null, employee: absence.employee,
                rejected: absence.status_code === "REJECTED", reason: absence.rejectReason || "", entries: []
            });
            try {
                this._details ??= this.loadFragment({ name: "teamapp.teamapp.view.HRAbsenceChanges" }).catch(error => {
                    this._details = undefined;
                    throw error;
                });
                (await this._details).open();
                await this.onReloadChanges();
            } catch {
                MessageBox.error(this._text("hrAbsences.historyLoadError"));
            }
        },

        async onReloadChanges() {
            const model = this.getView().getModel("hrDetails");
            const id = model.getProperty("/ID");
            let next = `${BASE}/HRAbsenceChanges?$filter=absenceID%20eq%20${id}&$orderby=createdAt%20desc,ID%20desc`;
            model.setProperty("/loading", true);
            model.setProperty("/error", false);
            try {
                const rows = [];
                while (next) {
                    const page = await api.request(next, { cache: "no-store" });
                    rows.push(...page.value);
                    const link = page["@odata.nextLink"];
                    const url = link && new URL(link, new URL(next, window.location.origin));
                    next = url ? url.pathname + url.search : "";
                }
                if (model.getProperty("/ID") === id) {
                    model.setSizeLimit(Math.max(rows.length, 100));
                    model.setProperty("/entries", rows.map(row => this._changeEntry(row)));
                }
            } catch {
                if (model.getProperty("/ID") === id) model.setProperty("/error", true);
            } finally {
                if (model.getProperty("/ID") === id) model.setProperty("/loading", false);
            }
        },

        _changeEntry(row) {
            const get = (side, field) => row[side]?.[field] ?? row[`${side}_${field}`];
            const period = side => this.formatPeriod(...["startDate", "endDate", "startDayPart", "endDayPart"].map(field => get(side, field)));
            const proposal = side => {
                const kind = get(side, "changeKind");
                if (kind === "CANCEL") return this._text("myAbsences.requestCancellation");
                return this.formatPeriod(...["requestedStartDate", "requestedEndDate", "requestedStartDayPart", "requestedEndDayPart"]
                    .map(field => get(side, field)));
            };
            const fields = [
                ["myAbsences.colPeriod", period("previous"), period("current")],
                ["absenceType", get("previous", "typeCode"), get("current", "typeCode")],
                ["myAbsences.colStatus", get("previous", "statusCode"), get("current", "statusCode")],
                ["hrAbsences.knownUntil", get("previous", "knownUntil"), get("current", "knownUntil")],
                ["myAbsences.detailComment", get("previous", "comment"), get("current", "comment")],
                ["hrAbsences.note", get("previous", "hrNote"), get("current", "hrNote")],
                ["hrAbsences.rejectionReason", get("previous", "rejectReason"), get("current", "rejectReason")],
                ["hrAbsences.proposedChange", proposal("previous"), proposal("current")],
                ["hrAbsences.changeReason", get("previous", "changeDecisionReason"), get("current", "changeDecisionReason")]
            ].filter(([, previous, current]) => (previous || "") !== (current || ""))
                .map(([key, previous, current]) => ({
                    label: this._text(key),
                    previous: this._text("hrAbsences.previousValue", [previous || this._text("hrAbsences.emptyValue")]),
                    current: this._text("hrAbsences.currentValue", [current || this._text("hrAbsences.emptyValue")])
                }));
            const language = Localization.getLanguageTag().toString();
            const date = new Intl.DateTimeFormat(language, { dateStyle: "medium", timeStyle: "short" }).format(new Date(row.createdAt));
            return { title: this._text(CHANGE_LABELS[row.event]), byline: this._text("hrAbsences.changeByline", [row.createdBy, date]), fields };
        },

        async onRecordReason() {
            const model = this.getView().getModel("hrDetails");
            const { ID, modifiedAt, reason, saving } = model.getData();
            if (saving || !reason.trim()) return;
            model.setProperty("/saving", true);
            try {
                await api.postAction(BASE, "recordRejectionReason", { absenceID: ID, expectedModifiedAt: modifiedAt, reason: reason.trim() });
                (await this._details).close();
                MessageToast.show(this._text("hrAbsences.reasonSaved"));
                this.onRetryHistory();
            } catch (error) {
                MessageBox.error(error.message || this._text("hrAbsences.saveError"));
            } finally {
                model.setProperty("/saving", false);
            }
        },

        async onCloseChanges() {
            if (!this.getView().getModel("hrDetails").getProperty("/saving")) (await this._details).close();
        },

        formatName(firstName, lastName, userId, fallback = "") {
            return [firstName, lastName].filter(Boolean).join(" ") || userId || fallback;
        },

        formatPeriod(startDate, endDate, startPart, endPart) {
            const bundle = this.getOwnerComponent().getModel("i18n").getResourceBundle();
            const locale = Localization.getLanguageTag().toString();
            if (startDate && !endDate) {
                const start = formatter.period(startDate, startDate, startPart, "FULL", bundle, locale, true);
                return bundle.getText("myAbsences.periodOpenEnded", [start]);
            }
            return formatter.period(startDate, endDate, startPart, endPart, bundle, locale, true);
        },

        formatStatus(code, changeKind) {
            return formatter.statusState(changeKind ? "CHANGE_PENDING" : code);
        },

        // Status nooit enkel met kleur: altijd icoon + tekst
        formatStatusIcon(code, changeKind) {
            return formatter.statusIcon(changeKind ? "CHANGE_PENDING" : code);
        },

        _text(key, args) {
            return this.getOwnerComponent().getModel("i18n").getResourceBundle().getText(key, args);
        }
    });
});
