import { INCOMPLETE_COUNTS_AS, todayIso } from './incomplete-absence.js';
import { WEEKDAY_FLAGS, assignmentHalves, coversWorkday, dayPartOn, effectiveEnd, effectiveSelectedDates } from './team-planning.js';
import { isWorkday } from './workdays.js';

const DAY_MS = 86400000;
const HALVES = { FULL: ['AM', 'PM'], AM: ['AM'], PM: ['PM'] };
const STATUS = { APPROVED: 'UNAVAILABLE', PENDING: 'PENDING', INCOMPLETE: INCOMPLETE_COUNTS_AS };
const PRIORITY = { AVAILABLE: 0, PENDING: 1, UNAVAILABLE: 2 };
const weekdayFlag = (date) => WEEKDAY_FLAGS[new Date(asUtc(date)).getUTCDay() - 1];
const asUtc = (iso) => new Date(iso + 'T00:00:00Z').getTime();
export const FIXED_PRICE = 'FIXED_PRICE';
export const TIME_AND_MATERIAL = 'TIME_AND_MATERIAL';
const projectEnd = (project) => project.projectType === TIME_AND_MATERIAL ? null : project.endDate;

// Elk project heeft één requirement met deze rol; de lead boekt er zijn eigen uren op (owner-sync: project-service.js)
export const PROJECT_LEAD = 'PROJECT_LEAD';
const LEAD_DAYS_PER_WEEK = 1;
const LEAD_HOURS_PER_DAY = 8;

// Standaardschatting van de Project lead-rij: 1 dag per week. Time & Material: in dagen per week;
// Fixed price: omgerekend naar uren over de projectperiode (aantal begonnen weken × 1 dag × 8 uur).
export function projectLeadEstimate(projectType, startDate, endDate) {
    if (projectType === TIME_AND_MATERIAL) return { estimatedHours: null, daysPerWeek: LEAD_DAYS_PER_WEEK };
    const weeks = validPeriod(startDate, endDate)
        ? Math.ceil((asUtc(endDate) - asUtc(startDate) + DAY_MS) / (7 * DAY_MS)) : 1;
    return { estimatedHours: weeks * LEAD_DAYS_PER_WEEK * LEAD_HOURS_PER_DAY, daysPerWeek: null };
}

export function validPeriod(startDate, endDate) {
    return [startDate, endDate].every((date) => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)
        && Number.isFinite(asUtc(date)) && new Date(asUtc(date)).toISOString().slice(0, 10) === date)
        && startDate <= endDate;
}

export function validateAssignment(req, project, input = req.data) {
    const { dayPart, hoursPerDay, selectedDates } = input;
    let { startDate, endDate } = input;
    let chosenDates;
    if (selectedDates != null) {
        if (!Array.isArray(selectedDates) || !selectedDates.length || selectedDates.length > 366
            || selectedDates.some((date) => !validPeriod(date, date) || !isWorkday(date))) {
            req.reject(400, 'Choose one or more valid weekdays.');
        }
        chosenDates = [...new Set(selectedDates)].sort();
        startDate = chosenDates[0];
        endDate = chosenDates.at(-1);
    }
    if (project.status === 'CLOSED') req.reject(409, 'Closed projects cannot receive assignments.');
    const end = projectEnd(project);
    if (!validPeriod(project.startDate, project.projectType === TIME_AND_MATERIAL ? project.startDate : end)) {
        req.reject(409, 'Set the project dates before assigning employees.');
    }
    if (!validPeriod(startDate, endDate) || startDate < project.startDate || (end && endDate > end)) {
        req.reject(400, 'Choose assignment dates within the project period.');
    }
    if (asUtc(endDate) - asUtc(startDate) >= 366 * DAY_MS) req.reject(400, 'Choose at most 366 calendar days per assignment.');
    if (!Object.hasOwn(HALVES, dayPart)) req.reject(400, 'Choose a morning, afternoon, or full day.');
    const hours = Number(hoursPerDay);
    if (!Number.isFinite(hours) || hours <= 0 || hours > (dayPart === 'FULL' ? 24 : 12)) {
        req.reject(400, 'Enter valid hours per workday for the selected day part.');
    }
    const days = chosenDates || workdays(startDate, endDate);
    if (!days.length) req.reject(400, 'Choose a period that includes a workday.');
    return { days, data: { ...input, startDate, endDate, selectedDates: chosenDates } };
}

function workdays(startDate, endDate) {
    const dates = [];
    for (let day = asUtc(startDate); day <= asUtc(endDate); day += DAY_MS) {
        const date = new Date(day).toISOString().slice(0, 10);
        if (isWorkday(date)) dates.push(date);
    }
    return dates;
}

export const hoursForDays = (hoursPerDay, days) => Math.round(Number(hoursPerDay) * 100) * days / 100;

function assignedWorkdays(assignment) {
    if (assignment.selectedDates?.length) {
        return effectiveSelectedDates(assignment).length;
    }
    return workdays(assignment.startDate, effectiveEnd(assignment))
        .filter((date) => assignment[weekdayFlag(date)]).length;
}

// Uren op een dag: hoursPerDay geldt voor het dagdeel van de toewijzing; een afwijkend dagdeel schaalt mee
// (halve dag = helft van een volle dag)
export const hoursOn = (assignment, date) => Number(assignment.hoursPerDay)
    * assignmentHalves(dayPartOn(assignment, date)).length / assignmentHalves(assignment.dayPart).length;
const countedDates = (assignment) => bookedDates(assignment).filter((date) => !assignment.endedAt || date < assignment.endedAt);

export const assignedHours = (assignment) => assignment.dayOverrides?.length
    ? Math.round(countedDates(assignment).reduce((total, date) => total + hoursOn(assignment, date), 0) * 100) / 100
    : hoursForDays(assignment.hoursPerDay, assignedWorkdays(assignment));

// Alle geboekte werkdagen van een toewijzing, ook die vanaf endedAt (die tellen niet meer mee)
export function bookedDates(assignment) {
    if (assignment.selectedDates?.length) return assignment.selectedDates.filter(isWorkday).sort();
    return workdays(assignment.startDate, assignment.endDate).filter((date) => assignment[weekdayFlag(date)]);
}
export const assignedDays = (assignment) => assignment.dayOverrides?.length
    ? countedDates(assignment).reduce((total, date) => total + assignmentHalves(dayPartOn(assignment, date)).length / 2, 0)
    : assignedWorkdays(assignment) * assignmentHalves(assignment.dayPart).length / 2;

export function qualifies(roles, role) {
    return !!matchingProjectRole(roles, role);
}

export function matchingProjectRole(roles, role) {
    if (roles.includes(role)) return role;
    if (['FRONTEND', 'BACKEND'].includes(role) && roles.includes('FULL_STACK')) return 'FULL_STACK';
    return null;
}

export async function projectQualifications(db, employeeIDs) {
    if (!employeeIDs.length) return new Map();
    const rows = await SELECT.from(db.EmployeeProjectRoles)
        .columns('employee_ID', 'projectRole_code as roleCode', 'projectRole.name as roleName',
            'seniority_code as seniorityCode', 'seniority.name as seniorityName')
        .where({ employee_ID: { in: employeeIDs } }).orderBy('roleCode');
    const byEmployee = new Map();
    for (const { employee_ID, ...qualification } of rows) {
        if (!byEmployee.has(employee_ID)) byEmployee.set(employee_ID, []);
        byEmployee.get(employee_ID).push(qualification);
    }
    return byEmployee;
}

export function projectRoleProfile(qualifications, roleCode) {
    const matched = matchingProjectRole(qualifications.map(role => role.roleCode), roleCode);
    return qualifications.find(role => role.roleCode === matched);
}

export function validateBookedSchedule(req, bookings, project) {
    const { startDate, status, projectType } = project;
    const end = projectEnd(project);
    const outsideProject = (date) => !startDate || date < startDate
        || (projectType !== TIME_AND_MATERIAL && (!end || date > end));
    if (bookings.some((booking) => booking.selectedDates?.length
        ? effectiveSelectedDates(booking).some(outsideProject)
        : effectiveEnd(booking) >= booking.startDate
            && (outsideProject(booking.startDate) || outsideProject(effectiveEnd(booking))))) {
        req.reject(409, 'Project dates must cover the existing assignments.');
    }
    if (status === 'CLOSED' && bookings.some((booking) => !booking.endedAt && booking.endDate >= todayIso())) {
        req.reject(409, 'End active and upcoming assignments before closing this project.');
    }
}

export async function previewAssignment(db, data, dates, projectID, leadUserId = null) {
    const { employeeID, requirementID, startDate, endDate, dayPart, hoursPerDay } = data;
    const { TeamAssignments, Absences } = db;
    const interval = { employee_ID: employeeID, startDate: { '<=': endDate }, endDate: { '>=': startDate } };
    const bookings = await SELECT.from(TeamAssignments)
        .columns('team_ID', 'requirement_ID', 'startDate', 'endDate', 'endedAt', 'dayPart', 'dayOverrides', 'selectedDates', ...WEEKDAY_FLAGS,
            'team.name as projectName', 'team.owner.userId as projectOwnerUserId')
        .where(interval);
    const absences = await SELECT.from(Absences)
        .columns('status_code', 'startDate', 'endDate', 'knownUntil', 'startDayPart_code', 'endDayPart_code')
        .where({ employee_ID: employeeID, startDate: { '<=': endDate }, status_code: { in: Object.keys(STATUS) } })
        .and`(endDate >= ${startDate} or (endDate is null and knownUntil >= ${startDate}))`;

    const halves = HALVES[dayPart];
    // Dagdeel per dag (dayOverrides): de overlap wordt per dag bepaald
    const projectPeriods = bookings.filter((assignment) => assignment.team_ID !== projectID || assignment.requirement_ID);
    const conflicts = [];
    let duplicate = false;
    for (const date of dates) {
        const projectBookings = projectPeriods.filter((booking) => coversWorkday(booking, date, weekdayFlag(date))
            && assignmentHalves(dayPartOn(booking, date)).some((half) => halves.includes(half)));
        const bookedForRequirement = projectBookings.some((booking) => booking.requirement_ID === requirementID);
        duplicate ||= bookedForRequirement;
        const absenceStatus = { AM: 'AVAILABLE', PM: 'AVAILABLE' };
        for (const absence of absences) {
            const lastDate = absence.endDate || absence.knownUntil;
            if (!lastDate || date < absence.startDate || date > lastDate) continue;
            const status = STATUS[absence.status_code];
            if (!(date === absence.startDate && absence.startDayPart_code === 'PM')
                && PRIORITY[status] > PRIORITY[absenceStatus.AM]) absenceStatus.AM = status;
            if (!(date === lastDate && absence.endDate && absence.endDayPart_code === 'AM')
                && PRIORITY[status] > PRIORITY[absenceStatus.PM]) absenceStatus.PM = status;
        }

        if (projectBookings.length || halves.some((half) => absenceStatus[half] !== 'AVAILABLE')) {
            const projects = projectBookings.map((booking) => ({
                name: !leadUserId || booking.projectOwnerUserId === leadUserId ? booking.projectName : null,
                dayPart: dayPartOn(booking, date)
            }));
            conflicts.push({
                date,
                am: halves.includes('AM') ? absenceStatus.AM : null,
                pm: halves.includes('PM') ? absenceStatus.PM : null,
                duplicate: bookedForRequirement,
                projects: [...new Map(projects.map((booking) => [JSON.stringify(booking), booking])).values()]
                    .sort((a, b) => (a.name || '').localeCompare(b.name || '') || a.dayPart.localeCompare(b.dayPart))
            });
        }
    }
    return { workdays: dates.length, plannedHours: hoursForDays(hoursPerDay, dates.length), duplicate, conflicts };
}
