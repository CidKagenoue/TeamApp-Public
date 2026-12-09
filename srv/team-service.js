import cds from '@sap/cds';
import { checkAvailability } from './assignment-service.js';
import { TIME_AND_MATERIAL, validateBookedSchedule } from './lib/project-planning.js';
import { WorkCalendarService } from './lib/workdays.js';
import { todayIso } from './lib/incomplete-absence.js';

const DAYS = ['onMonday', 'onTuesday', 'onWednesday', 'onThursday', 'onFriday'];

export default class TeamService extends WorkCalendarService {
    init() {
        const { Teams, Employees, TeamAssignments } = this.entities;
        const db = cds.entities('teamapp');
        const projectBookings = (ID) => SELECT.from(db.TeamAssignments)
            .where({ team_ID: ID, requirement_ID: { '!=': null } });

        this.before('CREATE', Teams, async (req) => {
            const employee = await SELECT.one.from(Employees).where({ userId: req.user.id });
            if (!employee) return req.reject(403, 'No employee linked to this user');
            req.data.owner_ID = employee.ID;
            if (typeof req.data.name === 'string') req.data.name = req.data.name.trim();
            const status = req.data.status || 'ACTIVE';
            validateTeam(req, { ...req.data, status });
        });

        this.before('UPDATE', Teams, async (req) => {
            if ('owner_ID' in req.data) return req.reject(400, 'The owner of a team cannot be changed');
            const current = await SELECT.one.from(db.Teams).where({ ID: req.data.ID }).forUpdate();
            if (!current) return; // restrict-filter hides it: standard 404
            if (typeof req.data.name === 'string') req.data.name = req.data.name.trim();
            const merged = { ...current, ...req.data };
            validateTeam(req, merged);
            validateBookedSchedule(req, await projectBookings(current.ID), merged);
        });

        // Only a team without any assignment (also ended ones) may be deleted; otherwise archive it
        this.before('DELETE', Teams, async (req) => {
            const ID = req.data.ID ?? req.params[0]?.ID;
            await SELECT.one.from(db.Teams, ID).forUpdate();
            const assignment = await SELECT.one.from(TeamAssignments).columns('ID').where({ team_ID: ID });
            if (assignment) {
                return req.reject(409, 'This team has members or planning history. Archive it instead to keep its history.');
            }
            await DELETE.from(db.ProjectRequirements).where({ project_ID: ID });
        });

        this.before('CREATE', TeamAssignments, async (req) => {
            const assignment = req.data;
            if (!assignment.employee_ID) return req.reject(400, 'Select an employee');
            if (!assignment.team_ID) return req.reject(400, 'Select a team');
            if (!assignment.startDate || !assignment.endDate) {
                return req.reject(400, 'Start and end date are required');
            }
            if (assignment.endDate < assignment.startDate) {
                return req.reject(400, 'End date cannot be before start date');
            }
            DAYS.forEach((day) => { assignment[day] = !!assignment[day]; });
            if (!DAYS.some((day) => assignment[day])) {
                return req.reject(400, 'Select at least one weekday');
            }

            const team = await SELECT.one.from(db.Teams).where({ ID: assignment.team_ID }).forUpdate();
            if (!team) return req.reject(404, 'Team not found');
            if (req.user.is('LeadEmployee') && !req.user.is('HR') && !req.user.is('Admin')) {
                const owner = await SELECT.one.from(db.Employees).columns('userId').where({ ID: team.owner_ID });
                if (owner?.userId !== req.user.id) return req.reject(404, 'Team not found');
            }
            if (team.status === 'CLOSED') return req.reject(409, 'Archived teams cannot be changed');

            const employee = await SELECT.one.from(Employees).columns('ID', 'active').where({ ID: assignment.employee_ID });
            if (!employee) return req.reject(400, 'The selected employee does not exist');
            // D19: een gedeactiveerde medewerker kan niet meer aan een team toegevoegd worden
            if (employee.active === false) return req.reject(400, 'This employee is deactivated and cannot be added to a team');

            const duplicate = await SELECT.one.from(TeamAssignments).columns('ID').where({
                employee_ID: assignment.employee_ID,
                team_ID: assignment.team_ID,
                startDate: assignment.startDate,
                endDate: assignment.endDate,
                onMonday: assignment.onMonday,
                onTuesday: assignment.onTuesday,
                onWednesday: assignment.onWednesday,
                onThursday: assignment.onThursday,
                onFriday: assignment.onFriday,
                endedAt: null
            });
            if (duplicate) return req.reject(409, 'This assignment already exists');
            assignment.endedAt = null;
        });

        this.before(['UPDATE', 'DELETE'], TeamAssignments, async (req) => {
            const ID = req.data.ID ?? req.params[0]?.ID;
            const assignment = await SELECT.one.from(db.TeamAssignments, ID).columns('requirement_ID');
            if (assignment?.requirement_ID) return req.reject(409, 'End the staffing assignment to keep its history.');
        });

        this.on('endAssignment', TeamAssignments, async (req) => {
            const ID = req.params[0]?.ID;
            const assignment = await SELECT.one.from(TeamAssignments).where({ ID });
            if (!assignment) return req.reject(404, 'Assignment not found');
            if (assignment.endedAt) return req.reject(409, 'This assignment is already ended');

            await UPDATE(TeamAssignments)
                .set({ endedAt: todayIso() })
                .where({ ID });
        });

        this.on('archive', Teams, async (req) => {
            const ID = req.params[0]?.ID;
            const team = await SELECT.one.from(db.Teams).where({ ID }).forUpdate();
            if (!team) return req.reject(404, 'Team not found');
            if (team.status === 'CLOSED') return req.reject(409, 'This team is already archived');

            const today = todayIso();
            validateBookedSchedule(req, await projectBookings(ID), { ...team, status: 'CLOSED' });
            await UPDATE(Teams)
                .set({ status: 'CLOSED', endDate: team.projectType === TIME_AND_MATERIAL ? team.endDate : (team.endDate || today) })
                .where({ ID });
        });

        this.on('checkAvailability', checkAvailability);
        return super.init();
    }
}

function validateTeam(req, t) {
    if (!t.name || !t.name.trim()) return req.reject(400, 'Team name is required');
    if (t.projectType === TIME_AND_MATERIAL && !t.startDate) return req.reject(400, 'Start date is required');
    if (t.startDate && t.endDate && t.endDate < t.startDate) {
        return req.reject(400, 'End date cannot be before start date');
    }
}
