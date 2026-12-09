import { isWorkday } from './workdays.js';

export const WEEKDAY_FLAGS = ['onMonday', 'onTuesday', 'onWednesday', 'onThursday', 'onFriday'];
const HALVES = { FULL: ['AM', 'PM'], AM: ['AM'], PM: ['PM'] };

export const assignmentHalves = (part) => HALVES[part] || HALVES.FULL;
// Dagdeel op een dag: een afwijking uit dayOverrides, anders het dagdeel van de toewijzing
export const dayPartOn = (row, date) => row.dayOverrides?.find((entry) => entry.date === date)?.dayPart || row.dayPart || 'FULL';
export const coversWorkday = (row, date, flag) => isWorkday(date) && date >= row.startDate && date <= row.endDate
    && (!row.endedAt || date < row.endedAt)
    && (row.selectedDates?.length ? row.selectedDates.includes(date) : row[flag]);

export const effectiveSelectedDates = (assignment) =>
    (assignment.selectedDates || []).filter((date) => isWorkday(date) && (!assignment.endedAt || date < assignment.endedAt));

export function effectiveEnd(assignment) {
    if (!assignment.endedAt || assignment.endedAt > assignment.endDate) return assignment.endDate;
    const date = new Date(assignment.endedAt + 'T00:00:00Z');
    date.setUTCDate(date.getUTCDate() - 1);
    return date.toISOString().slice(0, 10);
}

export function plannedHalves(assignments, date, flag) {
    return new Set(assignments.filter((row) => coversWorkday(row, date, flag))
        .flatMap((row) => assignmentHalves(dayPartOn(row, date))));
}

export function countPlannedHalves(total, am, pm) {
    for (const status of [am, pm]) {
        if (!status) continue;
        total.planned += 0.5;
        total[status.toLowerCase()] += 0.5;
    }
}
