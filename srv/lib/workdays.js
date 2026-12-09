import cds from '@sap/cds';
import { AsyncLocalStorage } from 'node:async_hooks';

const closureDates = new AsyncLocalStorage();

export function configuredClosures(start, end) {
  return [...new Set([...(closureDates.getStore() || []), ...(cds.env.teamapp?.nonWorkingDates || [])])]
    .filter(date => date >= start && date <= end).sort();
}

export class WorkCalendarService extends cds.ApplicationService {
  async handle(req) {
    if (closureDates.getStore()) return super.handle(req);
    const rows = await SELECT.from('teamapp.OfficeClosures').columns('date');
    return closureDates.run(new Set(rows.map(row => row.date)), () => super.handle(req));
  }
}

const toDate = (iso) => new Date(iso + 'T00:00:00Z');
const toIso = (d) => d.toISOString().slice(0, 10);
const shift = (iso, days) => {
  const d = toDate(iso);
  d.setUTCDate(d.getUTCDate() + days);
  return toIso(d);
};

export function isWorkday(iso) {
  const day = toDate(iso).getUTCDay();
  return day >= 1 && day <= 5 && !closureDates.getStore()?.has(iso) && !cds.env.teamapp?.nonWorkingDates?.includes(iso);
}

export function countDays(absence, from = absence.startDate, to = absence.endDate) {
  if (!absence.startDate || !absence.endDate) return null;
  let days = 0;
  const end = toDate(to);
  for (const cursor = toDate(from); cursor <= end; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
    const date = toIso(cursor);
    if (!isWorkday(date)) continue;
    days += 1;
    if (date === absence.startDate && absence.startDayPart_code === 'PM') days -= 0.5;
    if (date === absence.endDate && absence.endDayPart_code === 'AM') days -= 0.5;
  }
  return days;
}

// Eerste werkdag ná iso (vrijdag → maandag)
export function nextWorkday(iso) {
  let d = shift(iso, 1);
  while (!isWorkday(d)) d = shift(d, 1);
  return d;
}

// Laatste werkdag vóór iso (zaterdag/zondag/maandag → vrijdag)
export function previousWorkday(iso) {
  let d = shift(iso, -1);
  while (!isWorkday(d)) d = shift(d, -1);
  return d;
}

// iso + n werkdagen
export function addWorkdays(iso, n) {
  let d = iso;
  for (let i = 0; i < n; i += 1) d = nextWorkday(d);
  return d;
}
