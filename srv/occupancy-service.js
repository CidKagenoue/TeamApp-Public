import cds from '@sap/cds';
import { WEEKDAY_FLAGS, assignmentHalves, countPlannedHalves, coversWorkday, dayPartOn, plannedHalves } from './lib/team-planning.js';
import { projectQualifications, projectRoleProfile } from './lib/project-planning.js';
import { INCOMPLETE_COUNTS_AS } from './lib/incomplete-absence.js';
import { WorkCalendarService } from './lib/workdays.js';

const DAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI'];
const RANK = { AVAILABLE: 0, PENDING: 1, UNAVAILABLE: 2 };
const STATUS = { APPROVED: 'UNAVAILABLE', PENDING: 'PENDING', INCOMPLETE: INCOMPLETE_COUNTS_AS };

const worst = (a, b) => (RANK[b] > RANK[a] ? b : a);

// Status of one day, split in morning and afternoon
function dayStatus(absences, iso) {
    let am = 'AVAILABLE';
    let pm = 'AVAILABLE';
    for (const a of absences) {
        if (iso < a.startDate || iso > (a.endDate || a.knownUntil)) continue;
        const status = STATUS[a.status_code];
        if (!(iso === a.startDate && a.startDayPart_code === 'PM')) am = worst(am, status);
        if (!(iso === a.endDate && a.endDayPart_code === 'AM')) pm = worst(pm, status);
    }
    return { am, pm };
}

export default class OccupancyService extends WorkCalendarService {
    init() {
        this.on('teamOccupancy', async (req) => {
            const { teamID, weekStart } = req.data;
            const location = (req.data.location || '').trim();
            const departmentName = (req.data.department || '').trim();
            const availability = (req.data.availability || '').trim();
            if (!teamID || !weekStart) return req.reject(400, 'Team and week are required');
            if (availability && !Object.hasOwn(RANK, availability)) {
                return req.reject(400, 'The availability status is invalid');
            }

            const monday = new Date(weekStart + 'T00:00:00Z');
            if (isNaN(monday) || monday.getUTCDay() !== 1) {
                return req.reject(400, 'The week must start on a Monday');
            }
            const dates = DAYS.map((_, i) => {
                const d = new Date(monday);
                d.setUTCDate(d.getUTCDate() + i);
                return d.toISOString().slice(0, 10);
            });

            const { Teams, Employees, Departments, TeamAssignments, Absences } = cds.entities('teamapp');

            const team = await SELECT.one.from(Teams).columns('ID', 'owner_ID').where({ ID: teamID });
            if (!team) return req.reject(404, 'Team not found');

            // A lead only sees his own teams
            if (!req.user.is('HR') && !req.user.is('Admin')) {
                const me = await SELECT.one.from(Employees).columns('ID').where({ userId: req.user.id });
                if (!me || team.owner_ID !== me.ID) return req.reject(404, 'Team not found');
            }

            const intervalAssignments = await SELECT.from(TeamAssignments)
                .columns('*', 'requirement.projectRole_code as roleCode', 'requirement.projectRole.name as roleName').where({
                team_ID: teamID,
                startDate: { '<=': dates[4] },
                endDate: { '>=': dates[0] }
            });
            const assignments = intervalAssignments.filter(assignment => dates.some((date, index) =>
                coversWorkday(assignment, date, WEEKDAY_FLAGS[index])));
            const employeeIds = [...new Set(assignments.map((a) => a.employee_ID))];
            if (!employeeIds.length) {
                return { rows: [], totals: dates.map((date) => ({ date, planned: 0, available: 0, unavailable: 0, pending: 0 })) };
            }

            const employees = await SELECT.from(Employees).where({ ID: { in: employeeIds } });
            const departmentIds = employees.map((e) => e.department_ID).filter(Boolean);
            const departments = departmentIds.length
                ? await SELECT.from(Departments).where({ ID: { in: departmentIds } })
                : [];
            const departmentById = new Map(departments.map((department) => [department.ID, department.name]));
            const selectedEmployees = employees.filter((employee) =>
                (!location || employee.location === location)
                && (!departmentName || departmentById.get(employee.department_ID) === departmentName)
            );
            const selectedEmployeeIds = selectedEmployees.map((employee) => employee.ID);
            if (!selectedEmployeeIds.length) {
                return { rows: [], totals: dates.map((date) => ({ date, planned: 0, available: 0, unavailable: 0, pending: 0 })) };
            }

            const profiles = await projectQualifications(cds.entities('teamapp'), selectedEmployeeIds);
            const absences = await SELECT.from(Absences)
                .columns('employee_ID', 'status_code', 'startDate', 'endDate', 'knownUntil', 'startDayPart_code', 'endDayPart_code').where({
                employee_ID: { in: selectedEmployeeIds },
                status_code: { in: Object.keys(STATUS) },
                startDate: { '<=': dates[4] }
            }).and`(endDate >= ${dates[0]} or (endDate is null and knownUntil >= ${dates[0]}))`;

            // Overlap met andere teams: enkel HR/Admin (#420)
            // TODO: bevestigen of een Lead de namen van andere teams mag zien
            const canSeeOverlap = req.user.is('HR') || req.user.is('Admin');
            const otherAssignments = canSeeOverlap
                ? await SELECT.from(TeamAssignments).where({
                    employee_ID: { in: selectedEmployeeIds },
                    team_ID: { '!=': teamID },
                    startDate: { '<=': dates[4] },
                    endDate: { '>=': dates[0] }
                })
                : [];
            const otherTeamIds = [...new Set(otherAssignments.map((a) => a.team_ID))];
            const otherTeamRows = otherTeamIds.length
                ? await SELECT.from(Teams).columns('ID', 'name').where({ ID: { in: otherTeamIds } })
                : [];
            const teamNameById = new Map(otherTeamRows.map((t) => [t.ID, t.name]));

            const rows = [];

            for (const emp of selectedEmployees) {
                const myAssignments = assignments.filter((a) => a.employee_ID === emp.ID);
                const myAbsences = absences.filter((a) => a.employee_ID === emp.ID);
                const department = departmentById.get(emp.department_ID) || '';
                const scheduledRoles = new Map(myAssignments.filter(row => row.roleCode).map(row => [row.roleCode, row.roleName]));
                const roles = [...scheduledRoles].map(([roleCode, roleName]) => {
                    const profile = projectRoleProfile(profiles.get(emp.ID) || [], roleCode);
                    return { roleName, seniorityName: profile?.seniorityName, qualificationRoleName: profile?.roleCode !== roleCode ? profile?.roleName : null };
                }).sort((a, b) => a.roleName.localeCompare(b.roleName));

                const days = dates.map((date, i) => {
                    const weekday = DAYS[i];
                    const flag = WEEKDAY_FLAGS[i];
                    const halves = plannedHalves(myAssignments, date, flag);
                    if (!halves.size) return { date, weekday, planned: false, am: null, pm: null, otherTeams: [] };

                    // Enkel overlap als de medewerker ook hier ingepland is
                    const otherTeams = [...new Set(otherAssignments
                        .filter((a) => a.employee_ID === emp.ID && coversWorkday(a, date, flag)
                            && assignmentHalves(dayPartOn(a, date)).some((half) => halves.has(half)))
                        .map((a) => teamNameById.get(a.team_ID))
                        .filter(Boolean))];

                    const status = dayStatus(myAbsences, date);
                    return { date, weekday, planned: true, am: halves.has('AM') ? status.am : null,
                        pm: halves.has('PM') ? status.pm : null, otherTeams };
                });

                rows.push({
                    employeeID: emp.ID,
                    name: [emp.firstName, emp.lastName].filter(Boolean).join(' ') || emp.userId,
                    department,
                    location: emp.location || '',
                    days, roles
                });
            }

            const filteredRows = availability
                ? rows.filter((row) => row.days.some((day) => day.planned
                    && (day.am === availability || day.pm === availability)))
                : rows;
            const totals = dates.map((date) => ({ date, planned: 0, available: 0, unavailable: 0, pending: 0 }));
            for (const row of filteredRows) {
                row.days.forEach((day, index) => {
                    countPlannedHalves(totals[index], day.am, day.pm);
                });
            }

            filteredRows.sort((a, b) => a.name.localeCompare(b.name));
            return { rows: filteredRows, totals };
        });

        return super.init();
    }
}
