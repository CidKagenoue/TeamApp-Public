sap.ui.define([
    "sap/ui/core/mvc/Controller",
    "sap/ui/core/format/DateFormat",
    "sap/ui/model/json/JSONModel",
    "sap/m/Column",
    "sap/m/Text",
    "sap/m/Title",
    "sap/m/ColumnListItem",
    "sap/m/ObjectIdentifier",
    "sap/m/VBox",
    "sap/m/HBox",
    "sap/m/ObjectStatus",
    "sap/m/Avatar",
    "sap/m/Button",
    "sap/m/ResponsivePopover",
    "sap/ui/Device",
    "sap/ui/core/routing/History",
    "teamapp/teamapp/model/api",
    "teamapp/teamapp/controller/registerAbsenceDialog"
], (Controller, DateFormat, JSONModel, Column, Text, Title, ColumnListItem,
    ObjectIdentifier, VBox, HBox, ObjectStatus, Avatar, Button, ResponsivePopover, Device, History, api, registerAbsence) => {
    "use strict";

    // Eén plek voor alles wat bij een status hoort: kleur, icoon en vertaalsleutel
    const STATUS = {
        AVAILABLE: { state: "Success", icon: "sap-icon://sys-enter-2", i18n: "availAVAILABLE" },
        UNAVAILABLE: { state: "Error", icon: "sap-icon://decline", i18n: "availUNAVAILABLE" },
        PENDING: { state: "Warning", icon: "sap-icon://pending", i18n: "availPENDING" }
    };
    const FILTER_ALL = "ALL";
    const DAY_KEYS = ["dayMon", "dayTue", "dayWed", "dayThu", "dayFri", "daySat", "daySun"];
    const DAY_CODES = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"];
    const DAY_MS = 86400000;
    const MAX_CHIPS = 3;
    const TEAM_COLORS = 5;
    const longDateFormat = DateFormat.getDateInstance({ style: "medium", UTC: true });
    const dayFormat = DateFormat.getDateInstance({ pattern: "EEE d", UTC: true });
    const weekdayFormat = DateFormat.getDateInstance({ pattern: "EEE", UTC: true });
    const dateNumberFormat = DateFormat.getDateInstance({ pattern: "d", UTC: true });
    // Gsm (< 600 px): compacte week met gekleurde vakjes i.p.v. kaartjes
    const RANGE_SET = Device.media.RANGESETS.SAP_STANDARD;
    const rangeFormat = DateFormat.getDateInstance({ pattern: "d MMM", UTC: true });
    const periodFormat = DateFormat.getDateInstance({ pattern: "d MMM yyyy", UTC: true }); // zelfde als Employees
    const monthFormat = DateFormat.getDateInstance({ pattern: "MMMM yyyy", UTC: true });

    const iso = (d) => d.toISOString().slice(0, 10);
    const addDays = (d, n) => {
        const r = new Date(d);
        r.setUTCDate(r.getUTCDate() + n);
        return r;
    };
    const mondayOf = (date) => addDays(date, -((date.getUTCDay() + 6) % 7));
    const isoWeek = (monday) => {
        const thursday = addDays(monday, 3);
        const firstThursday = new Date(Date.UTC(thursday.getUTCFullYear(), 0, 4));
        return 1 + Math.round(((thursday - firstThursday) / DAY_MS - 3
            + ((firstThursday.getUTCDay() + 6) % 7)) / 7);
    };
    const todayIso = () => {
        const t = new Date();
        return iso(new Date(Date.UTC(t.getFullYear(), t.getMonth(), t.getDate())));
    };

    return Controller.extend("teamapp.teamapp.controller.TeamCalendar", {

        onInit() {
            this._loadToken = 0;
            this._monday = mondayOf(new Date(todayIso()));
            this._month = new Date(Date.UTC(this._monday.getUTCFullYear(), this._monday.getUTCMonth(), 1));
            this._data = null;
            this._columnCount = -1;
            this._tableMode = "";
            this._compact = Device.media.getCurrentRange(RANGE_SET).name === "Phone";
            Device.media.attachHandler(this._onMediaChange, this, RANGE_SET);
            this.getView().setModel(new JSONModel({
                teams: [], teamId: "", status: FILTER_ALL, noMatch: false, canRegister: false,
                teamName: "", weekLabel: "", noData: "", personalMode: false, statusOptions: this._statusOptions(),
                loading: false, error: false, errorText: "",
                compact: this._compact
            }), "cal");
            this.getOwnerComponent().getRouter()
                .getRoute("RouteTeamCalendar")
                .attachPatternMatched(this._onMatched, this);
            this.getOwnerComponent().getRouter()
                .getRoute("RouteEmployeeCalendar")
                .attachPatternMatched(this._onEmployeeMatched, this);
        },

        onExit() {
            ++this._loadToken;
            Device.media.detachHandler(this._onMediaChange, this, RANGE_SET);
            this._dayPopover?.destroy();
        },

        _onMediaChange(range) {
            const compact = range.name === "Phone";
            if (compact === this._compact) return;
            this._compact = compact;
            this.getView().getModel("cal").setProperty("/compact", compact);
            this._dayPopover?.close();
            this._renderTable();
        },

        _statusOptions() {
            return [{ key: FILTER_ALL, text: this._text("calStatusAll") }]
                .concat(Object.keys(STATUS).map((key) => ({ key, text: this._text(STATUS[key].i18n) })));
        },

        _onMatched(event) {
            const token = ++this._loadToken;
            if (event) this._requestedProject = event.getParameter("arguments")["?query"]?.project;
            const projectId = this._requestedProject;
            this._employeeId = "";
            this.getView().getModel("cal").setProperty("/employeeName", "");
            this.getOwnerComponent().getSessionPromise()
                .then((user) => {
                    if (!user || token !== this._loadToken) return;
                    // Iedereen (ook een gewone employee) krijgt dezelfde teamkalender als een lead
                    this.getView().getModel("cal").setProperty("/personalMode", false);
                    // Enkel een lead registreert een afwezigheid voor een teamlid (backend controleert het team)
                    this.getView().getModel("cal").setProperty("/canRegister", (user.roles || []).includes("LeadEmployee"));
                    return this._loadTeams(projectId);
                })
                .catch((error) => { if (token === this._loadToken) this._fail(error, "calLoadFailed"); });
        },

        // Agenda van één medewerker (#450): maandweergave van de personalMode
        _onEmployeeMatched(event) {
            const token = ++this._loadToken;
            this._employeeId = event.getParameter("arguments").employeeId;
            this.getView().getModel("cal").setProperty("/employeeName", "");
            const today = new Date();
            this._month = new Date(Date.UTC(today.getFullYear(), today.getMonth(), 1));
            this.getOwnerComponent().getSessionPromise()
                .then((user) => {
                    if (!user || token !== this._loadToken) return;
                    this.getView().getModel("cal").setProperty("/personalMode", true);
                    return this._loadPersonalCalendar();
                })
                .catch((error) => { if (token === this._loadToken) this._fail(error, "calLoadFailed"); });
        },

        // Terug naar waar je vandaan kwam (Employees of Team detail)
        onNavBack() {
            if (History.getInstance().getPreviousHash() !== undefined) {
                window.history.go(-1);
                return;
            }
            this.getOwnerComponent().getRouter().navTo("RouteEmployees", {}, true);
        },

        async _loadPersonalCalendar() {
            const token = ++this._loadToken;
            const model = this.getView().getModel("cal");
            this._startLoading();
            try {
                if (this._employeeId) {
                    // Andere medewerker: type komt enkel mee voor HR (backend beslist)
                    const data = await api.request(
                        "/odata/v4/calendar/employeeCalendar(employeeID=" + encodeURIComponent(this._employeeId) + ")"
                    );
                    if (token !== this._loadToken) return;
                    this._data = {
                        personalMode: true,
                        absences: (data.absences || []).map((a) => ({
                            ...a,
                            type: a.typeName ? { name: a.typeName } : null,
                            type_code: null
                        })),
                        assignments: data.assignments || []
                    };
                    model.setProperty("/employeeName", data.name || "");
                } else {
                    const [absenceData, assignmentData] = await Promise.all([
                        api.request(
                            "/odata/v4/absence/Absences?$select=ID,type_code,status_code,startDate,endDate,startDayPart_code,endDayPart_code"
                            + "&$expand=type($select=name)&$orderby=startDate desc"
                        ),
                        api.request("/odata/v4/calendar/myAssignments()")
                    ]);
                    if (token !== this._loadToken) return;
                    this._data = {
                        personalMode: true,
                        absences: absenceData.value || [],
                        assignments: assignmentData.value || []
                    };
                }
                model.setProperty("/teamName", "");
                model.setProperty("/noData", this._text("noAbsences"));
            } catch (error) {
                if (token !== this._loadToken) return;
                this._data = { personalMode: true, absences: [], assignments: [] };
                this._fail(error, "calLoadFailed");
            }
            this._setPersonalLabel();
            this._renderTable();
            model.setProperty("/loading", false);
        },

        async _loadTeams(projectId) {
            const token = ++this._loadToken;
            const model = this.getView().getModel("cal");
            this._startLoading();
            try {
                const data = await api.request("/odata/v4/calendar/myTeams()");
                if (token !== this._loadToken) return;
                const teams = data.value || [];
                model.setProperty("/teams", teams);
                if (!teams.length) {
                    model.setProperty("/teamId", "");
                    model.setProperty("/noData", this._text("calNoTeams"));
                    model.setProperty("/teamName", "");
                    this._data = null;
                    this._renderTable();
                    this._setWeekLabel();
                    return;
                }
                if (projectId && teams.some((t) => t.ID === projectId)) {
                    model.setProperty("/teamId", projectId);
                } else if (!teams.some((t) => t.ID === model.getProperty("/teamId"))) {
                    model.setProperty("/teamId", teams[0].ID);
                }
                await this._loadCalendar();
            } catch (error) {
                if (token === this._loadToken) this._fail(error, "calLoadTeamsFailed");
            } finally {
                if (token === this._loadToken) model.setProperty("/loading", false);
            }
        },

        async _loadCalendar() {
            const model = this.getView().getModel("cal");
            const teamId = model.getProperty("/teamId");
            this._setWeekLabel();
            if (!teamId) return;
            const token = ++this._loadToken;
            this._startLoading();
            try {
                const data = await api.request(
                    `/odata/v4/calendar/teamCalendar(teamID=${teamId},weekStart=${iso(this._monday)})`);
                if (token !== this._loadToken) return;
                this._data = data;
                model.setProperty("/teamName", this._data.teamName || "");
                model.setProperty("/noData", this._text("calNoMembers"));
            } catch (error) {
                if (token !== this._loadToken) return;
                this._data = null;
                model.setProperty("/teamName", "");
                this._fail(error, "calLoadFailed");
            }
            this._renderTable();
            model.setProperty("/loading", false);
        },

        _renderTable() {
            if (this._data?.personalMode) {
                this._renderPersonalCalendar();
                return;
            }
            this._renderTeamTable();
        },

        // Kolommen en rijen volgen de data uit de backend, niets staat vast in de view
        _renderTeamTable() {
            const table = this.byId("calTable");
            const data = this._data;
            const dates = data && data.rows.length ? data.rows[0].days.map((d) => d.date) : [];
            const totals = data?.totals || [];

            table.destroyItems();
            table.removeAllColumns().forEach((column) => column.destroy());
            this.getView().getModel("cal").setProperty("/noMatch", false);
            this._tableMode = "team";
            this._columnCount = dates.length;

            const compact = this._compact;
            table.toggleStyleClass("calCompact", compact);

            table.addColumn(new Column({
                width: compact ? "5.5rem" : "11rem",
                styleClass: "calMemberCol",
                header: new Title({ text: this._text("calMember"), titleStyle: "H5" })
            }));
            dates.forEach((date) => {
                const d = new Date(date + "T00:00:00Z");
                table.addColumn(new Column({
                    hAlign: "Center",
                    header: compact
                        ? new VBox({
                            alignItems: "Center",
                            items: [
                                new Text({ text: weekdayFormat.format(d), wrapping: false }).addStyleClass("calCompactWeekday"),
                                new Title({ text: dateNumberFormat.format(d), titleStyle: "H5" })
                            ]
                        })
                        : new Title({ text: dayFormat.format(d), titleStyle: "H5" })
                }));
            });

            if (!data || !data.rows.length) return;


            // Weektotaal in dagen (halve dag = 0,5): beschikbaar / gepland
            const weekAvailable = totals.reduce((sum, t) => sum + Number(t.available), 0);
            const weekPending = totals.reduce((sum, t) => sum + Number(t.pending), 0);
            const weekPlanned = totals.reduce((sum, t) => sum + Number(t.planned), 0);

            // Capaciteit als eerste rij onder de dagkop: "5 days available" groot,
            // daaronder "+ 0.5 pending, of 5.5 days planned"
            table.addItem(new ColumnListItem({
                cells: [new VBox({
                    items: [
                        new Text({ text: this._text("calCapacity") }).addStyleClass("calCapTitle"),
                        new Title({
                            text: this._text("calCapAvailable", [this._days(weekAvailable)]),
                            titleStyle: compact ? "H5" : "H3",
                            wrapping: true
                        }),
                        new Text({ text: this._text("calCapDetail", [this._amount(weekPending), this._days(weekPlanned)]) })
                            .addStyleClass("calCapLabel")
                    ]
                })].concat(totals.map((t) => compact ? this._compactCapacityCell(t) : this._capacityCell(t)))
            }).addStyleClass("calendarCapacityRow"));

            // Statusfilter per halve dag; de capaciteitsrij hierboven toont altijd het hele team.
            // Een lid zonder enige overeenkomende halve dag in deze week valt weg.
            const members = data.rows.filter((row) => row.days.some((day) =>
                ["am", "pm"].some((half) => this._matchesFilter(this._halfStatus(day, half)))));
            this.getView().getModel("cal").setProperty("/noMatch", !members.length);

            members.forEach((row) => table.addItem(new ColumnListItem({
                cells: [compact ? this._compactMemberCell(row.name) : this._memberCell(row.name)]
                    .concat(row.days.map((day) => compact
                        ? this._compactCell(row.name, day)
                        : this._cell(this._dayLines(day), true)))
            })));
        },

        // Echte status van een halve dag: AVAILABLE / PENDING / UNAVAILABLE, of NONE (niet gepland)
        _halfStatus(day, half) {
            return day.planned && STATUS[day[half]] ? day[half] : "NONE";
        },

        // "All" toont alles; anders enkel de gekozen status
        _matchesFilter(status) {
            const filter = this.getView().getModel("cal").getProperty("/status");
            return filter === FILTER_ALL || filter === status;
        },

        // Drie regels per dag: bolletje, aantal en label (volgorde zoals het voorbeeld)
        _capacityCell(total) {
            const rows = [
                ["AVAILABLE", total.available],
                ["PENDING", total.pending],
                ["UNAVAILABLE", total.unavailable]
            ];
            return new VBox({
                items: rows.map(([status, days]) => new HBox({
                    alignItems: "Center",
                    items: [
                        new Text({ text: "\u00A0" }).addStyleClass(`calDot calDot${status}`),
                        new Text({ text: this._amount(days) }).addStyleClass("calCapValue"),
                        new Text({ text: this._text(STATUS[status].i18n).toLowerCase() })
                            .addStyleClass("calCapLabel")
                    ]
                }).addStyleClass("calCapRow"))
            });
        },

        _memberCell(name, unconfirmedAfter) {
            const initials = (name || "").split(/\s+/).filter(Boolean)
                .map((part) => part[0]).slice(0, 2).join("").toUpperCase();
            const person = new HBox({
                alignItems: "Center",
                items: [
                    new Avatar({ initials, displaySize: "XS", displayShape: "Circle" })
                        .addStyleClass("sapUiTinyMarginEnd"),
                    new ObjectIdentifier({ title: name })
                ]
            });
            if (!unconfirmedAfter) return person;

            // Open lead-registratie: icoon + tekst (nooit enkel kleur), datum in de tooltip
            const tooltip = this._text("calUnconfirmedAfter",
                [longDateFormat.format(new Date(unconfirmedAfter + "T00:00:00Z"))]);
            return new VBox({
                items: [
                    person,
                    new ObjectStatus({
                        text: this._text("calNotConfirmed"),
                        icon: "sap-icon://warning",
                        state: "Warning",
                        tooltip
                    })
                ]
            });
        },

        // Elke dag is een kaartje: gekleurd bolletje + status, of een grijs kaartje als je niet gepland bent;
        // AM/PM staan als twee kaartjes onder elkaar.
        // applyFilter: een kaartje dat niet bij de statusfilter past, wordt gedimd en zonder tekst getoond
        // (zelfde hoogte, zodat het rooster uitgelijnd blijft). De popover toont altijd alles.
        _cell(lines, applyFilter = false) {
            return new VBox({
                items: lines.map((l) => {
                    if (applyFilter && !this._matchesFilter(l.status)) {
                        return new VBox({ items: [new Text({ text: " " })], alignItems: "Center" })
                            .addStyleClass("calCell calCellDimmed");
                    }
                    const planned = l.status !== "NONE";
                    const label = planned
                        ? new HBox({
                            alignItems: "Center",
                            justifyContent: "Center",
                            items: [
                                new Text({ text: "\u00A0" }).addStyleClass(`calDot calDot${l.status}`),
                                new ObjectStatus({ text: l.text, state: l.state })
                            ]
                        })
                        : new Text({ text: l.text });
                    return new VBox({ items: [label], alignItems: "Center" })
                        .addStyleClass(`calCell calCell${l.status}`);
                })
            });
        },

        // ---------- Compacte week (gsm) ----------

        // Capaciteit per dag: beschikbaar groot, pending/unavailable enkel als ze er zijn
        _compactCapacityCell(total) {
            const items = [new HBox({
                alignItems: "Center",
                justifyContent: "Center",
                items: [
                    new Text({ text: "\u00A0" }).addStyleClass("calDot calDotAVAILABLE"),
                    new Text({ text: this._amount(total.available) }).addStyleClass("calCapValue")
                ]
            })];
            ["PENDING", "UNAVAILABLE"].forEach((status) => {
                const value = Number(total[status.toLowerCase()]);
                if (!value) return;
                items.push(new HBox({
                    alignItems: "Center",
                    justifyContent: "Center",
                    items: [
                        new Text({ text: "\u00A0" }).addStyleClass(`calDot calDot${status}`),
                        new Text({ text: this._amount(value) }).addStyleClass("calCapLabel")
                    ]
                }));
            });
            return new VBox({ alignItems: "Center", items }).addStyleClass("calCompactCap");
        },

        // Avatar + voornaam; de volledige naam staat in de tooltip en de popover
        _compactMemberCell(name) {
            const parts = (name || "").split(/\s+/).filter(Boolean);
            const initials = parts.map((part) => part[0]).slice(0, 2).join("").toUpperCase();
            return new VBox({
                alignItems: "Start",
                items: [
                    new Avatar({ initials, displaySize: "XS", displayShape: "Circle", tooltip: name }),
                    new Text({ text: parts[0] || "", tooltip: name, maxLines: 1 }).addStyleClass("calCompactName")
                ]
            });
        },

        // Eén gekleurd vakje per dag; bij AM/PM is de bovenste helft AM en de onderste PM.
        // Tikken opent de details (zelfde kaartjes als op desktop).
        _compactCell(name, day) {
            const lines = this._dayLines(day);
            const am = lines[0].status;
            const pm = (lines[1] || lines[0]).status;
            // Statusfilter: een halve dag die niet past wordt grijs en zonder tekst
            const dimAm = !this._matchesFilter(am);
            const dimPm = !this._matchesFilter(pm);
            const short = (status) => ({ AVAILABLE: "✓", UNAVAILABLE: "×", PENDING: "…", NONE: "–" })[status];
            let text = "–";
            if (lines.length > 1) {
                // Halve dagen: bovenste regel = AM, onderste = PM (zelfde als de kleuren)
                text = (dimAm ? " " : `${this._text("calAM")} ${short(am)}`) + "\n"
                    + (dimPm ? " " : `${this._text("calPM")} ${short(pm)}`);
            } else if (dimAm) {
                text = " ";
            } else if (am !== "NONE") {
                text = short(am);
            }
            const label = `${name} · ${dayFormat.format(new Date(day.date + "T00:00:00Z"))}: `
                + lines.map((l) => l.text).join(", ");
            return new Button({
                text,
                tooltip: label,
                width: "100%",
                press: (event) => this._openDayDetails(event.getSource(), name, day)
            }).addStyleClass(`calTile calTileAm${dimAm ? "NONE" : am} calTilePm${dimPm ? "NONE" : pm}`
                + (lines.length > 1 ? " calTileSplit" : "") + (dimAm && dimPm ? " calTileDimmed" : ""));
        },

        _openDayDetails(source, name, day) {
            if (!this._dayPopover) {
                this._dayPopover = new ResponsivePopover({
                    placement: "Auto",
                    contentWidth: "15rem"
                }).addStyleClass("sapUiContentPadding");
                this.getView().addDependent(this._dayPopover);
            }
            const popover = this._dayPopover;
            popover.setTitle(`${name} · ${dayFormat.format(new Date(day.date + "T00:00:00Z"))}`);
            popover.destroyContent();
            popover.addContent(this._cell(this._dayLines(day)));
            popover.openBy(source);
        },

        // Persoonlijke maandkalender: 7 weekdagkoppen + 42 dagvakjes in een CSS-grid
        _renderPersonalCalendar() {
            const grid = this.byId("personalGrid");
            grid.destroyItems();

            DAY_KEYS.forEach((key) => grid.addItem(
                new Text({ text: this._text(key) }).addStyleClass("monthGridHead")
            ));
            this._renderLegend(); // eerst: vult _projectColors voor de dagvakjes
            this._personalDays().forEach((day) => grid.addItem(this._personalCell(day)));
        },

        // Legenda: welke kleur hoort bij welk team, met periode en weekdagen (#437)
        _renderLegend() {
            const legend = this.byId("personalLegend");
            legend.destroyItems();
            const teams = new Map();
            (this._data?.assignments || []).forEach((a) => {
                const t = teams.get(a.teamName) || { start: a.startDate, end: a.endDate, days: new Set() };
                if (a.startDate < t.start) t.start = a.startDate;
                if (a.endDate > t.end) t.end = a.endDate;
                (a.weekdays || []).forEach((d) => t.days.add(d));
                teams.set(a.teamName, t);
            });
            // Op startdatum, zelfde volgorde als in Employees; volgorde = kleur
            const sorted = [...teams].sort((x, y) => x[1].start.localeCompare(y[1].start));
            this._projectColors = new Map(sorted.map(([name], index) => [name, index]));
            sorted.forEach(([name, t]) => {
                const period = periodFormat.format(new Date(t.start)) + " \u2013 " + periodFormat.format(new Date(t.end));
                const days = DAY_CODES.filter((d) => t.days.has(d))
                    .map((d) => this._text("day" + d[0] + d.slice(1).toLowerCase())).join(", ");
                // Zelfde label als in de kalender: naam + kleur, details in kleinere tekst
                const details = [period, days].filter(Boolean).join(" \u00B7 ");
                legend.addItem(new HBox({
                    alignItems: "Center",
                    items: [
                        new Text({ text: name, tooltip: name + " \u00B7 " + details })
                            .addStyleClass(`calChip calChipTeam${this._teamColor(name)} calLegendChip`),
                        new Text({ text: details }).addStyleClass("calLegendName")
                    ]
                }).addStyleClass("calLegendItem"));
            });
        },

        _personalDays() {
            const monthStart = new Date(this._month);
            const calendarStart = mondayOf(monthStart);
            const absences = this._data?.absences || [];
            const assignments = this._data?.assignments || [];
            return Array.from({ length: 42 }, (_, index) => {
                const date = addDays(calendarStart, index);
                const dateValue = iso(date);
                return {
                    date,
                    dateValue,
                    inMonth: date.getUTCMonth() === monthStart.getUTCMonth(),
                    absences: absences.filter((absence) =>
                        dateValue >= absence.startDate && dateValue <= absence.endDate),
                    assignments: assignments.filter((assignment) =>
                        dateValue >= assignment.startDate
                        && dateValue <= assignment.endDate
                        && assignment.weekdays.includes(DAY_CODES[index % 7]))
                };
            });
        },

        // Kleur volgt de volgorde in de legende: elk project een eigen kleur (tot TEAM_COLORS)
        _teamColor(name) {
            const index = this._projectColors?.get(name);
            return index === undefined ? 0 : index % TEAM_COLORS;
        },

        _personalCell(day) {
            const isToday = day.dateValue === todayIso();

            // Zonder type (lead) is goedgekeurd = Unavailable, dus rood i.p.v. groen; lead-registratie ook
            const chips = day.absences.map((a) => ({
                text: this._absenceLabel(a, day.dateValue),
                cls: "calChip calChipAbs calChipAbs"
                    + (a.status_code === "INCOMPLETE" || (!a.type && !a.type_code && a.status_code === "APPROVED")
                        ? "UNAVAILABLE" : a.status_code)
            }));

            const dateText = new Text({
                text: String(day.date.getUTCDate()),
                textAlign: isToday ? "Center" : "Begin"
            }).addStyleClass("monthGridDate");
            if (isToday) dateText.addStyleClass("monthGridToday");

            const items = [dateText];
            chips.slice(0, MAX_CHIPS).forEach((c) => items.push(
                new Text({ text: c.text, maxLines: 1, tooltip: c.text }).addStyleClass(c.cls)
            ));
            if (chips.length > MAX_CHIPS) {
                items.push(new Text({
                    text: `+${chips.length - MAX_CHIPS}`,
                    tooltip: chips.slice(MAX_CHIPS).map((c) => c.text).join(", ")
                }).addStyleClass("calChipMore"));
            }

            // Projecten als labels met naam + kleur (niet alleen kleur)
            day.assignments.forEach((a) => {
                const part = ["AM", "PM"].includes(a.dayPart) ? this._text("cal" + a.dayPart) + " · " : "";
                const label = part + a.teamName;
                items.push(new Text({ text: label, maxLines: 1, tooltip: label })
                    .addStyleClass(`calChip calChipTeam${this._teamColor(a.teamName)}`));
            });

            const cell = new VBox({ items }).addStyleClass("monthGridCell");
            if (!day.inMonth) cell.addStyleClass("monthGridOutside");
            if (isToday) cell.addStyleClass("monthGridCellToday");
            return cell;
        },

        // Halve dag vooraan, zodat die bij afkappen zichtbaar blijft: "PM · Pending"
        _absenceLabel(a, date) {
            const label = a.type?.name || a.type_code
                || this._text(a.status_code === "PENDING" ? "availPENDING" : "availUNAVAILABLE");
            if (date === a.startDate && a.startDayPart_code === "PM") return this._text("calPM") + " · " + label;
            if (date === a.endDate && a.endDayPart_code === "AM") return this._text("calAM") + " · " + label;
            return label;
        },

        _line(prefix, status) {
            const s = STATUS[status];
            if (!s) return { text: prefix + " · " + this._text("occNotPlanned"), state: "None", icon: "", status: "NONE" };
            return {
                text: (prefix ? prefix + " · " : "") + this._text(s.i18n),
                state: s.state,
                icon: s.icon,
                status
            };
        },

        // Capaciteit in dagen (halve dag = 0,5), bv. 2.5
        _amount(days) {
            return String(Number(days));
        },

        // Zelfde getal met eenheid, bv. "12.5 days" of "1 day"
        _days(days) {
            const number = Number(days);
            return this._text(number === 1 ? "daysOne" : "daysOther", [number]);
        },

        _dayLines(day) {
            if (!day.planned) {
                return [{ text: this._text("calNotOnTeam"), state: "None", icon: "", status: "NONE" }];
            }
            if (day.am === day.pm) return [this._line("", day.am)];
            return [
                this._line(this._text("calAM"), day.am),
                this._line(this._text("calPM"), day.pm)
            ];
        },


        _setWeekLabel() {
            const friday = addDays(this._monday, 4);
            const range = `${rangeFormat.format(this._monday)} – ${rangeFormat.format(friday)}`;
            const model = this.getView().getModel("cal");
            model.setProperty("/shortPeriod", range);
            model.setProperty("/weekLabel",
                `${this._text("calWeek", [isoWeek(this._monday)])} · ${range} ${friday.getUTCFullYear()}`);
        },

        _setPersonalLabel() {
            const model = this.getView().getModel("cal");
            const month = monthFormat.format(this._month);
            model.setProperty("/weekLabel", month);
            model.setProperty("/shortPeriod", month);
        },

        onTeamChange() { this._loadCalendar(); },

        // ---------- Afwezigheid registreren voor een teamlid (lead) ----------
        // Keuzelijst: de leden van het gekozen team in de getoonde week
        onOpenRegisterAbsence() {
            const members = (this._data?.rows || [])
                .map((row) => ({ ID: row.employeeID, name: row.name }))
                .sort((a, b) => a.name.localeCompare(b.name));
            return registerAbsence.open.call(this, members);
        },

        onRegisterFormChange() { registerAbsence.formChange.call(this); },

        onCancelRegisterAbsence() { registerAbsence.cancel.call(this); },

        async onSubmitRegisterAbsence() {
            if (await registerAbsence.submit.call(this)) this._loadCalendar();
        },
        onStatusChange() { this._renderTable(); },
        onPrevWeek() {
            if (this.getView().getModel("cal").getProperty("/personalMode")) {
                this._shiftMonth(-1);
                return;
            }
            this._shiftWeek(-7);
        },
        onNextWeek() {
            if (this.getView().getModel("cal").getProperty("/personalMode")) {
                this._shiftMonth(1);
                return;
            }
            this._shiftWeek(7);
        },
        onToday() {
            if (this.getView().getModel("cal").getProperty("/personalMode")) {
                const today = new Date();
                this._month = new Date(Date.UTC(today.getFullYear(), today.getMonth(), 1));
                this._loadPersonalCalendar();
                return;
            }
            this._monday = mondayOf(new Date(todayIso()));
            this._loadCalendar();
        },

        _shiftWeek(days) {
            this._monday = addDays(this._monday, days);
            this._loadCalendar();
        },

        _shiftMonth(months) {
            this._month = new Date(Date.UTC(
                this._month.getUTCFullYear(),
                this._month.getUTCMonth() + months,
                1
            ));
            this._loadPersonalCalendar();
        },

        _startLoading() {
            const model = this.getView().getModel("cal");
            model.setProperty("/loading", true);
            model.setProperty("/error", false);
        },

        // Laadfout: melding in de pagina met "Try again" in plaats van een popup
        _fail(error, key) {
            const model = this.getView().getModel("cal");
            model.setProperty("/loading", false);
            if (!api.isAuthenticationRequired(error)) {
                model.setProperty("/errorText", this._text(key));
                model.setProperty("/error", true);
            }
        },

        onRetry() {
            if (this._employeeId) this._loadPersonalCalendar();
            else this._onMatched();
        },

        _text(key, args) {
            return this.getOwnerComponent().getModel("i18n").getResourceBundle().getText(key, args);
        }
    });
});
