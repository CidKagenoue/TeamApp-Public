sap.ui.define([], () => {
    "use strict";

    const DAY_MS = 86400000;
    const HOURS = { FULL: 8, AM: 4, PM: 4 };
    const MAX_CALENDAR_DAYS = 366;
    const iso = (date) => date.toISOString().slice(0, 10);
    const isWorkday = (date, closures) => date.getUTCDay() >= 1 && date.getUTCDay() <= 5 && !closures.has(iso(date));
    const localDate = (value) => new Date(value + "T00:00:00");
    const toISO = (date) => [
        String(date.getFullYear()).padStart(4, "0"),
        String(date.getMonth() + 1).padStart(2, "0"),
        String(date.getDate()).padStart(2, "0")
    ].join("-");

    function parse(value) {
        if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
        const date = new Date(value + "T00:00:00Z");
        return Number.isFinite(date.getTime()) && iso(date) === value ? date : null;
    }

    function monthAvailabilityRange(displayedDate, projectStart, projectEnd, closedDates = []) {
        const closures = new Set(closedDates);
        const first = new Date(displayedDate.getFullYear(), displayedDate.getMonth(), 1);
        const last = new Date(displayedDate.getFullYear(), displayedDate.getMonth() + 1, 0);
        const from = toISO(first);
        const to = toISO(last);
        const startDate = from < projectStart ? projectStart : from;
        const endDate = projectEnd && to > projectEnd ? projectEnd : to;
        const disabledDates = [];
        const cursor = parse(from);
        const limit = parse(to);
        cursor.setUTCDate(cursor.getUTCDate() - 6);
        limit.setUTCDate(limit.getUTCDate() + 6);
        const gridStart = iso(cursor);
        const gridEnd = iso(limit);
        for (; cursor <= limit; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
            if (!isWorkday(cursor, closures)) disabledDates.push({ date: localDate(iso(cursor)) });
        }
        let hasWorkdays = false;
        for (const day = parse(startDate); iso(day) <= endDate; day.setUTCDate(day.getUTCDate() + 1)) {
            if (isWorkday(day, closures)) {
                hasWorkdays = true;
                break;
            }
        }
        return { startDate, endDate, gridStart, gridEnd, disabledDates, hasWorkdays };
    }

    function workload(days, closedDates = []) {
        if (!days.length) return null;
        const dates = days.map(({ date }) => date).sort();
        const closures = new Set(closedDates);
        if (dates.some((value) => !parse(value) || !isWorkday(parse(value), closures)) || new Set(dates).size !== dates.length) {
            return { error: "projectBookingNoWorkdays" };
        }
        if ((parse(dates.at(-1)) - parse(dates[0])) / DAY_MS >= MAX_CALENDAR_DAYS) {
            return { error: "projectBookingTooLong" };
        }
        if (days.some(({ dayPart }) => !Object.hasOwn(HOURS, dayPart))) return { error: "projectBookingDayPart" };
        const fullDays = days.filter(({ dayPart }) => dayPart === "FULL").length;
        const total = days.reduce((sum, { dayPart }) => sum + HOURS[dayPart], 0);
        return { workdays: days.length, fullDays, halfDays: days.length - fullDays, total };
    }

    function initialDate(projectStart, projectEnd, today = new Date()) {
        const current = toISO(today);
        return localDate(current >= projectStart && (!projectEnd || current <= projectEnd) ? current : projectStart);
    }

    return { HOURS, localDate, toISO, monthAvailabilityRange, workload, initialDate };
});
