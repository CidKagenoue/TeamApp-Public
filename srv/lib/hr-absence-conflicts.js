import { WEEKDAY_FLAGS, assignmentHalves, coversWorkday, dayPartOn, effectiveEnd, effectiveSelectedDates } from './team-planning.js';
import { isWorkday, nextWorkday } from './workdays.js';

function absenceHalves(period, date) {
  return ['AM', 'PM'].filter(half => !(half === 'AM' && date === period.startDate && period.startDayPart_code === 'PM')
    && !(half === 'PM' && date === period.endDate && period.endDayPart_code === 'AM'));
}

function anyWorkday(a, b, match) {
  const start = a.startDate > b.startDate ? a.startDate : b.startDate;
  const end = a.endDate < b.endDate ? a.endDate : b.endDate;
  for (let day = isWorkday(start) ? start : nextWorkday(start); day <= end; day = nextWorkday(day)) {
    if (match(day)) return true;
  }
  return false;
}

function bookingOverlaps(period, booking) {
  const matches = date => absenceHalves(period, date).some(half => assignmentHalves(dayPartOn(booking, date)).includes(half));
  if (booking.selectedDates?.length) {
    return effectiveSelectedDates(booking)
      .some(date => date >= period.startDate && date <= period.endDate && matches(date));
  }
  if (!WEEKDAY_FLAGS.some(flag => booking[flag])) return false;
  return anyWorkday(period, { startDate: booking.startDate, endDate: effectiveEnd(booking) }, date => {
    const flag = WEEKDAY_FLAGS[new Date(`${date}T00:00:00Z`).getUTCDay() - 1];
    return coversWorkday(booking, date, flag) && matches(date);
  });
}

export async function findHRAbsenceConflicts({ Absences, TeamAssignments }, employeeID, period, absenceID) {
  const { startDate, endDate } = period;
  const absences = SELECT.from(Absences)
    .columns('startDate', 'endDate', 'knownUntil', 'startDayPart_code', 'endDayPart_code')
    .where({ employee_ID: employeeID, startDate: { '<=': endDate }, status_code: { in: ['PENDING', 'APPROVED', 'INCOMPLETE'] } })
    .and`(endDate >= ${startDate} or (endDate is null and knownUntil >= ${startDate}))`;
  if (absenceID) absences.and({ ID: { '!=': absenceID } });
  const bookings = SELECT.from(TeamAssignments)
    .columns('startDate', 'endDate', 'endedAt', 'dayPart', 'dayOverrides', 'selectedDates', ...WEEKDAY_FLAGS, 'team.name as projectName')
    .where({ employee_ID: employeeID, startDate: { '<=': endDate }, endDate: { '>=': startDate } });

  const [existing, assignments] = await Promise.all([absences, bookings]);
  const absence = existing.some(item => anyWorkday(period, { ...item, endDate: item.endDate || item.knownUntil }, date =>
    absenceHalves(period, date).some(half => absenceHalves(item, date).includes(half))));
  const projects = [...new Set(assignments.filter(booking => booking.projectName && bookingOverlaps(period, booking))
    .map(booking => booking.projectName))].sort();
  return { absence, projects };
}
