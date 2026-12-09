import cds from '@sap/cds';
import { seedDevelopmentData } from '../srv/lib/development-data.js';
import { FIXED_PRICE, TIME_AND_MATERIAL, qualifies } from '../srv/lib/project-planning.js';
import { assignmentHalves } from '../srv/lib/team-planning.js';
import { USERS, as } from './absence-flow/fixtures.js';

const { GET } = cds.test(import.meta.dirname + '/..');
const reference = '2026-11-29';
const lastDate = '2027-02-28';
const closure = '2026-12-25';

beforeAll(async () => {
    await INSERT.into('teamapp.OfficeClosures').entries({ date: closure, name: 'Office closed' });
    await seedDevelopmentData(new Date(reference));
});

test('demo planning covers every active employee for three months without double bookings', async () => {
    const { Absences, Employees, EmployeeProjectRoles, ProjectRequirements, TeamAssignments, Teams } =
        cds.entities('teamapp');
    const employees = await SELECT.from(Employees);
    const roles = await SELECT.from(EmployeeProjectRoles);
    const projects = new Map((await SELECT.from(Teams)).map(row => [row.ID, row]));
    const requirements = new Map((await SELECT.from(ProjectRequirements)).map(row => [row.ID, row]));
    const assignments = await SELECT.from(TeamAssignments);
    const absences = await SELECT.from(Absences).where({ status_code: { in: ['APPROVED', 'INCOMPLETE'] } });
    const bookedSlots = new Set();
    const bookedWeeks = new Map();
    const hours = new Map();
    for (const assignment of assignments) {
        const { employee_ID, requirement_ID, team_ID, selectedDates, dayPart, hoursPerDay } = assignment;
        const project = projects.get(team_ID);
        const requirement = requirements.get(requirement_ID);
        expect(requirement.project_ID).toBe(team_ID);
        expect(qualifies(roles.filter(role => role.employee_ID === employee_ID).map(role => role.projectRole_code),
            requirement.projectRole_code)).toBe(true);
        expect(selectedDates.length).toBeGreaterThan(0);
        for (const date of selectedDates) {
            expect(date >= project.startDate && date <= lastDate).toBe(true);
            if (project.projectType === FIXED_PRICE) expect(date <= project.endDate).toBe(true);
            expect(date !== closure && [1, 2, 3, 4, 5].includes(new Date(date).getUTCDay())).toBe(true);
            const leave = absences.filter(row => row.employee_ID === employee_ID && date >= row.startDate
                && date <= (row.endDate || row.knownUntil));
            for (const half of assignmentHalves(dayPart)) {
                const slot = `${employee_ID}:${date}:${half}`;
                expect(bookedSlots.has(slot)).toBe(false);
                expect(leave.some(row => !(half === 'AM' && date === row.startDate && row.startDayPart_code === 'PM')
                    && !(half === 'PM' && date === row.endDate && row.endDayPart_code === 'AM'))).toBe(false);
                bookedSlots.add(slot);
            }
            if (date >= reference) {
                expect(project.status).not.toBe('CLOSED');
                const week = Math.floor((Date.parse(date) - Date.parse('2026-11-30')) / (7 * 86400000));
                if (!bookedWeeks.has(employee_ID)) bookedWeeks.set(employee_ID, new Set());
                bookedWeeks.get(employee_ID).add(week);
            }
        }
        hours.set(requirement_ID, (hours.get(requirement_ID) || 0) + selectedDates.length * Number(hoursPerDay));
    }
    for (const employee of employees) {
        if (employee.active === false) expect(bookedWeeks.has(employee.ID)).toBe(false);
        else expect(bookedWeeks.get(employee.ID)?.size).toBeGreaterThanOrEqual(12);
    }
    for (const [ID, allocated] of hours) {
        const requirement = requirements.get(ID);
        if (projects.get(requirement.project_ID).projectType === TIME_AND_MATERIAL) {
            expect(requirement.estimatedHours).toBeNull();
            expect(Number(requirement.daysPerWeek)).toBeGreaterThan(0);
        } else {
            expect(requirement.daysPerWeek).toBeNull();
            expect(Number(requirement.estimatedHours)).toBeGreaterThanOrEqual(allocated);
        }
    }
});

test('project plans demonstrate fixed price and both optional target-date cases', async () => {
    const hr = as(USERS.karen);
    async function projectPlan(name) {
        const project = await SELECT.one.from('teamapp.Teams').where({ name });
        const response = await GET(`/odata/v4/project/projectPlan(projectID=${project.ID})`, hr);
        expect(response.status).toBe(200);
        return response.data;
    }
    const [atlas, customer, delivery] = await Promise.all([
        projectPlan('Project Atlas'), projectPlan('Customer Experience (T&M demo)'), projectPlan('Delivery Platform (T&M demo)')
    ]);
    expect(atlas.project.projectType).toBe(FIXED_PRICE);
    expect(atlas.project.endDate > atlas.project.startDate).toBe(true);
    expect(atlas.requirements.every(row => Number(row.estimatedHours) > 0 && row.daysPerWeek === null)).toBe(true);
    expect(customer.project).toMatchObject({ projectType: TIME_AND_MATERIAL, endDate: null });
    expect(customer.requirements.filter(row => row.roleCode !== 'PROJECT_LEAD')
        .map(row => Number(row.daysPerWeek)).sort()).toEqual([2, 5]);
    expect(atlas.requirements.filter(row => row.roleCode === 'PROJECT_LEAD')).toHaveLength(1);
    expect(atlas.requirements.some(row => row.roleCode === 'PROJECT_MANAGER')).toBe(false);
    expect(customer.assignments.some(row => Number(row.plannedDays) > 0)).toBe(true);
    expect(delivery.project).toMatchObject({ projectType: TIME_AND_MATERIAL, endDate: '2027-02-14' });
    expect(delivery.assignments.some(row => row.selectedDates.some(date => date > delivery.project.endDate))).toBe(true);
});

test('upcoming demo absences appear in employee calendars and project availability', async () => {
    const { Absences, Employees, ProjectRequirements, Teams } = cds.entities('teamapp');
    const upcoming = await SELECT.from(Absences).where({
        startDate: { between: reference, and: lastDate }, status_code: { in: ['APPROVED', 'PENDING'] }
    });
    const employeesWithAbsences = new Set(upcoming.map(row => row.employee_ID));
    for (const employee of await SELECT.from(Employees).where({ active: true })) {
        expect(employeesWithAbsences.has(employee.ID)).toBe(true);
    }

    const sam = await SELECT.one.from(Employees).where({ userId: 'employee@teamapp.local' });
    const atlas = await SELECT.one.from(Teams).where({ name: 'Project Atlas' });
    const frontend = await SELECT.one.from(ProjectRequirements).where({ project_ID: atlas.ID, projectRole_code: 'FRONTEND' });
    const hr = as(USERS.karen);
    const calendar = await GET(`/odata/v4/calendar/employeeCalendar(employeeID=${sam.ID})`, hr);
    expect(calendar.status).toBe(200);
    expect(calendar.data.absences).toEqual(expect.arrayContaining([
        expect.objectContaining({ startDate: '2026-12-04', status_code: 'PENDING', endDayPart_code: 'AM' }),
        expect.objectContaining({ startDate: '2027-01-07', status_code: 'APPROVED', startDayPart_code: 'PM' }),
        expect.objectContaining({ startDate: '2027-02-04', endDate: '2027-02-05', status_code: 'PENDING' })
    ]));

    const preview = await GET(`/odata/v4/project/checkCandidate(requirementID=${frontend.ID},employeeID=${sam.ID},`
        + "startDate=2026-11-30,endDate=2026-12-04,dayPart='FULL',hoursPerDay=8)", hr);
    expect(preview.status).toBe(200);
    expect(preview.data.conflicts).toEqual(expect.arrayContaining([
        expect.objectContaining({ date: '2026-11-30', am: 'UNAVAILABLE', pm: 'AVAILABLE', duplicate: false, projects: [] }),
        expect.objectContaining({ date: '2026-12-04', am: 'PENDING', pm: 'AVAILABLE', duplicate: false, projects: [] })
    ]));
});
