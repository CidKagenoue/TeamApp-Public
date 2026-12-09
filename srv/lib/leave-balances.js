import { countDays } from './workdays.js';

const priority = ['SICK', 'VACATION', 'ADV'];
export const balanceQuarter = date => Math.ceil(Number(date.slice(5, 7)) / 3);

function quarterPeriod(year, quarter) {
  const month = String((quarter - 1) * 3 + 1).padStart(2, '0');
  const end = `${year}-${['03-31', '06-30', '09-30', '12-31'][quarter - 1]}`;
  return { start: `${year}-${month}-01`, end };
}

function daysInPeriod(absence, { start, end }) {
  return countDays(absence, absence.startDate < start ? start : absence.startDate,
    absence.endDate > end ? end : absence.endDate) || 0;
}

export async function leaveBalances(db, employeeID, referenceDate, request) {
  const year = Number(referenceDate.slice(0, 4));
  const quarter = balanceQuarter(referenceDate);
  const annualPeriod = { start: `${year}-01-01`, end: `${year}-12-31` };
  const employeeYear = { employee_ID: employeeID, year };
  const [types, annual, quarterly, absences] = await Promise.all([
    SELECT.from(db.AbsenceTypes).columns('code', 'name', 'hasBalance', 'maxDaysPerYear', 'maxDaysPerQuarter'),
    SELECT.from(db.LeaveEntitlements).columns('type_code', 'days').where(employeeYear),
    SELECT.from(db.QuarterlyLeaveEntitlements).columns('type_code', 'days').where({ ...employeeYear, quarter }),
    SELECT.from(db.Absences).columns('ID', 'type_code', 'status_code', 'startDate', 'endDate', 'startDayPart_code', 'endDayPart_code')
      .where({ employee_ID: employeeID, status_code: { in: ['APPROVED', 'PENDING'] },
        startDate: { '<=': annualPeriod.end }, endDate: { '>=': annualPeriod.start } })
  ]);
  const annualByType = new Map(annual.map(row => [row.type_code, row.days]));
  const quarterlyByType = new Map(quarterly.map(row => [row.type_code, row.days]));
  const typesByCode = new Map(types.map(type => [type.code, type]));
  const codes = [...new Set([...priority, ...types.filter(type => type.hasBalance).map(type => type.code),
    ...annualByType.keys(), ...quarterlyByType.keys()])];
  let balanceAfterApproval = null;
  let balanceIsEstimate = false;
  const balances = codes.filter(code => typesByCode.has(code)).map(code => {
    const type = typesByCode.get(code);
    const useQuarter = quarterlyByType.has(code) || (!annualByType.has(code) && type.maxDaysPerQuarter != null);
    const period = useQuarter ? quarterPeriod(year, quarter) : annualPeriod;
    const configured = (useQuarter ? quarterlyByType : annualByType).get(code);
    const fallback = useQuarter ? type.maxDaysPerQuarter : (type.hasBalance ? type.maxDaysPerYear : null);
    const total = configured ?? fallback;
    const allowance = total == null ? null : Number(total);
    const isEstimate = allowance != null && configured == null;
    let approved = 0;
    let pending = 0;
    let alreadyApproved = 0;
    for (const absence of absences) {
      if (absence.type_code !== code) continue;
      const days = daysInPeriod(absence, period);
      if (absence.status_code === 'APPROVED') {
        approved += days;
        if (absence.ID === request?.ID) alreadyApproved = days;
      } else {
        pending += days;
      }
    }
    const remaining = allowance == null ? null : allowance - approved;
    if (request?.type_code === code && remaining != null && request.startDate >= period.start
      && request.endDate && request.endDate <= period.end) {
      balanceAfterApproval = remaining + alreadyApproved - daysInPeriod(request, period);
      balanceIsEstimate = isEstimate;
    }
    return { typeCode: code, typeName: type.name, periodStart: period.start, periodEnd: period.end,
      allowance, approved, pending, remaining, isEstimate };
  });
  return { balances, balanceAfterApproval, balanceIsEstimate };
}
