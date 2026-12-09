import cds from '@sap/cds';
import { mergeProjectManagerRole } from '../../srv/lib/project-role-migration.js';
import { EMP, USERS, as, loadFixture } from '../absence-flow/fixtures.js';

const server = cds.test(import.meta.dirname + '/../..');
const { GET, POST, DELETE } = server;
const base = '/odata/v4/project';
const people = '/odata/v4/admin';
const hr = as(USERS.karen);
const lead = as(USERS.nora);
const employee = as(USERS.sam);

const project = (name, ownerID = EMP.nora) => ({
    name, ownerID, status: 'PLANNED', startDate: '2026-10-01', endDate: '2026-10-30',
    requirements: [{ roleCode: 'FRONTEND', estimatedHours: 120, notes: 'SAPUI5' }]
});
const save = (data, user = hr) => POST(base + '/saveProject', data, user);
const plan = (ID, user = hr) => GET(base + '/projectPlan(projectID=' + ID + ')', user);
const assign = (data) => POST(base + '/assignEmployee', data, hr);
const qualification = (roleCodes) => POST(people + '/setEmployeeProjectRoles', {
    employeeID: EMP.sam, roleCodes
}, hr);
const slot = (requirementID, dayPart, date = '2026-10-07') => ({
    requirementID, employeeID: EMP.sam, startDate: date, endDate: date, dayPart, hoursPerDay: 3.5
});
const preview = (data, user = hr) => GET(base + '/checkCandidate(' + Object.entries(data).map(([key, value]) =>
    key + '=' + (key === 'dayPart' ? "'" + value + "'" : value)).join(',') + ')', user);

async function create(data) {
    const saved = await save(data);
    expect(saved.status).toBe(200);
    const ID = saved.data.value;
    const details = await plan(ID);
    expect(details.status).toBe(200);
    return details.data;
}

beforeEach(async () => {
    await server.data.reset();
    await loadFixture();
    await UPDATE('teamapp.Employees', EMP.nora).with({ role_code: 'LEAD' });
});

test('adding a function keeps the existing link (same ID and seniority)', async () => {
    const link = (code) => SELECT.one.from('teamapp.EmployeeProjectRoles')
        .where({ employee_ID: EMP.sam, projectRole_code: code });
    expect((await qualification(['FRONTEND'])).status).toBe(200);
    await UPDATE('teamapp.EmployeeProjectRoles').set({ seniority_code: 'JUNIOR' })
        .where({ employee_ID: EMP.sam, projectRole_code: 'FRONTEND' });
    const before = await link('FRONTEND');
    expect((await qualification(['FRONTEND', 'BACKEND'])).status).toBe(200);
    expect(await link('FRONTEND')).toMatchObject({ ID: before.ID, seniority_code: 'JUNIOR' });
    expect(await link('BACKEND')).toBeTruthy();
    expect((await qualification(['BACKEND'])).status).toBe(200);
    expect(await link('FRONTEND')).toBeFalsy();
});

test('HR sets up demand and Lead sees only their own projects', async () => {
    const owned = await create(project('Atlas'));
    await create(project('Nova', null));
    expect(owned.requirements[0]).toMatchObject({ roleCode: 'FRONTEND', notes: 'SAPUI5' });
    expect(Number(owned.requirements[0].estimatedHours)).toBe(120);
    expect((await GET(base + '/Projects', lead)).data.value.map((row) => row.name)).toEqual(['Atlas']);
    expect((await plan(owned.project.ID, lead)).status).toBe(200);
    const createdByLead = await save(project('Lead project', null), lead);
    expect(createdByLead.status).toBe(200);
    expect((await plan(createdByLead.data.value)).data.project.ownerID).toBe(EMP.nora);
    expect((await POST(people + '/setEmployeeProjectRoles', { employeeID: EMP.sam, roleCodes: ['FRONTEND'] }, lead)).status).toBe(403);
    expect((await GET(base + '/Projects', employee)).status).toBe(403);
});

test('project details distinguish an active employee without the Lead role from an inactive lead', async () => {
    const { project: saved } = await create(project('Atlas'));
    expect(saved).toMatchObject({ ownerActive: true, ownerRoleCode: 'LEAD', leadActive: true });

    await UPDATE('teamapp.Employees', EMP.nora).with({ role_code: 'ADMIN' });
    expect((await plan(saved.ID)).data.project).toMatchObject({
        ownerActive: true, ownerRoleCode: 'ADMIN', leadActive: false
    });

    await UPDATE('teamapp.Employees', EMP.nora).with({ active: false, role_code: 'LEAD' });
    expect((await plan(saved.ID)).data.project).toMatchObject({
        ownerActive: false, ownerRoleCode: 'LEAD', leadActive: false
    });
});

test('legacy Project Manager data merges into Project Lead without giving a booked employee project access', async () => {
    const { project: saved, requirements } = await create(project('Legacy project', null));
    const leadRequirement = requirements.find(row => row.roleCode === 'PROJECT_LEAD');
    const legacyID = cds.utils.uuid();
    const bookingID = cds.utils.uuid();
    await INSERT.into('teamapp.ProjectRoles').entries({ code: 'PROJECT_MANAGER', name: 'Project manager' });
    await INSERT.into('teamapp.ProjectRequirements').entries({
        ID: legacyID, project_ID: saved.ID, projectRole_code: 'PROJECT_MANAGER', estimatedHours: 16
    });
    await INSERT.into('teamapp.EmployeeProjectRoles').entries({
        employee_ID: EMP.nora, projectRole_code: 'PROJECT_MANAGER', seniority_code: 'SENIOR'
    });
    await INSERT.into('teamapp.TeamAssignments').entries({
        ID: bookingID, team_ID: saved.ID, requirement_ID: legacyID, employee_ID: EMP.nora,
        startDate: '2026-10-07', endDate: '2026-10-07', hoursPerDay: 8, onWednesday: true
    });
    await mergeProjectManagerRole();
    await mergeProjectManagerRole();

    expect(await SELECT.one.from('teamapp.ProjectRoles').where({ code: 'PROJECT_MANAGER' })).toBeUndefined();
    expect(await SELECT.one.from('teamapp.EmployeeProjectRoles').where({ employee_ID: EMP.nora })).toMatchObject({
        projectRole_code: 'PROJECT_LEAD', seniority_code: 'SENIOR'
    });
    const updated = (await plan(saved.ID)).data;
    const merged = updated.requirements.filter(row => row.roleCode === 'PROJECT_LEAD');
    expect(merged).toEqual([expect.objectContaining({ ID: leadRequirement.ID })]);
    expect(Number(merged[0].estimatedHours)).toBe(Number(leadRequirement.estimatedHours) + 16);
    expect(updated.requirements.some(row => row.roleCode === 'PROJECT_MANAGER')).toBe(false);
    expect(updated.assignments).toEqual([expect.objectContaining({ ID: bookingID, roleName: 'Project lead' })]);
    expect(updated.leadHistory).toEqual([]);
    expect((await plan(saved.ID, lead)).status).toBe(404);
});

test('Time & Material keeps weekly role demand and allows bookings beyond a movable target', async () => {
    const data = {
        ...project('Ongoing support'), projectType: 'TIME_AND_MATERIAL', endDate: null,
        requirements: [{ roleCode: 'FRONTEND', daysPerWeek: 2.5 }, { roleCode: 'BACKEND', daysPerWeek: 5 }]
    };
    const { project: saved, requirements } = await create(data);
    expect(saved).toMatchObject({ projectType: 'TIME_AND_MATERIAL', endDate: null });
    const frontend = requirements.find(({ roleCode }) => roleCode === 'FRONTEND');
    expect(frontend).toMatchObject({ estimatedHours: null, allocatedHours: null });
    expect(Number(frontend.daysPerWeek)).toBe(2.5);

    await qualification(['FRONTEND']);
    const book = (date, dayPart = 'FULL') => POST(base + '/assignCalendarDays', {
        requirementID: frontend.ID, employeeID: EMP.sam, days: [{ date, dayPart }]
    }, lead);
    expect((await book('2026-09-30')).status).toBe(400);
    const fullDay = await book('2026-11-16');
    expect(fullDay.status).toBe(200);
    expect(Number(fullDay.data.plannedDays)).toBe(1);
    expect((await save({ ...data, projectID: saved.ID, modifiedAt: saved.modifiedAt, endDate: '2026-10-30' })).status).toBe(200);
    expect((await preview(slot(frontend.ID, 'PM', '2026-11-17'), lead)).status).toBe(200);
    const halfDay = await book('2026-11-17', 'PM');
    expect(halfDay.status).toBe(200);
    expect(Number(halfDay.data.plannedDays)).toBe(0.5);

    const updated = (await plan(saved.ID)).data;
    expect(updated.project.endDate).toBe('2026-10-30');
    expect(updated.assignments).toEqual([expect.objectContaining({
        selectedDates: ['2026-11-16', '2026-11-17'], dayParts: ['FULL', 'PM']
    })]);
    expect(Number(updated.assignments[0].plannedDays)).toBe(1.5);
    expect(updated.assignments.every(({ plannedHours }) => plannedHours === null)).toBe(true);
    expect((await save({ ...data, projectID: saved.ID, modifiedAt: updated.project.modifiedAt })).status).toBe(200);
    expect((await plan(saved.ID)).data.project.endDate).toBeNull();
});

test('project type determines the required dates and role planning unit', async () => {
    const fixed = project('Fixed');
    expect((await save({ ...fixed, endDate: null })).status).toBe(400);
    expect((await save({ ...fixed, requirements: [{ roleCode: 'FRONTEND', daysPerWeek: 2 }] })).status).toBe(400);
    const ongoing = { ...fixed, projectType: 'TIME_AND_MATERIAL' };
    expect((await save(ongoing)).status).toBe(400);
    expect((await save({ ...ongoing, startDate: '2026-11-01', requirements: [] })).status).toBe(400);
    const { project: saved } = await create(fixed);
    expect(saved.projectType).toBe('FIXED_PRICE');
    expect((await save({
        ...ongoing, projectID: saved.ID, modifiedAt: saved.modifiedAt, requirements: []
    })).status).toBe(409);
});

test('Lead can book qualified employees and end assignments on their own project', async () => {
    const dates = { startDate: '2090-10-01', endDate: '2090-10-10' };
    const owned = await create({ ...project('Atlas'), ...dates });
    const other = await create({ ...project('Nova', null), ...dates });
    const requirementID = owned.requirements[0].ID;
    const otherRequirementID = other.requirements[0].ID;
    const date = '2090-10-02';
    const candidates = (ID, user = lead) => GET(base + '/staffingCandidates(requirementID=' + ID + ')', user);
    const book = (ID, user, acceptConflicts = false) => POST(base + '/assignCalendarDays', {
        requirementID: ID, employeeID: EMP.sam, days: [{ date, dayPart: 'AM' }], acceptConflicts
    }, user);
    expect((await qualification(['FULL_STACK'])).status).toBe(200);
    const result = await candidates(requirementID);
    expect(result.status).toBe(200);
    expect(result.data.value).toEqual([expect.objectContaining({
        ID: EMP.sam, qualification: expect.objectContaining({ roleCode: 'FULL_STACK' })
    })]);
    expect((await candidates(otherRequirementID)).status).toBe(404);
    expect((await candidates(requirementID, employee)).status).toBe(403);
    expect((await preview(slot(otherRequirementID, 'AM', date), lead)).status).toBe(404);
    expect((await book(otherRequirementID, lead)).status).toBe(404);

    expect((await book(otherRequirementID, hr)).status).toBe(200);
    const availability = await preview(slot(requirementID, 'AM', date), lead);
    expect(availability.status).toBe(200);
    expect(availability.data.conflicts[0].projects).toEqual([{ name: null, dayPart: 'AM' }]);
    expect((await book(requirementID, lead)).status).toBe(409);
    expect((await book(requirementID, lead, true)).data.plannedHours).toEqual(4);
    const [assignment] = (await plan(owned.project.ID, lead)).data.assignments;
    expect(assignment.selectedDates).toEqual([date]);
    const [otherAssignment] = (await plan(other.project.ID)).data.assignments;
    const end = (assignmentID) => POST(base + '/endProjectAssignment', { assignmentID }, lead);
    expect((await end(otherAssignment.ID)).status).toBe(404);
    expect((await end(assignment.ID)).status).toBe(200);
    expect((await plan(owned.project.ID, lead)).data.assignments[0].canEnd).toBe(false);
});

test('preview keeps AM and PM separate for project bookings and approved absence', async () => {
    const atlas = await create(project('Atlas'));
    const nova = await create(project('Nova'));
    expect((await qualification(['FULL_STACK'])).status).toBe(200);
    expect((await assign(slot(atlas.requirements[0].ID, 'AM'))).status).toBe(200);

    const morning = slot(nova.requirements[0].ID, 'AM');
    const afternoon = slot(nova.requirements[0].ID, 'PM');
    const am = await preview(morning);
    const pm = await preview(afternoon);
    expect(am.status).toBe(200);
    expect(am.data.conflicts).toEqual([expect.objectContaining({
        am: 'AVAILABLE', pm: null, projects: [{ name: 'Atlas', dayPart: 'AM' }]
    })]);
    expect(pm.data.conflicts).toEqual([expect.objectContaining({ am: null, pm: 'UNAVAILABLE', projects: [] })]);
    expect(JSON.stringify(pm.data)).not.toMatch(/VACATION|attachment|comment/);
    expect(Number(pm.data.plannedHours)).toBe(3.5);
    expect((await assign(afternoon)).status).toBe(409);
    expect((await assign({ ...afternoon, acceptConflicts: true })).status).toBe(200);
    expect((await assign({ ...afternoon, acceptConflicts: true })).status).toBe(409);
    expect(Number((await plan(nova.project.ID)).data.requirements[0].allocatedHours)).toBe(3.5);
});

test('planning shows seniority for the assigned role and the qualifying full-stack fallback', async () => {
    const atlas = await create({
        ...project('Role levels'),
        requirements: [{ roleCode: 'FRONTEND', estimatedHours: 24 }, { roleCode: 'BACKEND', estimatedHours: 24 }]
    });
    await qualification(['FRONTEND', 'FULL_STACK']);
    await UPDATE('teamapp.EmployeeProjectRoles').set({ seniority_code: 'JUNIOR' })
        .where({ employee_ID: EMP.sam, projectRole_code: 'FRONTEND' });
    await UPDATE('teamapp.EmployeeProjectRoles').set({ seniority_code: 'SENIOR' })
        .where({ employee_ID: EMP.sam, projectRole_code: 'FULL_STACK' });

    const candidates = await GET(base + '/planningEmployees()', hr);
    expect(candidates.status).toBe(200);
    expect(candidates.data.value.find(row => row.ID === EMP.sam).qualifications).toEqual(expect.arrayContaining([
        expect.objectContaining({ roleCode: 'FRONTEND', seniorityName: 'Junior' }),
        expect.objectContaining({ roleCode: 'FULL_STACK', seniorityName: 'Senior' })
    ]));
    expect((await GET(base + '/planningEmployees()', lead)).status).toBe(403);

    const frontend = atlas.requirements.find(row => row.roleCode === 'FRONTEND');
    const backend = atlas.requirements.find(row => row.roleCode === 'BACKEND');
    expect((await assign(slot(frontend.ID, 'AM', '2026-10-05'))).status).toBe(200);
    expect((await assign(slot(backend.ID, 'AM', '2026-10-12'))).status).toBe(200);
    const details = (await plan(atlas.project.ID, lead)).data;
    expect(details.assignments).toMatchObject([
        { roleName: frontend.roleName, seniorityName: 'Junior', qualificationRoleName: null },
        { roleName: backend.roleName, seniorityName: 'Senior', qualificationRoleName: 'Full-stack developer' }
    ]);
    const occupancy = await GET('/odata/v4/occupancy/teamOccupancy(teamID=' + atlas.project.ID
        + ',weekStart=2026-10-12)', lead);
    expect(occupancy.status).toBe(200);
    expect(occupancy.data.rows[0].roles).toMatchObject([
        { roleName: backend.roleName, seniorityName: 'Senior', qualificationRoleName: 'Full-stack developer' }
    ]);
});

test('validates estimates, qualifications and project dates', async () => {
    const duplicate = project('Duplicate');
    duplicate.requirements.push(duplicate.requirements[0]);
    expect((await save(duplicate)).status).toBe(400);
    const existing = await create(project('Atlas'));
    expect((await assign(slot(existing.requirements[0].ID, 'AM'))).status).toBe(400);
    await qualification(['FRONTEND']);
    expect((await preview(slot(existing.requirements[0].ID, 'AM', '2026-11-02'))).status).toBe(400);
    await assign(slot(existing.requirements[0].ID, 'AM'));
    expect((await save({
        ...project('Atlas'), projectID: existing.project.ID, modifiedAt: existing.project.modifiedAt, requirements: []
    })).status).toBe(409);
    expect((await save({
        ...project('Atlas renamed'), projectID: existing.project.ID, modifiedAt: existing.project.modifiedAt
    })).status).toBe(200);
});

test('ending a future assignment frees its slot and preserves its history', async () => {
    const dates = { startDate: '2090-10-01', endDate: '2090-10-10' };
    const atlas = await create({ ...project('Future Atlas'), ...dates });
    await qualification(['FRONTEND']);
    const booked = await assign({ ...slot(atlas.requirements[0].ID, 'FULL'), ...dates });
    expect(booked.status).toBe(200);
    expect((await POST(base + '/endProjectAssignment', { assignmentID: booked.data.value }, hr)).status).toBe(200);
    const detail = await plan(atlas.project.ID);
    expect(detail.data.assignments[0]).toMatchObject({ ID: booked.data.value, canEnd: false });
    expect(Number(detail.data.requirements[0].allocatedHours)).toBe(0);
    expect((await preview({ ...slot(atlas.requirements[0].ID, 'FULL'), ...dates })).data.conflicts).toEqual([]);
});

test('project history prevents Admin from deleting an assigned employee', async () => {
    const atlas = await create(project('Atlas'));
    const employeeID = cds.utils.uuid();
    await INSERT.into('teamapp.Employees').entries({ ID: employeeID, firstName: 'Alex', active: true });
    await POST(people + '/setEmployeeProjectRoles', { employeeID, roleCodes: ['FRONTEND'] }, hr);
    await assign({ ...slot(atlas.requirements[0].ID, 'AM'), employeeID });
    expect((await DELETE('/odata/v4/admin/Employees(' + employeeID + ')', as('bram.peeters@example.test'))).status).toBe(409);
});

test('existing team records appear as projects and keep their existing staff', async () => {
    const ID = cds.utils.uuid();
    await INSERT.into('teamapp.Teams').entries({ ID, name: 'Existing team', owner_ID: EMP.nora });
    await INSERT.into('teamapp.TeamAssignments').entries({
        team_ID: ID, employee_ID: EMP.sam, startDate: '2026-10-05', endDate: '2026-10-09', onMonday: true
    });
    expect((await GET(base + '/Projects?$filter=ID eq ' + ID, lead)).data.value[0]).toMatchObject({ ID, name: 'Existing team' });
    const details = await plan(ID, lead);
    expect(details.status).toBe(200);
    expect(details.data.assignments[0]).toMatchObject({ dayPart: 'FULL', plannedHours: null });
    expect((await GET('/odata/v4/calendar/myTeams()', hr)).data.value.some((row) => row.ID === ID)).toBe(true);
    const newProject = await create(project('New allocation'));
    await qualification(['FRONTEND']);
    const overlap = await preview(slot(newProject.requirements[0].ID, 'AM', '2026-10-05'));
    expect(overlap.data.conflicts[0].projects).toEqual([{ name: 'Existing team', dayPart: 'FULL' }]);
});

test('staffing uses the same project and counts only the assigned half in both calendars', async () => {
    const atlas = await create(project('Shared project'));
    await qualification(['FRONTEND']);
    expect((await GET(people + '/projectRoleAssignments()', hr)).data.value).toContainEqual({
        employeeID: EMP.sam, roleCode: 'FRONTEND'
    });
    expect((await assign(slot(atlas.requirements[0].ID, 'AM'))).status).toBe(200);
    const query = '(teamID=' + atlas.project.ID + ',weekStart=2026-10-05)';
    for (const service of ['calendar/teamCalendar', 'occupancy/teamOccupancy']) {
        const response = await GET('/odata/v4/' + service + query, hr);
        expect(response.status).toBe(200);
        expect(response.data.rows[0].days[2]).toMatchObject({ planned: true, am: 'AVAILABLE', pm: null });
        expect(Number(response.data.totals[2].planned)).toBe(0.5);
        expect(Number(response.data.totals[2].available)).toBe(0.5);
    }
    const membership = await GET('/odata/v4/calendar/myAssignments()', employee);
    expect(membership.data.value).toContainEqual(expect.objectContaining({ teamName: 'Shared project', dayPart: 'AM' }));
});

test('picked dates skip unselected weeks in conflict checks, staffing and calendars', async () => {
    const atlas = await create(project('Atlas'));
    const nova = await create(project('Nova'));
    await qualification(['FRONTEND']);
    expect((await assign(slot(nova.requirements[0].ID, 'AM', '2026-10-12'))).status).toBe(200);

    const selectedDates = ['2026-10-19', '2026-10-05'];
    const booked = await assign({
        requirementID: atlas.requirements[0].ID, employeeID: EMP.sam, selectedDates, dayPart: 'AM', hoursPerDay: 4
    });
    expect(booked.status).toBe(200);
    const scheduled = (await plan(atlas.project.ID)).data.assignments[0];
    expect(scheduled.selectedDates).toEqual(['2026-10-05', '2026-10-19']);
    expect(Number(scheduled.plannedHours)).toBe(8);

    const gap = '(teamID=' + atlas.project.ID + ',weekStart=2026-10-12)';
    for (const service of ['calendar/teamCalendar', 'occupancy/teamOccupancy']) {
        const response = await GET('/odata/v4/' + service + gap, hr);
        expect(response.status).toBe(200);
        expect(response.data.totals.every((day) => Number(day.planned) === 0)).toBe(true);
        if (service.startsWith('occupancy')) expect(response.data.rows).toEqual([]);
    }
    const myAssignments = await GET('/odata/v4/calendar/myAssignments()', employee);
    expect(myAssignments.data.value.filter((row) => row.teamName === 'Atlas').map((row) => row.startDate).sort())
        .toEqual(['2026-10-05', '2026-10-19']);
    const conflict = await preview(slot(nova.requirements[0].ID, 'AM', '2026-10-19'));
    expect(conflict.data.conflicts[0]).toMatchObject({ duplicate: false, projects: [{ name: 'Atlas', dayPart: 'AM' }] });
    expect((await assign({
        requirementID: atlas.requirements[0].ID, employeeID: EMP.sam,
        selectedDates: ['2026-10-10'], dayPart: 'AM', hoursPerDay: 4
    })).status).toBe(400);
});

test('one calendar booking saves mixed full days and half-days together', async () => {
    const atlas = await create(project('Atlas'));
    await qualification(['FRONTEND']);
    const data = {
        requirementID: atlas.requirements[0].ID, employeeID: EMP.sam,
        days: [
            { date: '2026-10-05', dayPart: 'FULL' },
            { date: '2026-10-07', dayPart: 'PM' }
        ]
    };
    const book = (input) => POST(base + '/assignCalendarDays', input, hr);
    expect((await book(data)).status).toBe(409);
    expect((await plan(atlas.project.ID)).data.assignments).toEqual([]);

    data.days[1].dayPart = 'AM';
    data.days.push({ date: '2026-10-09', dayPart: 'PM' });
    const result = await book(data);
    expect(result.status).toBe(200);
    expect(Number(result.data.plannedHours)).toBe(16);
    const staffing = (await plan(atlas.project.ID)).data.assignments;
    expect(staffing).toEqual([expect.objectContaining({
        selectedDates: ['2026-10-05', '2026-10-07', '2026-10-09'], dayParts: ['FULL', 'AM', 'PM']
    })]);
    expect(Number(staffing[0].plannedHours)).toBe(16);
});
