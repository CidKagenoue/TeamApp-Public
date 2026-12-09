sap.ui.define([
    "sap/ui/core/mvc/Controller",
    "sap/ui/core/Fragment",
    "sap/ui/core/format/DateFormat",
    "sap/ui/model/json/JSONModel",
    "sap/ui/model/Sorter",
    "sap/m/MessageBox",
    "sap/m/MessageToast",
    "sap/ui/unified/DateRange",
    "teamapp/teamapp/model/api",
    "teamapp/teamapp/model/bookingSchedule",
    "teamapp/teamapp/model/formatter"
], (Controller, Fragment, DateFormat, JSONModel, Sorter, MessageBox, MessageToast, DateRange, api, bookingSchedule, formatter) => {
    "use strict";

    const BASE = "/odata/v4/project";
    const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
    const validDates = (start, end) => ISO_DATE.test(start) && ISO_DATE.test(end) && start <= end;
    const FIXED_PRICE = "FIXED_PRICE";
    const TIME_AND_MATERIAL = "TIME_AND_MATERIAL";
    // Rolcode van de Project lead-requirement (zelfde code als in ProjectRoles)
    const PROJECT_LEAD = "PROJECT_LEAD";
    // Sorteeropties van de lijst: veld in pr>/items → label
    const SORT_LABELS = {
        name: "projectName", sortType: "projectType", startDate: "projectSortStartDate", sortStatus: "projectStatus"
    };
    const get = (path) => api.request(BASE + "/" + path);
    const post = (action, data) => api.postAction(BASE, action, data);

    return Controller.extend("teamapp.teamapp.controller.Projects", {
        onInit() {
            // Standaard: startdatum, nieuwste eerst
            this._model = new JSONModel({
                loading: false, detail: false, ready: false, items: [], sort: { path: "startDate", descending: true }
            });
            this._form = new JSONModel({});
            this._assignment = new JSONModel({});
            this.getView().setModel(this._model, "pr");
            this.getView().setModel(this._form, "draft");
            this.getView().setModel(this._assignment, "booking");
            this._handover = new JSONModel({});
            this.getView().setModel(this._handover, "handover");
            this._dateFormat = DateFormat.getDateInstance({ style: "medium" });
            this._loadToken = 0;
            this._checkToken = 0;
            this._calendarToken = 0;
            const router = this.getOwnerComponent().getRouter();
            router.getRoute("RouteProjects").attachPatternMatched(() => this._load(), this);
            router.getRoute("RouteProject").attachPatternMatched((event) =>
                this._load(event.getParameter("arguments").projectId), this);
        },

        onExit() { this.onBeforeAssignmentClose(); },

        async _load(projectId) {
            this._projectId = projectId;
            const token = ++this._loadToken;
            const model = this._model;
            model.setProperty("/loading", true);
            model.setProperty("/error", "");
            model.setProperty("/ready", false);
            model.setProperty("/detail", !!projectId);
            model.setProperty("/project", {});
            try {
                const session = await this.getOwnerComponent().getSessionPromise();
                if (!session || token !== this._loadToken) return;
                const isHR = session.roles.includes("HR");
                model.setProperty("/isHR", isHR);
                model.setProperty("/canEdit", isHR || session.roles.includes("LeadEmployee"));
                if (projectId) {
                    const plan = await get("projectPlan(projectID=" + encodeURIComponent(projectId) + ")");
                    if (token !== this._loadToken) return;
                    const isTimeAndMaterial = plan.project.projectType === TIME_AND_MATERIAL;
                    // Project lead-requirement eerst, daarna de andere rollen (volgorde van de backend)
                    const requirements = (plan.requirements || []).map((row) => ({
                        ...row, estimate: isTimeAndMaterial ? row.daysPerWeek : row.estimatedHours, isLead: row.roleCode === PROJECT_LEAD
                    })).sort((a, b) => Number(b.isLead) - Number(a.isLead));
                    const estimated = requirements.reduce((total, row) => total + Math.round(Number(row.estimate) * 100), 0);
                    const allocated = requirements.reduce((total, row) => total + Math.round(Number(row.allocatedHours) * 100), 0);
                    const remaining = requirements.reduce((total, row) => total + Math.round(
                        Math.max(0, Number(row.estimatedHours) - Number(row.allocatedHours)) * 100), 0);
                    model.setProperty("/project", plan.project);
                    model.setProperty("/isTimeAndMaterial", isTimeAndMaterial);
                    // Nog geen Project lead-requirement: één placeholder-rij (geen schatting, geen boekingen);
                    // HR maakt de requirement aan via Edit. Telt niet mee in de totalen hierboven.
                    model.setProperty("/requirements", requirements.some(({ isLead }) => isLead) ? requirements : [{
                        isLead: true, isPlaceholder: true, roleCode: PROJECT_LEAD, roleName: this._text("projectLead"), notes: ""
                    }].concat(requirements));
                    // HR of de huidige owner bewerkt; een vroegere lead leest enkel
                    model.setProperty("/canEdit", isHR || !!plan.project.canEdit);
                    model.setProperty("/leadWarning", isHR ? this._leadWarning(plan.project) : null);
                    model.setProperty("/leadHistory", plan.leadHistory || []);
                    model.setProperty("/leadHistoryRows", (plan.leadHistory || []).map((row) => ({
                        employeeName: row.employeeName, periodText: this._leadPeriodText(row),
                        // Zelfde eenheid als de uren in Staffing: uren (Fixed price) of dagen (Time & Material)
                        amountText: this._text("projectAmountWithUnit", [this.formatHours(Number(isTimeAndMaterial ? row.days : row.hours) || 0),
                            this._text(isTimeAndMaterial ? "projectDayUnit" : "projectHourUnit")])
                    })));
                    model.setProperty("/leadText", this._leadText(plan.leadHistory || [], plan.project.ownerName));
                    model.setProperty("/assignments", (plan.assignments || []).map((assignment) => {
                        const amount = isTimeAndMaterial ? assignment.plannedDays : assignment.plannedHours;
                        return { ...assignment, amount, hasAmount: amount != null };
                    }));
                    model.setProperty("/summary", { estimated: estimated / 100, allocated: allocated / 100, remaining: remaining / 100 });
                } else {
                    const results = await get("Projects?$select=ID,name,startDate,endDate,status,projectType,ownerID,ownerActive,ownerRoleCode"
                        + "&$orderby=startDate desc,name");
                    if (token !== this._loadToken) return;
                    // Waarschuwing (enkel HR): de project lead is gedeactiveerd of heeft de rol Lead niet meer
                    this._projects = (results.value || []).map((project) => ({
                        ...project, leadWarning: isHR ? this._leadWarning(project) : null
                    }));
                    model.setSizeLimit(Math.max(100, this._projects.length));
                    this._filterProjects(this.byId("projectSearch").getValue());
                }
                model.setProperty("/ready", true);
            } catch (error) {
                if (token === this._loadToken && !api.isAuthenticationRequired(error)) {
                    model.setProperty("/error", error.message || this._text("projectsLoadFailed"));
                }
            } finally {
                if (token === this._loadToken) model.setProperty("/loading", false);
            }
        },

        onRetry() { return this._load(this._projectId); },

        _leadWarning({ ownerID, ownerActive, ownerRoleCode }) {
            if (!ownerID || (ownerActive !== false && ownerRoleCode === "LEAD")) return null;
            const key = ownerActive === false ? "projectLeadInactive" : "projectLeadRoleMissing";
            return { short: this._text(key + "Short"), text: this._text(key) };
        },

        _filterProjects(search) {
            const query = search.trim().toLowerCase();
            // sortType/sortStatus: sorteren op de getoonde naam, niet op de code
            this._model.setProperty("/items", (this._projects || []).filter((project) =>
                project.name.toLowerCase().includes(query)).map((project) => ({
                ...project, sortType: this.formatProjectType(project.projectType), sortStatus: this.formatStatus(project.status)
            })));
            this._applySort();
        },

        // Sorter op de binding: blijft actief tijdens het zoeken (zoeken vervangt enkel de data)
        _applySort() {
            const { path, descending } = this._model.getProperty("/sort");
            this.byId("projectList").getBinding("items")?.sort([new Sorter(path, descending), new Sorter("name")]);
        },

        async onOpenSortDialog() {
            const dialog = await this._dialog("ProjectsSortDialog");
            const { path, descending } = this._model.getProperty("/sort");
            dialog.setSortDescending(descending);
            dialog.setSelectedSortItem(dialog.getSortItems().find((item) => item.getKey() === path));
            dialog.open();
        },

        onConfirmSort(event) {
            const item = event.getParameter("sortItem");
            if (!item) return;
            this._model.setProperty("/sort", { path: item.getKey(), descending: event.getParameter("sortDescending") });
            this._applySort();
        },

        // Bv. "Sorted by Start date, descending"
        formatSortInfo(path, descending) {
            const label = SORT_LABELS[path];
            if (!label) return "";
            return this._text(descending ? "projectSortedDescending" : "projectSortedAscending", [this._text(label)]);
        },

        onSearch(event) {
            this._filterProjects(event.getParameter("newValue") ?? event.getParameter("query") ?? "");
        },

        onOpenProject(event) {
            const { ID } = event.getSource().getBindingContext("pr").getObject();
            this.getOwnerComponent().getRouter().navTo("RouteProject", { projectId: ID });
        },

        onBack() { this.getOwnerComponent().getRouter().navTo("RouteProjects"); },

        onOpenCalendar() {
            this.getOwnerComponent().getRouter().navTo("RouteTeamCalendar", { "?query": { project: this._projectId } });
        },

        async _dialog(fragment) {
            this._dialogs ??= {};
            this._dialogs[fragment] ??= Fragment.load({
                id: this.getView().getId(), name: "teamapp.teamapp.view." + fragment, controller: this
            }).then((dialog) => {
                this.getView().addDependent(dialog);
                return dialog;
            });
            return this._dialogs[fragment];
        },

        async onNewProject() { await this._editProject(); },

        async onEditProject() { await this._editProject(this._model.getProperty("/project")); },

        async _editProject(project) {
            try {
                // Rollen voor de keuzelijst: zonder Project lead (die rij is vast)
                const roles = this._model.getProperty("/roles")
                    || (await get("ProjectRoles?$select=code,name&$orderby=name")).value || [];
                this._model.setProperty("/roles", roles.filter(({ code }) => code !== PROJECT_LEAD));
                const leadRole = roles.find(({ code }) => code === PROJECT_LEAD);
                const requirements = project ? this._model.getProperty("/requirements").filter(({ isPlaceholder }) => !isPlaceholder).map((row) => ({
                    roleCode: row.roleCode, roleName: row.roleName, estimate: row.estimate, notes: row.notes ?? "", isLead: row.isLead
                })) : [];
                // Elk project heeft een Project lead-rij; leeg laten = standaard 1 dag per week (backend)
                if (!requirements.some(({ isLead }) => isLead) && project?.status !== "CLOSED") {
                    requirements.unshift({
                        roleCode: PROJECT_LEAD, roleName: leadRole?.name || this._text("projectLead"), estimate: "", notes: "", isLead: true
                    });
                }
                this._form.setData({
                    projectID: project?.ID ?? null, name: project?.name ?? "", description: project?.description ?? "",
                    projectType: project?.projectType ?? FIXED_PRICE,
                    startDate: project?.startDate ?? "", endDate: project?.endDate ?? "", status: project?.status ?? "PLANNED",
                    modifiedAt: project?.modifiedAt ?? null,
                    // Gesloten project: alleen-lezen zolang de status Closed blijft (zie onProjectStatusChange)
                    savedStatus: project?.status ?? null, editable: project?.status !== "CLOSED",
                    requirements, error: "", busy: false
                });
                (await this._dialog("ProjectEditor")).open();
            } catch (error) { this._showError(error); }
        },

        // ---------- Project lead (rij in Role requirements) ----------
        // Naam onder de rol: de huidige toegewezen lead; anders de owner van het project; enkel zonder owner
        // "Not assigned". Daarnaast een geplande overdracht.
        _leadText(history, ownerName) {
            const current = history.find(({ state }) => state === "CURRENT");
            const next = history.filter(({ state }) => state === "UPCOMING").at(-1);
            return [current?.employeeName || ownerName || this._text("projectLeadNone"),
                next ? this._text("projectLeadNext", [next.employeeName, this.formatDate(next.startDate)]) : ""]
                .filter(Boolean).join(" · ");
        },

        _leadPeriodText({ startDate, endDate, state }) {
            if (state === "CURRENT") return this._text("projectLeadPeriodCurrent", [this.formatDate(startDate)]);
            if (state === "UPCOMING") return this._text("projectLeadPeriodUpcoming", [this.formatDate(startDate)]);
            return this.formatPeriod(startDate, endDate || startDate);
        },

        async onShowLeadHistory() { (await this._dialog("ProjectLeadHistoryDialog")).open(); },

        async onCloseLeadHistory() { (await this._dialog("ProjectLeadHistoryDialog")).close(); },

        // Overdracht (enkel HR): actieve medewerkers met de rol Lead; startdatum standaard vandaag
        async _openLeadHandover() {
            try {
                const project = this._model.getProperty("/project");
                const employees = await get("planningEmployees()");
                const candidates = (employees.value || []).filter(({ accessRole }) => accessRole === "LEAD")
                    .map(({ ID, name, qualifications }) => ({
                        ID, name, functions: (qualifications || []).map(({ roleName }) => roleName).join(", ")
                    }));
                const today = formatter.todayIso();
                const projectEnd = project.projectType === TIME_AND_MATERIAL ? null : project.endDate;
                const first = project.startDate > today ? project.startDate : today;
                this._handover.setSizeLimit(Math.max(100, candidates.length));
                this._handover.setData({
                    candidates, employeeID: "", startDate: first, minDate: bookingSchedule.localDate(first),
                    maxDate: projectEnd ? bookingSchedule.localDate(projectEnd) : null,
                    employeeState: "None", startState: "None", error: "", busy: false, impact: ""
                });
                (await this._dialog("ProjectLeadHandoverDialog")).open();
                await this.onLeadHandoverChange();
            } catch (error) { this._showError(error); }
        },

        async onCloseLeadHandover() { (await this._dialog("ProjectLeadHandoverDialog")).close(); },

        // Vooraf melden hoeveel geboekte dagen van de vorige lead vanaf de startdatum niet meer tellen
        async onLeadHandoverChange() {
            const { employeeID, startDate } = this._handover.getData();
            const token = this._impactToken = (this._impactToken || 0) + 1;
            this._handover.setProperty("/impact", "");
            if (!ISO_DATE.test(startDate || "")) return;
            try {
                const result = await get("leadHandoverImpact(projectID=" + encodeURIComponent(this._projectId)
                    + ",employeeID=" + (employeeID ? encodeURIComponent(employeeID) : "null") + ",startDate=" + startDate + ")");
                if (token !== this._impactToken) return;
                const rows = result.value || [];
                this._handover.setProperty("/impact", rows.length ? this._text("projectLeadHandoverImpact", [
                    rows.map(({ employeeName, days }) => this._text("projectLeadHandoverImpactPerson", [employeeName, days])).join(", "),
                    this.formatDate(startDate)]) : "");
            } catch (error) {
                if (token === this._impactToken) this._handover.setProperty("/impact", "");
            }
        },

        async onSaveLeadHandover() {
            const { employeeID, startDate } = this._handover.getData();
            this._handover.setProperty("/employeeState", employeeID ? "None" : "Error");
            this._handover.setProperty("/startState", ISO_DATE.test(startDate || "") ? "None" : "Error");
            if (!employeeID || !ISO_DATE.test(startDate || "")) return;
            await this._submit(this._handover, async () => {
                await post("handOverProjectLead", { projectID: this._projectId, employeeID, startDate });
                await this.onCloseLeadHandover();
                MessageToast.show(this._text("projectLeadHandoverSaved"));
                await this._load(this._projectId);
            });
        },

        onAddRequirement() {
            this._form.setProperty("/requirements", [
                ...this._form.getProperty("/requirements"), { roleCode: "", estimate: "", notes: "" }
            ]);
        },

        onProjectTypeChange(event) {
            this._form.setProperty("/projectType", event.getParameter("selectedItem").getKey());
            this._form.setProperty("/error", "");
            this._form.getProperty("/requirements").forEach((_, index) =>
                this._form.setProperty("/requirements/" + index + "/estimate", ""));
        },

        // Eén eigenschap stuurt het dialoog: een opgeslagen gesloten project wordt live bewerkbaar
        // zodra je een andere status kiest, en weer alleen-lezen als je terug Closed kiest.
        // De ingevulde waarden blijven staan.
        onProjectStatusChange() {
            const { savedStatus, status } = this._form.getData();
            this._form.setProperty("/editable", !(savedStatus === "CLOSED" && status === "CLOSED"));
            this._form.setProperty("/error", "");
        },

        onRemoveRequirement(event) {
            const row = event.getSource().getBindingContext("draft").getObject();
            this._form.setProperty("/requirements", this._form.getProperty("/requirements").filter((value) => value !== row));
        },

        async onCloseEditor() { (await this._dialog("ProjectEditor")).close(); },

        async onSaveProject() {
            const d = this._form.getData();
            if (!d.editable) return;
            const isTimeAndMaterial = d.projectType === TIME_AND_MATERIAL;
            // De lead zelf wijzigt niet in dit dialoog (Project lead-rij → Add person); een lead die een project
            // aanmaakt, wordt zelf de lead (backend). Lege schatting op de Project lead-rij = standaard 1 dag per week.
            const leadDefault = ({ isLead, estimate }) => isLead && (estimate === "" || estimate == null);
            if (!d.name.trim() || !validDates(d.startDate, isTimeAndMaterial && !d.endDate ? d.startDate : d.endDate)) {
                this._form.setProperty("/error", this._text(isTimeAndMaterial ? "projectRequiredStart" : "projectRequiredFields"));
                return;
            }
            // Maximaal één Project lead-requirement per project
            if (d.requirements.filter(({ roleCode }) => roleCode === PROJECT_LEAD).length > 1) {
                this._form.setProperty("/error", this._text("projectLeadDuplicate"));
                return;
            }
            if (d.requirements.some((row) => !row.roleCode || (!leadDefault(row) && (!Number.isFinite(Number(row.estimate))
                || Number(row.estimate) <= 0))) || new Set(d.requirements.map(({ roleCode }) => roleCode)).size !== d.requirements.length) {
                this._form.setProperty("/error", this._text(isTimeAndMaterial ? "projectWeeklyRequirementValidation" : "projectRequirementValidation"));
                return;
            }
            const unit = isTimeAndMaterial ? "daysPerWeek" : "estimatedHours";
            const requirements = d.requirements.map((row) =>
                ({ roleCode: row.roleCode, [unit]: leadDefault(row) ? null : Number(row.estimate), notes: row.notes }));
            await this._submit(this._form, async () => {
                const saved = await post("saveProject", {
                    projectID: d.projectID, name: d.name, description: d.description, status: d.status,
                    startDate: d.startDate, endDate: d.endDate || null, projectType: d.projectType,
                    modifiedAt: d.modifiedAt, requirements
                });
                await this.onCloseEditor();
                MessageToast.show(this._text("projectSaved"));
                if (this._projectId === saved.value) await this._load(saved.value);
                else this.getOwnerComponent().getRouter().navTo("RouteProject", { projectId: saved.value });
            });
        },

        async onOpenEmployees() {
            await this.onCloseAssignment();
            this.getOwnerComponent().getRouter().navTo("RouteEmployees");
        },

        async onAddPerson(event) {
            const requirement = event.getSource().getBindingContext("pr").getObject();
            // Project lead-rij: HR draagt over; de lead zelf boekt hieronder enkel zijn eigen uren
            if (requirement.isLead && this._model.getProperty("/isHR")) {
                await this._openLeadHandover();
                return;
            }
            const project = this._model.getProperty("/project");
            const isTimeAndMaterial = project.projectType === TIME_AND_MATERIAL;
            const projectEnd = isTimeAndMaterial ? null : project.endDate;
            if (!validDates(project.startDate, isTimeAndMaterial ? project.startDate : projectEnd)) {
                MessageBox.error(this._text("projectBookingNeedsProjectDates"));
                return;
            }
            try {
                const [staffing, closures] = await Promise.all([
                    get(`staffingCandidates(requirementID=${encodeURIComponent(requirement.ID)})`),
                    projectEnd ? get(`nonWorkingDates(startDate=${project.startDate},endDate=${projectEnd})`) : { value: [] }
                ]);
                if (project.ID !== this._projectId) return;
                this.onBeforeAssignmentClose();
                this._assignment.setData({
                    requirementID: requirement.ID, roleName: requirement.roleName,
                    employeeID: "", pickedDays: [], projectStart: project.startDate, projectEnd, closedDates: closures.value || [],
                    isTimeAndMaterial, minDate: bookingSchedule.localDate(project.startDate),
                    maxDate: projectEnd ? bookingSchedule.localDate(projectEnd) : null,
                    focusDate: bookingSchedule.initialDate(project.startDate, projectEnd), markers: [], disabledDates: [],
                    partLabels: Object.fromEntries(Object.entries(bookingSchedule.HOURS).map(([part, hours]) =>
                        [part, isTimeAndMaterial ? this.formatDayPart(part) : this._text("projectBookingPart" + part, [hours])])),
                    error: "", busy: false
                });
                const bundle = this.getOwnerComponent().getModel("i18n").getResourceBundle();
                const candidates = (staffing.value || []).map(({ ID, name, qualification: match }) => {
                    const qualification = formatter.projectQualification(match.roleName, match.seniorityName, bundle);
                    return { ID, label: this._text("projectCandidateWithLevel", [name, qualification]), qualification };
                });
                this._assignment.setSizeLimit(Math.max(100, candidates.length));
                this._assignment.setProperty("/candidates", candidates);
                this._refreshBooking();
                (await this._dialog("ProjectAssignment")).open();
            } catch (error) { this._showError(error); }
        },

        async onCloseAssignment() {
            (await this._dialog("ProjectAssignment")).close();
        },

        onBeforeAssignmentClose() {
            this.byId("bookingDateEditor")?.close();
            clearTimeout(this._checkTimer);
            this._checkToken++;
            this._calendarToken++;
            this._lastBookingInput = null;
            this._lastBookingMonth = null;
        },

        onBookingOpened() {
            const calendar = this.byId("bookingCalendar");
            calendar.destroySelectedDates();
            calendar.focusDate(this._assignment.getProperty("/focusDate"));
            this._loadBookingMonth();
        },

        onBookingEmployeeChange(event) {
            const selection = event.getSource().getSelectedItem()?.getBindingContext("booking")?.getObject();
            this._assignment.setProperty("/employeeID", selection?.ID || "");
            this._assignment.setProperty("/selectedQualification", selection?.qualification || "");
            this._loadBookingMonth();
            this._refreshBooking();
        },

        formatStaffRole(role, seniority, qualificationRole) {
            const bundle = this.getOwnerComponent().getModel("i18n").getResourceBundle();
            return formatter.projectStaffRole(role, seniority, qualificationRole, bundle);
        },

        onBookingDateSelection(event) {
            const cell = event.getSource().getFocusDomRef();
            const day = cell?.getAttribute("data-sap-day");
            if (!day) return;
            const date = `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}`;
            const part = this._assignment.getProperty("/pickedDays").find((entry) => entry.date === date)?.dayPart;
            this._assignment.setProperty("/editingDate", date);
            this._assignment.setProperty("/editingPart", part || "");
            this.byId("bookingDateEditor").openBy(cell);
        },

        onChooseBookingPart(dayPart) {
            const { pickedDays, editingDate: date } = this._assignment.getData();
            const next = pickedDays.filter((entry) => entry.date !== date);
            if (dayPart) next.push({ date, dayPart });
            next.sort((first, second) => first.date.localeCompare(second.date));
            this._assignment.setProperty("/pickedDays", next);
            this.byId("bookingDateEditor").close();
        },

        onBookingDateEditorClose() {
            if (!this.byId("projectAssignment").isOpen()) return;
            this._syncBookingCalendar();
            this._refreshBooking();
        },

        onClearBookingDates() {
            this.byId("bookingCalendar").destroySelectedDates();
            this._assignment.setProperty("/pickedDays", []);
            this._refreshBooking();
        },

        onBookingMonthChange() {
            this._syncBookingCalendar();
            this._loadBookingMonth();
        },

        _syncBookingCalendar() {
            const calendar = this.byId("bookingCalendar");
            const days = this._assignment.getProperty("/pickedDays") || [];
            const rendered = calendar.getSelectedDates().map((range) => bookingSchedule.toISO(range.getStartDate())).sort();
            const requested = days.map((day) => day.date);
            if (rendered.join() === requested.join()) return;
            calendar.destroySelectedDates();
            requested.forEach((date) => calendar.addSelectedDate(new DateRange({ startDate: bookingSchedule.localDate(date) })));
        },

        async _loadBookingMonth(force = false) {
            const model = this._assignment;
            const { projectStart, projectEnd, focusDate, closedDates, isTimeAndMaterial } = model.getData();
            if (!focusDate) return;
            const calendar = this.byId("bookingCalendar");
            const viewDate = calendar?.getStartDate() || focusDate;
            const range = bookingSchedule.monthAvailabilityRange(viewDate, projectStart, projectEnd, closedDates);
            const { startDate, endDate, gridStart, gridEnd } = range;
            const { requirementID, employeeID } = this._assignmentData();
            const month = { requirementID, employeeID, startDate, endDate, dayPart: "FULL", hoursPerDay: bookingSchedule.HOURS.FULL };
            const key = JSON.stringify([month, viewDate.getMonth()]);
            if (!force && key === this._lastBookingMonth) return;
            this._lastBookingMonth = key;
            const token = ++this._calendarToken;
            model.setProperty("/disabledDates", range.disabledDates);
            model.setProperty("/viewMonth", bookingSchedule.toISO(viewDate).slice(0, 7));
            model.setProperty("/monthConflicts", []);
            this._applyBookingMarkers();
            model.setProperty("/calendarError", "");
            model.setProperty("/checkingCalendar", isTimeAndMaterial || (!!month.employeeID && range.hasWorkdays));
            try {
                let hasWorkdays = range.hasWorkdays;
                if (isTimeAndMaterial) {
                    const closures = await get(`nonWorkingDates(startDate=${gridStart},endDate=${gridEnd})`);
                    if (token !== this._calendarToken) return;
                    const next = closedDates.filter((date) => date < gridStart || date > gridEnd).concat(closures.value || []);
                    const updated = bookingSchedule.monthAvailabilityRange(viewDate, projectStart, projectEnd, next);
                    model.setProperty("/closedDates", next);
                    model.setProperty("/disabledDates", updated.disabledDates);
                    if (model.getProperty("/pickedDays").some(({ date }) => next.includes(date) !== closedDates.includes(date))) {
                        this._refreshBooking(true);
                    }
                    hasWorkdays = updated.hasWorkdays;
                }
                if (!month.employeeID || !hasWorkdays) return;
                const availability = await this._fetchBookingAvailability(month);
                if (token !== this._calendarToken) return;
                model.setProperty("/monthConflicts", availability.conflicts || []);
                this._applyBookingMarkers();
            } catch (error) {
                if (token === this._calendarToken) model.setProperty("/calendarError", error.message);
            } finally {
                if (token === this._calendarToken) model.setProperty("/checkingCalendar", false);
            }
        },

        _applyBookingMarkers() {
            const { monthConflicts, pickedDays, preview, viewMonth, partLabels } = this._assignment.getData();
            const parts = new Map(pickedDays.filter((day) => day.date.startsWith(viewMonth))
                .map((day) => [day.date, day.dayPart]));
            const selected = new Set(preview ? parts.keys() : []);
            const conflicts = (monthConflicts || []).filter((day) => !selected.has(day.date))
                .concat((preview?.days || []).filter((day) => day.date.startsWith(viewMonth)));
            const markers = new Map(conflicts.map((day) => {
                const { absences, projects } = this._bookingConflict(day);
                const unavailable = [day.am, day.pm].includes("UNAVAILABLE");
                const type = day.duplicate ? "Type10" : unavailable ? "Type04" : projects ? "Type07" : "Type01";
                return [day.date, { date: bookingSchedule.localDate(day.date), type, part: "",
                    tooltip: [projects, absences].filter(Boolean).join(" · ") }];
            }));
            for (const [date, part] of parts) {
                const marker = markers.get(date);
                markers.set(date, {
                    date: bookingSchedule.localDate(date), type: marker?.type || "None", part,
                    tooltip: [partLabels[part], marker?.tooltip].filter(Boolean).join(" · ")
                });
            }
            this._assignment.setProperty("/markers", [...markers.values()]);
            const calendar = this.byId("bookingCalendar");
            if (calendar) this._syncBookingCalendar();
        },

        _assignmentData() {
            const { requirementID, employeeID, pickedDays } = this._assignment.getData();
            return { requirementID, employeeID, days: pickedDays.map(({ date, dayPart }) => ({ date, dayPart })) };
        },

        onRetryBookingCheck() {
            this._loadBookingMonth(true);
            this._refreshBooking(true);
        },

        _refreshBooking(force = false) {
            const model = this._assignment;
            const data = this._assignmentData();
            const { projectStart, projectEnd, closedDates } = model.getData();
            const input = JSON.stringify(data);
            if (!force && this._lastBookingInput === input) return;
            this._lastBookingInput = input;
            clearTimeout(this._checkTimer);
            const token = ++this._checkToken;
            const schedule = bookingSchedule.workload(data.days, closedDates);
            let scheduleError = schedule?.error;
            if (!scheduleError && data.days.some(({ date }) => date < projectStart || (projectEnd && date > projectEnd))) {
                scheduleError = projectEnd ? "projectBookingProjectDates" : "projectBookingAfterStart";
            }
            const canCheck = !!data.employeeID && !!schedule && !scheduleError;
            model.setProperty("/workload", scheduleError ? null : schedule);
            model.setProperty("/scheduleError", scheduleError ? this._text(scheduleError,
                [this.formatDate(projectStart), this.formatDate(projectEnd)]) : "");
            model.setProperty("/preview", null);
            this._applyBookingMarkers();
            model.setProperty("/acceptConflicts", false);
            model.setProperty("/error", "");
            model.setProperty("/canCheck", canCheck);
            model.setProperty("/checking", canCheck);
            if (canCheck) this._checkTimer = setTimeout(() => this._checkBooking(data, token), 220);
        },

        async _checkBooking(data, token) {
            const { days, ...person } = data;
            try {
                const byPart = await Promise.all(Object.entries(bookingSchedule.HOURS).map(async ([dayPart, hoursPerDay]) => {
                    const dates = days.filter((day) => day.dayPart === dayPart).map((day) => day.date);
                    if (!dates.length) return [];
                    const selected = new Set(dates);
                    const preview = await this._fetchBookingAvailability({
                        ...person, dayPart, hoursPerDay, startDate: dates[0], endDate: dates.at(-1)
                    });
                    return (preview.conflicts || []).filter((day) => selected.has(day.date));
                }));
                if (token !== this._checkToken) return;
                const conflicts = byPart.flat().sort((a, b) => a.date.localeCompare(b.date));
                this._assignment.setProperty("/preview", {
                    data, days: conflicts, duplicate: conflicts.some((day) => day.duplicate),
                    conflicts: conflicts.map((day) => this._bookingConflict(day)), hasConflicts: conflicts.length > 0
                });
                this._applyBookingMarkers();
            } catch (error) {
                if (token === this._checkToken) this._assignment.setProperty("/error", error.message);
            } finally {
                if (token === this._checkToken) this._assignment.setProperty("/checking", false);
            }
        },

        _fetchBookingAvailability(params) {
            const args = Object.entries(params).map(([key, value]) =>
                key + "=" + (key === "dayPart" ? "'" + value + "'" : encodeURIComponent(value))).join(",");
            return get("checkCandidate(" + args + ")");
        },

        _bookingConflict(day) {
            return {
                date: day.date,
                absences: ["am", "pm"].filter((part) => day[part] && day[part] !== "AVAILABLE")
                    .map((part) => part.toUpperCase() + " " + this._text("avail" + day[part])).join(" · "),
                projects: day.projects.length ? this._text("projectOtherBookings", [day.projects.map((booking) =>
                    this._text("projectBookingSlot", [booking.name || this._text("projectOtherProject"), this.formatDayPart(booking.dayPart)]))
                    .join(", ")]) : ""
            };
        },

        async onSaveAssignment() {
            const { preview, acceptConflicts } = this._assignment.getData();
            if (!preview || preview.duplicate || (preview.hasConflicts && !acceptConflicts)) return;
            const data = this._assignmentData();
            if (JSON.stringify(preview.data) !== JSON.stringify(data)) {
                this._refreshBooking(true);
                return;
            }
            await this._submit(this._assignment, async () => {
                const saved = await post("assignCalendarDays", { ...data, acceptConflicts: !!acceptConflicts });
                await this.onCloseAssignment();
                const isTimeAndMaterial = this._assignment.getProperty("/isTimeAndMaterial");
                MessageToast.show(this._text(isTimeAndMaterial ? "projectBookingSavedDays" : "projectBookingSaved",
                    [this.formatHours(isTimeAndMaterial ? saved.plannedDays : saved.plannedHours)]));
                await this._load(this._projectId);
            });
        },

        onEndAssignment(event) {
            const row = event.getSource().getBindingContext("pr").getObject();
            MessageBox.confirm(this._text("projectEndConfirm", [row.employeeName]), {
                onClose: async (action) => {
                    if (action !== MessageBox.Action.OK) return;
                    try {
                        await post("endProjectAssignment", { assignmentID: row.ID });
                        MessageToast.show(this._text("projectAssignmentEnded"));
                        await this._load(this._projectId);
                    } catch (error) { this._showError(error); }
                }
            });
        },

        async _submit(model, save) {
            if (model.getProperty("/busy")) return;
            model.setProperty("/busy", true);
            model.setProperty("/error", "");
            try { await save(); }
            catch (error) { model.setProperty("/error", error.message || this._text("projectSaveFailed")); }
            finally { model.setProperty("/busy", false); }
        },

        _showError(error) {
            if (!api.isAuthenticationRequired(error)) MessageBox.error(error.message || this._text("projectsLoadFailed"));
        },

        _text(key, args) { return this.getOwnerComponent().getModel("i18n").getResourceBundle().getText(key, args); },

        formatHours(value) { return value == null ? "" : new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(value); },

        formatDate(value) { return value ? this._dateFormat.format(new Date(value + "T00:00:00Z"), true) : ""; },

        formatPeriod(start, end) {
            if (!start || !end) return "";
            return start === end ? this.formatDate(start) : this.formatDate(start) + " – " + this.formatDate(end);
        },

        formatProjectPeriod(start, end, type) {
            if (type !== TIME_AND_MATERIAL) return this.formatPeriod(start, end);
            if (!start) return "";
            return this._text(end ? "projectPeriodWithTarget" : "projectPeriodOpen",
                [this.formatDate(start), this.formatDate(end)]);
        },

        formatProjectType(type) { return this._text(type === TIME_AND_MATERIAL ? "projectTypeTimeAndMaterial" : "projectTypeFixedPrice"); },

        formatStatus(status) { return status ? this._text("projectStatus" + status) : ""; },

        formatStatusState(status) { return { PLANNED: "Information", ACTIVE: "Success", CLOSED: "None" }[status] || "None"; },

        formatDayPart(part) { return part ? this._text("projectPart" + part) : ""; },
        // Staffing: alle dagdelen van één toewijzing, bv. "Afternoon (PM), Full day"
        formatDayParts(parts) { return (parts || []).map((part) => this.formatDayPart(part)).join(", "); },

        formatBookingEquation(workload) {
            if (!workload) return "";
            if (workload.fullDays && workload.halfDays) {
                return this._text("projectBookingMixedEquation", [
                    this.formatHours(workload.fullDays), bookingSchedule.HOURS.FULL,
                    this.formatHours(workload.halfDays), bookingSchedule.HOURS.AM
                ]);
            }
            return this._text(workload.workdays === 1 ? "projectBookingEquationOne" : "projectBookingEquation",
                [this.formatHours(workload.workdays), workload.fullDays ? bookingSchedule.HOURS.FULL : bookingSchedule.HOURS.AM]);
        },

        formatSelectedBookingDates(dates) {
            if (!dates?.length) return "";
            return this._text(dates.length === 1 ? "projectBookingViewDate" : "projectBookingViewDates", [dates.length]);
        },

        onViewBookingDates(event) {
            const { selectedDates } = event.getSource().getBindingContext("pr").getObject();
            MessageBox.information(selectedDates.map((date) => this.formatDate(date)).join("\n"), {
                title: this._text("projectBookingSelectedDates")
            });
        },

        formatEnded(date) { return date ? this._text("projectEndedOn", [this.formatDate(date)]) : ""; },

        // Geboekte dagen vanaf de einddatum: blijven staan maar tellen niet mee
        formatSkipped(days, start, end, afterHandover) {
            if (!days) return "";
            return this._text(afterHandover ? "projectNotCountedAfterHandover" : "projectNotCountedAfterEnd",
                [this.formatPeriod(start, end), days]);
        }
    });
});
