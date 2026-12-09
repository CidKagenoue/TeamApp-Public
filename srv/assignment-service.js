import cds from '@sap/cds';
import { coversWorkday } from './lib/team-planning.js';
import { WorkCalendarService } from './lib/workdays.js';
import { INCOMPLETE_COUNTS_AS, todayIso } from './lib/incomplete-absence.js';

const DAYS = ['onMonday', 'onTuesday', 'onWednesday', 'onThursday', 'onFriday'];
const WEEKDAY = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const FLAG = {
    MON: 'onMonday', TUE: 'onTuesday', WED: 'onWednesday', THU: 'onThursday', FRI: 'onFriday'
};
const RANK = { AVAILABLE: 0, PENDING: 1, UNAVAILABLE: 2 };
// Zelfde regel als teamkalender, bezetting en projectplanning
const STATUS = { APPROVED: 'UNAVAILABLE', PENDING: 'PENDING', INCOMPLETE: INCOMPLETE_COUNTS_AS };
const MAX_RANGE_DAYS = 366;

const worst = (a, b) => (RANK[b] > RANK[a] ? b : a);

export default class AssignmentService extends WorkCalendarService {
    init() {
        const { TeamAssignments, Employees, Teams } = this.entities;

        this.before('CREATE', TeamAssignments, async (req) => {
            const d = req.data;
            if (!d.employee_ID) return req.reject(400, 'Select an employee');
            if (!d.team_ID) return req.reject(400, 'Select a team');
            if (!d.startDate || !d.endDate) return req.reject(400, 'Start and end date are required');
            if (d.endDate < d.startDate) return req.reject(400, 'End date cannot be before start date');

            DAYS.forEach((k) => { d[k] = !!d[k]; });
            if (!DAYS.some((k) => d[k])) return req.reject(400, 'Select at least one weekday');

            const employee = await SELECT.one.from(Employees).columns('ID', 'active').where({ ID: d.employee_ID });
            if (!employee) return req.reject(400, 'The selected employee does not exist');
            if (employee.active === false) return req.reject(400, 'This employee is deactivated and cannot be added to a team');
            const team = await SELECT.one.from(cds.entities('teamapp').Teams).columns('ID', 'status').where({ ID: d.team_ID });
            if (!team) return req.reject(400, 'The selected team does not exist');
            if (team.status === 'CLOSED') return req.reject(409, 'Archived teams cannot be changed');

            // Identieke dubbele (actieve) toewijzing weigeren
            const duplicate = await SELECT.one.from(TeamAssignments).columns('ID').where({
                employee_ID: d.employee_ID,
                team_ID: d.team_ID,
                startDate: d.startDate,
                endDate: d.endDate,
                onMonday: d.onMonday,
                onTuesday: d.onTuesday,
                onWednesday: d.onWednesday,
                onThursday: d.onThursday,
                onFriday: d.onFriday,
                endedAt: null
            });
            if (duplicate) return req.reject(409, 'This assignment already exists');

            d.endedAt = null; // nieuw = actief
        });

        // Beëindigen: enkel endedAt zetten, niets wissen, geen andere records aanraken
        this.on('endAssignment', TeamAssignments, async (req) => {
            const key = req.params[0];
            const ID = typeof key === 'object' ? key.ID : key;
            const assignment = await SELECT.one.from(TeamAssignments).where({ ID });
            if (!assignment) return req.reject(404, 'Assignment not found');
            if (assignment.endedAt) return req.reject(409, 'This assignment is already ended');
            await UPDATE(TeamAssignments).set({ endedAt: todayIso() }).where({ ID });
        });

        // Preview per ingeplande dag: afwezigheid (AM/PM) + overlappende planning
        this.on('checkAvailability', checkAvailability);

        return super.init();
    }
}

// Gedeeld met TeamService: Add member-dialog van de lead
export async function checkAvailability(req) {
    const { Absences, TeamAssignments, Employees, Teams } = cds.entities('teamapp');
    const { employeeID, startDate, endDate, weekdays, teamID } = req.data;
    if (!employeeID) return req.reject(400, 'Select an employee');
    if (!startDate || !endDate) return req.reject(400, 'Start and end date are required');
    if (endDate < startDate) return req.reject(400, 'End date cannot be before start date');

    const first = new Date(startDate + 'T00:00:00Z');
    const last = new Date(endDate + 'T00:00:00Z');
    if ((last - first) / 86400000 > MAX_RANGE_DAYS) {
        return req.reject(400, 'The period is too long');
    }

    const selected = (weekdays || '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
    if (!selected.length || selected.some((w) => !FLAG[w])) {
        return req.reject(400, 'Select at least one weekday');
    }

    const employee = await SELECT.one.from(Employees).columns('ID').where({ ID: employeeID });
    if (!employee) return req.reject(400, 'The selected employee does not exist');

    // Lead-registratie zonder einddatum loopt t/m knownUntil
    const absences = await SELECT.from(Absences).where({
        employee_ID: employeeID,
        status_code: { in: Object.keys(STATUS) },
        startDate: { '<=': endDate }
    }).and`(endDate >= ${startDate} or (endDate is null and knownUntil >= ${startDate}))`;

    const assignments = await SELECT.from(TeamAssignments).where({
        employee_ID: employeeID,
        startDate: { '<=': endDate },
        endDate: { '>=': startDate }
    });
    const teamIds = [...new Set(assignments.map((a) => a.team_ID))];
    const teams = teamIds.length
        ? await SELECT.from(Teams).columns('ID', 'name').where({ ID: { in: teamIds } })
        : [];
    const teamName = Object.fromEntries(teams.map((t) => [t.ID, t.name]));

    const result = [];
    for (const day = new Date(first); day <= last; day.setUTCDate(day.getUTCDate() + 1)) {
        const iso = day.toISOString().slice(0, 10);
        const weekday = WEEKDAY[day.getUTCDay()];
        if (!selected.includes(weekday)) continue;

        let am = 'AVAILABLE';
        let pm = 'AVAILABLE';
        for (const a of absences) {
            if (iso < a.startDate || iso > (a.endDate || a.knownUntil)) continue;
            const status = STATUS[a.status_code];
            const amCovered = !(iso === a.startDate && a.startDayPart_code === 'PM');
            const pmCovered = !(iso === a.endDate && a.endDayPart_code === 'AM');
            if (amCovered) am = worst(am, status);
            if (pmCovered) pm = worst(pm, status);
        }

        // Eigen team telt niet als overlap
        const overlaps = assignments
            .filter((a) => a.team_ID !== teamID && coversWorkday(a, iso, FLAG[weekday]))
            .map((a) => teamName[a.team_ID] || '');

        result.push({ date: iso, weekday, am, pm, overlaps });
    }
    return result;
}
