import cds from '@sap/cds';
import { WEEKDAY_FLAGS } from './lib/team-planning.js';
import { todayIso } from './lib/incomplete-absence.js';
import { registerProfileHandlers } from './lib/profile-handlers.js';
import { registerSettingsHandlers } from './lib/admin-settings.js';

export default class AdminService extends cds.ApplicationService {
  init() {
    const { Employees } = this.entities;
    const db = cds.entities('teamapp');
    registerSettingsHandlers(this, db);

    // Nieuwe medewerker: verplichte velden en unieke login
    this.before('CREATE', Employees, async (req) => {
      const d = req.data;
      d.firstName = (d.firstName || '').trim();
      d.lastName = (d.lastName || '').trim();
      d.email = (d.email || '').trim().toLowerCase();
      if (!d.firstName || !d.lastName) return req.reject(400, 'First and last name are required');
      if (!d.email || !d.email.includes('@')) return req.reject(400, 'A valid e-mail address is required');
      if (!d.role_code) return req.reject(400, 'Select a role');
      d.userId = d.email;
      d.active = true;
      const exists = await SELECT.one.from(db.Employees).columns('ID').where({ userId: d.userId });
      if (exists) return req.reject(409, 'An employee with this e-mail already exists');
    });

    // Rol wijzigen: niet je eigen rol
    this.before('UPDATE', Employees, async (req) => {
      // Login ligt vast na aanmaak: anders kunnen twee medewerkers dezelfde login krijgen
      if (['userId', 'email'].some(field => Object.hasOwn(req.data, field))) {
        return req.reject(400, 'E-mail and login cannot be changed after creation');
      }
      for (const field of ['firstName', 'lastName', 'location']) {
        if (typeof req.data[field] === 'string') req.data[field] = req.data[field].trim();
      }
      if (['firstName', 'lastName'].some(field => Object.hasOwn(req.data, field) && !req.data[field])) {
        return req.reject(400, 'First and last name are required');
      }
      if (!('role_code' in req.data)) return;
      if (!req.data.role_code) return req.reject(400, 'Select a role');
      const target = await SELECT.one.from(db.Employees).columns('userId').where({ ID: req.data.ID });
      if (target?.userId === req.user.id) return req.reject(400, 'You cannot change your own role');
    });

    // Verwijderen: nooit historiek wissen
    this.before('DELETE', Employees, async (req) => {
      const ID = req.data.ID;
      const target = await SELECT.one.from(db.Employees).columns('userId').where({ ID }).forUpdate();
      if (!target) return req.reject(404, 'Employee not found');
      if (target.userId === req.user.id) return req.reject(400, 'You cannot delete yourself');

      const linkedRecords = await Promise.all([
        SELECT.one.from(db.Absences).columns('ID').where({ employee_ID: ID }),
        SELECT.one.from(db.TeamAssignments).columns('ID').where({ employee_ID: ID }),
        SELECT.one.from(db.Teams).columns('ID').where({ owner_ID: ID }),
        SELECT.one.from(db.LeaveEntitlements).columns('year').where({ employee_ID: ID }),
        SELECT.one.from(db.QuarterlyLeaveEntitlements).columns('year').where({ employee_ID: ID })
      ]);
      if (linkedRecords.some(Boolean)) {
        return req.reject(409, 'This employee has absences, leave entitlements, assignments or teams. Mark them inactive for planning.');
      }
      await DELETE.from(db.EmployeeProjectRoles).where({ employee_ID: ID });
    });

    this.on('deactivate', Employees, async (req) => {
      const ID = req.params[0]?.ID ?? req.params[0];
      const target = await SELECT.one.from(Employees).columns('ID', 'userId').where({ ID });
      if (!target) return req.reject(404, 'Employee not found');
      if (target.userId === req.user.id) return req.reject(400, 'You cannot deactivate yourself');
      await UPDATE(Employees).set({ active: false }).where({ ID });
    });

    this.on('reactivate', Employees, async (req) => {
      const ID = req.params[0]?.ID ?? req.params[0];
      await UPDATE(Employees).set({ active: true }).where({ ID });
    });

    this.on('teamCounts', async () => {
      const rows = await SELECT.from(db.TeamAssignments)
        .columns('employee_ID', 'team_ID')
        .where`endedAt is null and endDate >= ${todayIso()}`;
      const perEmployee = new Map();
      rows.forEach((r) => {
        if (!perEmployee.has(r.employee_ID)) perEmployee.set(r.employee_ID, new Set());
        perEmployee.get(r.employee_ID).add(r.team_ID);
      });
      return [...perEmployee].map(([employeeID, set]) => ({ employeeID, teams: set.size }));
    });

    // Zelfde toewijzingen als teamCounts (niet beëindigd en niet verlopen), met team, periode en weekdagen (#437)
    this.on('teamAssignments', async () => {
      const rows = await SELECT.from(db.TeamAssignments)
        .columns('employee_ID', 'team_ID', 'startDate', 'endDate', 'selectedDates', ...WEEKDAY_FLAGS)
        .where`endedAt is null and endDate >= ${todayIso()}`
        .orderBy('startDate');
      const teamIds = [...new Set(rows.map((r) => r.team_ID))];
      const teams = teamIds.length
        ? await SELECT.from(db.Teams).columns('ID', 'name').where({ ID: { in: teamIds } })
        : [];
      const names = new Map(teams.map((t) => [t.ID, t.name]));
      const DAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI'];
      return rows.map((r) => ({
        employeeID: r.employee_ID,
        teamName: names.get(r.team_ID) || '',
        startDate: r.startDate,
        endDate: r.endDate,
        // Losse dagen (selectedDates): de weekdagen van die datums
        weekdays: r.selectedDates?.length
          ? DAYS.filter((_, i) => r.selectedDates.some((d) => new Date(d + 'T00:00:00Z').getUTCDay() === i + 1))
          : DAYS.filter((_, i) => r[WEEKDAY_FLAGS[i]])
      }));
    });

    this.on('projectRoleAssignments', () => SELECT.from(db.EmployeeProjectRoles)
      .columns('employee_ID as employeeID', 'projectRole_code as roleCode'));

    this.on('setEmployeeProjectRoles', async (req) => {
      const { employeeID, roleCodes } = req.data;
      if (!employeeID || !Array.isArray(roleCodes)) return req.reject(400, 'Choose an employee and their project roles.');
      const employee = await SELECT.one.from(db.Employees, employeeID).forUpdate();
      if (!employee) return req.reject(404, 'Employee not found.');
      const codes = [...new Set(roleCodes)];
      if (codes.length) {
        const valid = await SELECT.from(db.ProjectRoles).columns('code').where({ code: { in: codes } });
        if (valid.length !== codes.length) return req.reject(400, 'Choose valid project roles.');
      }
      // Enkel het verschil: bestaande koppelingen houden hun ID, seniority en createdAt
      const current = await SELECT.from(db.EmployeeProjectRoles).columns('projectRole_code').where({ employee_ID: employeeID });
      const have = new Set(current.map((r) => r.projectRole_code));
      const removed = [...have].filter((code) => !codes.includes(code));
      const added = codes.filter((code) => !have.has(code));
      if (removed.length) {
        await DELETE.from(db.EmployeeProjectRoles).where({ employee_ID: employeeID, projectRole_code: { in: removed } });
      }
      if (added.length) {
        await INSERT.into(db.EmployeeProjectRoles).entries(added.map((code) => ({
          employee_ID: employeeID, projectRole_code: code
        })));
      }
      return true;
    });

    registerProfileHandlers(this);

    return super.init();
  }
}
