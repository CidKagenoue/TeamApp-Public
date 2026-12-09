import cds from '@sap/cds';
import { CONFIRM_WINDOW_WORKDAYS, INCOMPLETE_COUNTS_AS } from './lib/incomplete-absence.js';
import { addWorkdays, WorkCalendarService } from './lib/workdays.js';
import { WEEKDAY_FLAGS, countPlannedHalves, dayPartOn, effectiveEnd, effectiveSelectedDates, plannedHalves } from './lib/team-planning.js';

const DAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI'];
const RANK = { AVAILABLE: 0, PENDING: 1, UNAVAILABLE: 2 };
const worst = (a, b) => (RANK[b] > RANK[a] ? b : a);
// INCOMPLETE = registratie door een lead; telt volgens INCOMPLETE_COUNTS_AS (open vraag, default UNAVAILABLE)
const STATUS_OF = { APPROVED: 'UNAVAILABLE', PENDING: 'PENDING', INCOMPLETE: INCOMPLETE_COUNTS_AS };

function calendarAssignments(rows, teamNames) {
    return rows.flatMap((assignment) => {
        const teamName = teamNames.get(assignment.team_ID);
        if (!teamName) return [];
        const dayPart = assignment.dayPart || 'FULL';
        if (assignment.selectedDates?.length) {
            return effectiveSelectedDates(assignment).map((date) => ({
                teamName, dayPart: dayPartOn(assignment, date), startDate: date, endDate: date,
                weekdays: [DAYS[new Date(date + 'T00:00:00Z').getUTCDay() - 1]]
            }));
        }
        const endDate = effectiveEnd(assignment);
        if (endDate < assignment.startDate) return [];
        return [{
            teamName, dayPart, startDate: assignment.startDate, endDate,
            weekdays: DAYS.filter((_, index) => assignment[WEEKDAY_FLAGS[index]])
        }];
    });
}

// Zelfde regels als in occupancy-service.js
function dayStatus(absences, iso) {
    let am = 'AVAILABLE';
    let pm = 'AVAILABLE';
    for (const a of absences) {
        if (iso < a.startDate || iso > a.endDate) continue;
        const status = STATUS_OF[a.status_code];
        if (!(iso === a.startDate && a.startDayPart_code === 'PM')) am = worst(am, status);
        if (!(iso === a.endDate && a.endDayPart_code === 'AM')) pm = worst(pm, status);
    }
    return { am, pm };
}

export default class CalendarService extends WorkCalendarService {
    init() {
        this.on('myTeams', async (req) => {
            const { Teams, TeamAssignments, Employees } = cds.entities('teamapp');
            if (req.user.is('HR')) return SELECT.from(Teams).columns('ID', 'name').orderBy('name');
            const me = await SELECT.one.from(Employees).columns('ID').where({ userId: req.user.id });
            if (!me) return [];

            const owned = await SELECT.from(Teams).columns('ID').where({ owner_ID: me.ID });
            const memberOf = await SELECT.from(TeamAssignments).columns('team_ID').where({ employee_ID: me.ID, endedAt: null });
            const ids = [...new Set([...owned.map((t) => t.ID), ...memberOf.map((m) => m.team_ID)])];
            if (!ids.length) return [];

            return SELECT.from(Teams).columns('ID', 'name').where({ ID: { in: ids } }).orderBy('name');
        });

        this.on('myAssignments', async (req) => {
            const { Teams, TeamAssignments, Employees } = cds.entities('teamapp');
            const me = await SELECT.one.from(Employees).columns('ID').where({ userId: req.user.id });
            if (!me) return [];

            const assignments = await SELECT.from(TeamAssignments).where({ employee_ID: me.ID });
            const teamIds = [...new Set(assignments.map((assignment) => assignment.team_ID))];
            if (!teamIds.length) return [];

            const teams = await SELECT.from(Teams).columns('ID', 'name').where({ ID: { in: teamIds } });
            const teamNames = new Map(teams.map((team) => [team.ID, team.name]));
            return calendarAssignments(assignments, teamNames);
        });

        this.on('teamCalendar', async (req) => {
            const { teamID, weekStart } = req.data;
            if (!teamID || !weekStart) return req.reject(400, 'Team and week are required');

            const monday = new Date(weekStart + 'T00:00:00Z');
            if (isNaN(monday) || monday.getUTCDay() !== 1) {
                return req.reject(400, 'The week must start on a Monday');
            }
            const dates = DAYS.map((_, i) => {
                const d = new Date(monday);
                d.setUTCDate(d.getUTCDate() + i);
                return d.toISOString().slice(0, 10);
            });

            const { Teams, TeamAssignments, Employees, Absences } = cds.entities('teamapp');

            const team = await SELECT.one.from(Teams).where({ ID: teamID });
            if (!team) return req.reject(404, 'Team not found');

            if (!req.user.is('HR')) {
                const me = await SELECT.one.from(Employees).columns('ID').where({ userId: req.user.id });
                if (!me) return req.reject(404, 'Team not found');
                // Enkel huidige leden: na beëindigen geen toegang meer
                const isMember = await SELECT.one.from(TeamAssignments)
                    .columns('ID').where({ team_ID: teamID, employee_ID: me.ID, endedAt: null });
                if (team.owner_ID !== me.ID && !isMember) return req.reject(404, 'Team not found');
            }

            const assignments = await SELECT.from(TeamAssignments).where({
                team_ID: teamID,
                startDate: { '<=': dates[4] },
                endDate: { '>=': dates[0] }
            });
            // Elk teamlid ziet alle teamgenoten, net als de lead. Enkel de status
            // (Available/Unavailable/Pending) gaat mee, nooit type of reden.
            const visibleEmployeeIds = [...new Set(assignments.map((a) => a.employee_ID))];

            const totals = dates.map((date) => ({ date, planned: 0, available: 0, unavailable: 0, pending: 0 }));
            if (!visibleEmployeeIds.length) return { teamName: team.name, rows: [], totals };

            const employees = await SELECT.from(Employees).where({ ID: { in: visibleEmployeeIds } });
            const decided = await SELECT.from(Absences).where({
                employee_ID: { in: visibleEmployeeIds },
                status_code: { in: ['PENDING', 'APPROVED'] },
                startDate: { '<=': dates[4] },
                endDate: { '>=': dates[0] }
            });
            // Lead-registraties: zonder einddatum loopt de afwezigheid t/m knownUntil.
            // Enkel de velden voor de status worden gebruikt, nooit type of comment.
            const incomplete = (await SELECT.from(Absences)
                .columns('employee_ID', 'status_code', 'startDate', 'startDayPart_code',
                    'endDate', 'endDayPart_code', 'knownUntil', 'openEnded')
                .where({
                    employee_ID: { in: visibleEmployeeIds },
                    status_code: 'INCOMPLETE',
                    startDate: { '<=': dates[4] }
                }))
                .map((a) => (a.endDate ? a : { ...a, endDate: a.knownUntil, endDayPart_code: 'FULL' }));
            const absences = decided.concat(incomplete.filter((a) => a.endDate >= dates[0]));

            // Waarschuwing: de CONFIRM_WINDOW_WORKDAYS werkdagen (ma–vr) na knownUntil die de lead nog niet bevestigde
            const unconfirmedAfter = (employeeID) => {
                const open = incomplete.filter((a) => a.employee_ID === employeeID && a.openEnded);
                const hit = open.find((a) => a.knownUntil < dates[4]
                    && addWorkdays(a.knownUntil, CONFIRM_WINDOW_WORKDAYS) >= dates[0]);
                return hit ? hit.knownUntil : null;
            };

            const rows = employees.map((emp) => {
                const mineAssign = assignments.filter((a) => a.employee_ID === emp.ID);
                const mineAbs = absences.filter((a) => a.employee_ID === emp.ID);
                const days = dates.map((date, i) => {
                    const halves = plannedHalves(mineAssign, date, WEEKDAY_FLAGS[i]);
                    if (!halves.size) {
                        return { date, weekday: DAYS[i], planned: false, am: null, pm: null };
                    }
                    const status = dayStatus(mineAbs, date);
                    const am = halves.has('AM') ? status.am : null;
                    const pm = halves.has('PM') ? status.pm : null;
                    countPlannedHalves(totals[i], am, pm);
                    return { date, weekday: DAYS[i], planned: true, am, pm };
                });
                return {
                    employeeID: emp.ID,
                    name: [emp.firstName, emp.lastName].filter(Boolean).join(' ') || emp.userId,
                    unconfirmedAfter: unconfirmedAfter(emp.ID),
                    days
                };
            });

            rows.sort((a, b) => a.name.localeCompare(b.name));
            return { teamName: team.name, rows, totals };
        });

        // Agenda van één medewerker (#450)
        this.on('employeeCalendar', async (req) => {
            const { employeeID } = req.data;
            if (!employeeID) return req.reject(400, 'Select an employee');

            const { Teams, TeamAssignments, Employees, Absences, AbsenceTypes } = cds.entities('teamapp');
            const employee = await SELECT.one.from(Employees).where({ ID: employeeID });
            if (!employee) return req.reject(404, 'Employee not found');

            // HR ziet iedereen; een lead enkel medewerkers op zijn eigen teams
            const isHR = req.user.is('HR');
            if (!isHR) {
                const me = await SELECT.one.from(Employees).columns('ID').where({ userId: req.user.id });
                const owned = me ? await SELECT.from(Teams).columns('ID').where({ owner_ID: me.ID }) : [];
                const ownedIds = owned.map((t) => t.ID);
                const member = ownedIds.length
                    ? await SELECT.one.from(TeamAssignments).columns('ID')
                        .where({ employee_ID: employeeID, team_ID: { in: ownedIds }, endedAt: null })
                    : null;
                // 404 i.p.v. 403: verraadt niet dat de medewerker bestaat
                if (!member) return req.reject(404, 'Employee not found');
            }

            // Lead-registraties (INCOMPLETE) ook tonen; zonder einddatum t/m knownUntil (zelfde als teamCalendar)
            const absenceRows = (await SELECT.from(Absences).where({
                employee_ID: employeeID,
                status_code: { in: ['PENDING', 'APPROVED', 'INCOMPLETE'] }
            }))
                .map((a) => (a.endDate ? a : { ...a, endDate: a.knownUntil, endDayPart_code: 'FULL' }))
                .filter((a) => a.endDate);

            // Type enkel voor HR; een lead ziet nooit type, reden, commentaar of bijlage
            const typeName = new Map();
            if (isHR) {
                const codes = [...new Set(absenceRows.map((a) => a.type_code).filter(Boolean))];
                const types = codes.length
                    ? await SELECT.from(AbsenceTypes).columns('code', 'name').where({ code: { in: codes } })
                    : [];
                types.forEach((t) => typeName.set(t.code, t.name));
            }
            const absences = absenceRows.map((a) => ({
                status_code: a.status_code,
                startDate: a.startDate,
                endDate: a.endDate,
                startDayPart_code: a.startDayPart_code,
                endDayPart_code: a.endDayPart_code,
                typeName: isHR ? (typeName.get(a.type_code) || a.type_code) : null
            }));

            const assignmentRows = await SELECT.from(TeamAssignments).where({ employee_ID: employeeID });
            const teamIds = [...new Set(assignmentRows.map((a) => a.team_ID))];
            const teams = teamIds.length
                ? await SELECT.from(Teams).columns('ID', 'name').where({ ID: { in: teamIds } })
                : [];
            const teamNames = new Map(teams.map((t) => [t.ID, t.name]));
            const assignments = calendarAssignments(assignmentRows, teamNames);

            return {
                name: [employee.firstName, employee.lastName].filter(Boolean).join(' ') || employee.userId,
                absences,
                assignments
            };
        });

        return super.init();
    }
}
