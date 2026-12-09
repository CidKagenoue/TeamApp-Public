import cds from '@sap/cds';
import { FIXED_PRICE, PROJECT_LEAD, TIME_AND_MATERIAL, projectLeadEstimate } from './project-planning.js';
import { isWorkday, previousWorkday } from './workdays.js';
import { assignmentHalves, WEEKDAY_FLAGS } from './team-planning.js';

const id = (prefix, number) => prefix + '0000-0000-0000-0000-' + String(number).padStart(12, '0');
const iso = (date) => date.toISOString().slice(0, 10);
const weekdays = ['MON', 'TUE', 'WED', 'THU', 'FRI'];
const localLead = 'lead@teamapp.local';
const localHR = 'hr@teamapp.local';

const people = {
    sam: '11111111-1111-1111-1111-111111111111',
    lena: '22222222-2222-2222-2222-222222222222',
    hanne: '33333333-3333-3333-3333-333333333333',
    operationsLead: '44444444-4444-4444-4444-444444444444',
    platformLead: '55555555-5555-5555-5555-555555555555',
    integrationLead: '66666666-6666-6666-6666-666666666666',
    ben: '77777777-7777-7777-7777-777777777777',
    admin: '88888888-8888-8888-8888-888888888888',
    alice: '99999999-9999-9999-9999-999999999991',
    bob: '99999999-9999-9999-9999-999999999992',
    carol: '99999999-9999-9999-9999-999999999993',
    dave: '99999999-9999-9999-9999-999999999994',
    maarten: id('e200', 1),
    sophie: id('e200', 2),
    lars: id('e200', 3),
    ines: id('e200', 4),
    youssef: id('e200', 5),
    emma: id('e200', 6),
    noa: id('e200', 7)
};

const departments = {
    engineering: { ID: id('d200', 1), name: 'Engineering' },
    product: { ID: id('d200', 2), name: 'Product' },
    operations: { ID: id('d200', 3), name: 'Operations' }
};

function demoEmployee(ID, userName, firstName, lastName, department, location, active = true) {
    const userId = userName + '@teamapp.local';
    return { ID, userId, email: userId, firstName, lastName, department_ID: departments[department].ID,
        location, active, role_code: 'EMPLOYEE', teamLeadUserId: localLead };
}

const employees = [
    demoEmployee(people.sam, 'employee', 'Sam', 'Peeters', 'engineering', 'Antwerp'),
    demoEmployee(people.maarten, 'maarten.de.smet', 'Maarten', 'De Smet', 'engineering', 'Antwerp'),
    demoEmployee(people.sophie, 'sophie.vermeulen', 'Sophie', 'Vermeulen', 'product', 'Brussels'),
    demoEmployee(people.lars, 'lars.janssens', 'Lars', 'Janssens', 'engineering', 'Ghent'),
    demoEmployee(people.ines, 'ines.van.den.bosch', 'Ines', 'Van den Bosch', 'operations', 'Brussels'),
    demoEmployee(people.youssef, 'youssef.el.amrani', 'Youssef', 'El Amrani', 'engineering', 'Antwerp'),
    demoEmployee(people.emma, 'emma.declercq', 'Emma', 'Declercq', 'product', 'Brussels'),
    demoEmployee(people.noa, 'noa.willems', 'Noa', 'Willems', 'product', 'Ghent', false)
];

const qualifications = {
    sam: { FRONTEND: 'MEDIOR' }, lena: { [PROJECT_LEAD]: 'SENIOR' }, hanne: { [PROJECT_LEAD]: 'SENIOR' },
    operationsLead: { [PROJECT_LEAD]: 'SENIOR' }, platformLead: { BACKEND: 'SENIOR', [PROJECT_LEAD]: 'MEDIOR' },
    integrationLead: { FULL_STACK: 'SENIOR', [PROJECT_LEAD]: 'MEDIOR' }, ben: { FRONTEND: 'JUNIOR' },
    admin: { [PROJECT_LEAD]: 'MEDIOR' }, alice: { DESIGN: 'MEDIOR' }, bob: { BACKEND: 'SENIOR' },
    carol: { [PROJECT_LEAD]: 'SENIOR' }, dave: { BACKEND: 'MEDIOR' },
    maarten: { BACKEND: 'MEDIOR' }, sophie: { DESIGN: 'SENIOR' }, lars: { FULL_STACK: 'MEDIOR' },
    ines: { [PROJECT_LEAD]: 'MEDIOR' }, youssef: { BACKEND: 'JUNIOR' },
    emma: { DESIGN: 'MEDIOR', FRONTEND: 'JUNIOR' }, noa: { DESIGN: null }
};

function project(ID, name, owner_ID, status, startOffset, endOffset, description, roles, projectType = FIXED_PRICE) {
    return { ID, name, owner_ID, status, startOffset, endOffset, description, roles, projectType };
}

const projects = {
    atlas: project(id('a100', 1), 'Project Atlas', people.lena, 'ACTIVE', -14, 25,
        'Build a self-service portal and bring account requests into one place.', [
            ['FRONTEND', 120, 'SAPUI5 portal and responsive forms'],
            ['BACKEND', 160, 'CAP services and workflow integration'],
            ['DESIGN', 60, 'Accessible interaction design and usability testing'],
            [PROJECT_LEAD, 40, 'Planning, coordination and stakeholder reviews']
        ]),
    nova: project(id('a100', 2), 'Project Nova', people.lena, 'PLANNED', 7, 39,
        'Prepare the first release of a customer onboarding workspace.', [
            ['FRONTEND', 120, 'Onboarding flow and progress view'],
            ['BACKEND', 160, 'Validation and account provisioning'],
            ['DESIGN', 60, 'Prototype the guided setup'],
            [PROJECT_LEAD, 40, 'Release planning']
        ]),
    orion: project(id('a100', 3), 'Project Orion', people.lena, 'CLOSED', -49, -17,
        'Completed a mobile-friendly status page for service teams.', [
            ['FRONTEND', 36, 'Status page and notification preferences'],
            ['DESIGN', 16, 'Mobile layouts']
        ]),
    platform: project(id('b000', 1), 'Platform Modernisation', people.platformLead, 'ACTIVE', -21, 32,
        'Modernise shared infrastructure and move deployment checks into CI.', [
            ['BACKEND', 112, 'Deployment tooling and service checks'],
            [PROJECT_LEAD, 32, 'Coordinate platform and release teams']
        ]),
    integration: project(id('b000', 2), 'Integration Hub', people.integrationLead, 'ACTIVE', -14, 39,
        'Connect shared services and bring integration errors into one dashboard.', [
            ['FULL_STACK', 100, 'Event processing and error dashboard'],
            ['BACKEND', 80, 'Connectors and retries']
        ]),
    customer: project(id('c200', 1), 'Customer Experience (T&M demo)', people.lena, 'ACTIVE', -21, null,
        'Provide ongoing support for the customer help centre.', [
            ['FRONTEND', 5, 'Help centre navigation and search'],
            ['DESIGN', 2, 'Customer journey and interaction updates']
        ], TIME_AND_MATERIAL),
    delivery: project(id('c200', 2), 'Delivery Platform (T&M demo)', people.lena, 'ACTIVE', -14, -14,
        'Support release teams and improve the pipeline dashboard as their needs evolve.', [
            ['FRONTEND', 1, 'Pipeline status and release views'],
            ['BACKEND', 4, 'Pipeline events and deployment APIs'],
            [PROJECT_LEAD, 1, 'Sprint and delivery coordination']
        ], TIME_AND_MATERIAL),
    operations: project(id('c200', 3), 'Operations Workspace', people.platformLead, 'ACTIVE', -14, 25,
        'Combine operational handovers and weekly request reporting.', [
            ['BACKEND', 72, 'Operational reports and data feeds'],
            ['DESIGN', 40, 'Handover workflow and reporting layouts'],
            [PROJECT_LEAD, 32, 'Operations rollout and training']
        ])
};

function createSchedule(date, horizonEnd, requirementIds, absences, closures) {
    const unavailable = absences.filter(({ status_code }) => ['APPROVED', 'INCOMPLETE'].includes(status_code));
    const bookedSlots = new Set();

    function booking(ID, projectKey, person, role, {
        from = -7, to = horizonEnd, dayPart = 'FULL', days = weekdays, endedAt = null
    } = {}) {
        const employeeID = people[person];
        const firstDate = date(from);
        const lastDate = date(to);
        const effectiveEnd = new Date(endedAt == null ? lastDate : date(endedAt - 1));
        const leave = unavailable.filter((absence) => absence.employee_ID === employeeID);
        const halves = assignmentHalves(dayPart);
        const selectedDates = [];
        for (const cursor = new Date(firstDate); cursor <= effectiveEnd; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
            const workDate = iso(cursor);
            if (!days.includes(weekdays[cursor.getUTCDay() - 1]) || !isWorkday(workDate) || closures.has(workDate)) continue;
            if (leave.some((absence) => workDate >= absence.startDate && workDate <= (absence.endDate || absence.knownUntil)
                && halves.some((half) => !(half === 'AM' && workDate === absence.startDate && absence.startDayPart_code === 'PM')
                    && !(half === 'PM' && workDate === absence.endDate && absence.endDayPart_code === 'AM')))) continue;
            for (const half of halves) {
                const slot = `${employeeID}:${workDate}:${half}`;
                if (bookedSlots.has(slot)) throw new Error(`Overlapping development booking for ${person} on ${workDate} ${half}`);
                bookedSlots.add(slot);
            }
            selectedDates.push(workDate);
        }

        return {
            ID, employee_ID: employeeID, team_ID: projects[projectKey].ID,
            requirement_ID: requirementIds.get(projectKey + ':' + role),
            startDate: selectedDates[0], endDate: endedAt == null ? selectedDates.at(-1) : lastDate,
            selectedDates, dayPart, hoursPerDay: dayPart === 'FULL' ? 8 : 4,
            endedAt: endedAt == null ? null : date(endedAt),
            ...Object.fromEntries(WEEKDAY_FLAGS.map((flag, i) => [flag, days.includes(weekdays[i])]))
        };
    }

    return [
        booking(id('b100', 1), 'atlas', 'sam', 'FRONTEND', { dayPart: 'AM', days: ['MON', 'TUE', 'WED', 'THU'] }),
        booking(id('b100', 2), 'atlas', 'lena', PROJECT_LEAD, { dayPart: 'PM', days: ['MON', 'THU'] }),
        booking(id('b100', 3), 'nova', 'lars', 'BACKEND', { from: 7, dayPart: 'PM', days: ['TUE', 'THU'] }),
        booking(id('b100', 4), 'nova', 'sophie', 'DESIGN', { from: 7, dayPart: 'AM', days: ['TUE', 'FRI'] }),
        booking(id('b100', 5), 'orion', 'ben', 'FRONTEND', { from: -35, to: -17, dayPart: 'AM', days: ['MON', 'WED', 'FRI'] }),
        booking(id('c000', 1), 'platform', 'platformLead', PROJECT_LEAD, { dayPart: 'AM', days: ['MON', 'FRI'] }),
        booking(id('c000', 2), 'platform', 'youssef', 'BACKEND', { days: ['MON', 'TUE', 'THU'] }),
        booking(id('c000', 3), 'integration', 'lars', 'FULL_STACK', { dayPart: 'AM', days: ['TUE', 'THU'] }),
        booking(id('a200', 1), 'customer', 'sam', 'FRONTEND', { dayPart: 'PM', days: ['TUE', 'THU'] }),
        booking(id('a200', 2), 'customer', 'emma', 'FRONTEND', { from: 0, days: ['MON', 'WED', 'FRI'] }),
        booking(id('a200', 3), 'atlas', 'maarten', 'BACKEND', { days: ['MON', 'WED', 'FRI'] }),
        booking(id('a200', 4), 'atlas', 'sophie', 'DESIGN', { dayPart: 'PM', days: ['TUE', 'THU'] }),
        booking(id('a200', 5), 'delivery', 'lena', PROJECT_LEAD, { dayPart: 'AM', days: ['TUE', 'FRI'] }),
        booking(id('a200', 6), 'delivery', 'sam', 'FRONTEND', { dayPart: 'PM', days: ['WED'] }),
        booking(id('a200', 7), 'delivery', 'lars', 'BACKEND', { dayPart: 'PM', days: ['MON', 'WED', 'FRI'] }),
        booking(id('a200', 8), 'atlas', 'ines', PROJECT_LEAD, { from: 0, dayPart: 'PM', days: ['WED', 'FRI'] }),
        booking(id('a200', 9), 'operations', 'operationsLead', PROJECT_LEAD, { dayPart: 'AM', days: ['WED', 'FRI'] }),
        booking(id('a200', 10), 'operations', 'youssef', 'BACKEND', { dayPart: 'PM', days: ['WED', 'FRI'] }),
        booking(id('a200', 11), 'operations', 'emma', 'DESIGN', { dayPart: 'AM', days: ['TUE', 'THU'] }),
        booking(id('a200', 12), 'orion', 'sophie', 'DESIGN', { from: -35, to: -24, dayPart: 'AM', days: ['MON', 'WED'] }),
        booking(id('a200', 13), 'integration', 'integrationLead', 'FULL_STACK', { days: ['MON', 'WED', 'FRI'] }),
        booking(id('a200', 14), 'operations', 'hanne', PROJECT_LEAD, { from: 0, dayPart: 'PM', days: ['MON', 'THU'] }),
        booking(id('a200', 15), 'customer', 'ben', 'FRONTEND', { dayPart: 'AM', days: ['TUE', 'THU'] }),
        booking(id('a200', 16), 'atlas', 'ben', 'FRONTEND', { from: -14, to: 11, dayPart: 'PM', days: ['MON'], endedAt: -4 }),
        booking(id('a200', 17), 'customer', 'sophie', 'DESIGN', { dayPart: 'AM', days: ['MON', 'WED'] }),
        booking(id('a200', 18), 'delivery', 'youssef', 'BACKEND', { dayPart: 'AM', days: ['WED', 'FRI'] }),
        booking(id('a200', 19), 'platform', 'platformLead', 'BACKEND', { days: ['TUE', 'THU'] }),
        booking(id('a200', 20), 'nova', 'ben', 'FRONTEND', { from: 7, dayPart: 'PM', days: ['MON', 'WED'] }),
        booking(id('a200', 21), 'platform', 'admin', PROJECT_LEAD, { dayPart: 'PM', days: ['MON', 'WED'] }),
        booking(id('a200', 22), 'atlas', 'alice', 'DESIGN', { dayPart: 'AM', days: ['WED', 'FRI'] }),
        booking(id('a200', 23), 'delivery', 'bob', 'BACKEND', { dayPart: 'AM', days: ['MON', 'WED', 'FRI'] }),
        booking(id('a200', 24), 'operations', 'carol', PROJECT_LEAD, { dayPart: 'AM', days: ['TUE', 'THU'] }),
        booking(id('a200', 25), 'operations', 'dave', 'BACKEND', { dayPart: 'AM', days: ['MON', 'THU'] }),
        booking(id('a200', 26), 'orion', 'noa', 'DESIGN', { from: -35, to: -17, dayPart: 'PM', days: ['TUE', 'THU'] })
    ].filter((row) => row.selectedDates.length);
}

function createAbsences(date, today) {
    function absence(ID, person, type_code, status_code, startDate, endDate, options = {}) {
        const { startPart = 'FULL', endPart = 'FULL', comment = null,
            knownUntil = null, registeredBy_ID = null, openEnded = false } = options;
        const notice = ['VACATION', 'EDUCATION'].includes(type_code) ? 7 : 0;
        const requestDate = new Date(startDate + 'T00:00:00Z');
        requestDate.setUTCDate(requestDate.getUTCDate() - notice);
        const submitted = [iso(requestDate), today].sort()[0];
        const decided = ['APPROVED', 'REJECTED'].includes(status_code);
        const decisionDate = new Date(submitted + 'T00:00:00Z');
        decisionDate.setUTCDate(decisionDate.getUTCDate() + 1);
        const changed = decided ? [iso(decisionDate), today].sort()[0] : submitted;
        return {
            ID, employee_ID: people[person], type_code, status_code, startDate, endDate,
            startDayPart_code: startPart, endDayPart_code: endPart, comment, knownUntil, registeredBy_ID, openEnded,
            createdAt: submitted + 'T09:00:00Z', modifiedAt: changed + 'T09:00:00Z',
            createdBy: registeredBy_ID ? localLead : 'demo@teamapp.local',
            modifiedBy: decided ? localHR : registeredBy_ID ? localLead : 'demo@teamapp.local'
        };
    }
    const lastWorkday = previousWorkday(today);
    return [
        absence(id('a000', 1), 'sam', 'VACATION', 'APPROVED', date(0), date(0), { endPart: 'AM', comment: 'Personal time' }),
        absence(id('a000', 2), 'sam', 'EDUCATION', 'PENDING', date(4), date(4), { endPart: 'AM', comment: 'Accessibility workshop' }),
        absence(id('a000', 3), 'sam', 'VACATION', 'APPROVED', date(-7), date(-6), { startPart: 'PM' }),
        absence(id('a000', 4), 'sam', 'VACATION', 'REJECTED', date(-25), date(-24)),
        absence(id('a000', 5), 'lena', 'VACATION', 'PENDING', date(10), date(11)),
        absence(id('a000', 6), 'platformLead', 'EDUCATION', 'APPROVED', date(4), date(4), { endPart: 'AM' }),
        absence(id('a000', 7), 'integrationLead', 'VACATION', 'APPROVED', date(2), date(2), { startPart: 'PM' }),
        absence(id('a000', 8), 'operationsLead', 'VACATION', 'PENDING', date(11), date(11)),
        absence(id('a000', 9), 'sam', 'SICK', 'DRAFT', date(-10), date(-10)),
        absence(id('a000', 10), 'maarten', 'VACATION', 'PENDING', date(4), date(4), { startPart: 'PM' }),
        absence(id('a000', 11), 'ben', 'VACATION', 'APPROVED', date(1), date(1), { endPart: 'AM' }),
        absence(id('f200', 1), 'sam', 'VACATION', 'APPROVED', date(15), date(16)),
        absence(id('f200', 2), 'maarten', 'SICK', 'APPROVED', date(2), date(2), { startPart: 'PM' }),
        absence(id('f200', 3), 'sophie', 'EDUCATION', 'PENDING', date(3), date(3), { startPart: 'PM', comment: 'Design workshop' }),
        absence(id('f200', 4), 'lars', 'VACATION', 'APPROVED', date(1), date(1), { endPart: 'AM' }),
        absence(id('f200', 5), 'youssef', 'VACATION', 'APPROVED', date(4), date(4), { endPart: 'AM' }),
        absence(id('f200', 6), 'ines', null, 'INCOMPLETE', lastWorkday, null,
            { knownUntil: lastWorkday, registeredBy_ID: people.lena, openEnded: true }),
        absence(id('f200', 7), 'sam', null, 'INCOMPLETE', date(-3), date(-3),
            { knownUntil: date(-3), startPart: 'PM', registeredBy_ID: people.lena }),
        absence(id('f200', 8), 'hanne', 'VACATION', 'APPROVED', date(-4), date(-4)),
        absence(id('f200', 9), 'hanne', 'EDUCATION', 'PENDING', date(10), date(10), { startPart: 'PM' }),
        absence(id('f200', 10), 'emma', 'EDUCATION', 'PENDING', date(2), date(2), { endPart: 'AM' }),
        absence(id('f200', 11), 'lena', 'VACATION', 'APPROVED', date(-12), date(-12), { endPart: 'AM' }),
        absence(id('f200', 12), 'lars', 'VACATION', 'APPROVED', date(31), date(32)),
        absence(id('f200', 13), 'alice', 'EDUCATION', 'APPROVED', date(37), date(37), { endPart: 'AM' }),
        absence(id('f200', 14), 'lena', 'VACATION', 'APPROVED', date(49), date(53)),
        absence(id('f200', 15), 'emma', 'EDUCATION', 'PENDING', date(57), date(57), { endPart: 'AM' }),
        absence(id('f200', 16), 'youssef', 'VACATION', 'APPROVED', date(64), date(65)),
        absence(id('f200', 17), 'maarten', 'VACATION', 'PENDING', date(72), date(73)),
        absence(id('f200', 18), 'dave', 'VACATION', 'APPROVED', date(77), date(78)),
        absence(id('f200', 19), 'sam', 'VACATION', 'APPROVED', date(7), date(7), { endPart: 'AM' }),
        absence(id('f200', 20), 'sam', 'EDUCATION', 'PENDING', date(11), date(11),
            { endPart: 'AM', comment: 'Component testing workshop' }),
        absence(id('f200', 21), 'sam', 'ADV', 'APPROVED', date(45), date(45), { startPart: 'PM' }),
        absence(id('f200', 22), 'sam', 'VACATION', 'PENDING', date(73), date(74)),
        absence(id('f200', 23), 'platformLead', 'VACATION', 'APPROVED', date(21), date(22)),
        absence(id('f200', 24), 'integrationLead', 'EDUCATION', 'PENDING', date(35), date(35), { startPart: 'PM' }),
        absence(id('f200', 25), 'ben', 'ADV', 'APPROVED', date(51), date(51), { startPart: 'PM' }),
        absence(id('f200', 26), 'admin', 'VACATION', 'APPROVED', date(56), date(58)),
        absence(id('f200', 27), 'bob', 'SICK', 'APPROVED', lastWorkday, lastWorkday),
        absence(id('f200', 28), 'bob', 'VACATION', 'PENDING', date(70), date(71)),
        absence(id('f200', 29), 'carol', 'ADV', 'APPROVED', date(80), date(80), { endPart: 'AM' }),
        absence(id('f200', 30), 'sophie', 'VACATION', 'APPROVED', date(35), date(39)),
        absence(id('f200', 31), 'ines', 'EDUCATION', 'PENDING', date(79), date(79),
            { startPart: 'PM', comment: 'Project coordination training' }),
        // demo data: "Change pending" voor Sam (employee@teamapp.local). Zelfde model als requestAbsenceChange:
        // status blijft APPROVED, changeKind = MODIFY en de gevraagde periode staat in de requested*-velden.
        // 1) Goedgekeurde verlofperiode, gevraagd om de datums te verschuiven
        {
            ...absence(id('f200', 32), 'sam', 'VACATION', 'APPROVED', date(22), date(23), { comment: 'Family visit' }),
            changeKind: 'MODIFY', requestedStartDate: date(24), requestedEndDate: date(25),
            requestedStartDayPart: 'FULL', requestedEndDayPart: 'FULL'
        },
        // 2) Goedgekeurde volledige dag, gevraagd om er een halve dag (voormiddag) van te maken
        {
            ...absence(id('f200', 33), 'sam', 'ADV', 'APPROVED', date(30), date(30)),
            changeKind: 'MODIFY', requestedStartDate: date(30), requestedEndDate: date(30),
            requestedStartDayPart: 'FULL', requestedEndDayPart: 'AM'
        }
    ];
}

export async function seedDevelopmentData(referenceDate = new Date()) {
    const today = iso(referenceDate);
    const monday = new Date(today + 'T00:00:00Z');
    monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
    const year = referenceDate.getUTCFullYear();
    const month = referenceDate.getUTCMonth() + 3;
    const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const end = Date.UTC(year, month, Math.min(referenceDate.getUTCDate(), lastDay));
    const horizonEnd = (end - monday.getTime()) / 86400000;
    const date = (offset) => {
        const result = new Date(monday);
        result.setUTCDate(result.getUTCDate() + offset);
        return iso(result);
    };
    const { Departments, Employees, Teams, TeamAssignments, Absences, EmployeeProjectRoles, ProjectRequirements, OfficeClosures } =
        cds.entities('teamapp');
    const requirements = Object.entries(projects).flatMap(([projectKey, { ID, roles, projectType }]) => roles.map(
        ([role, amount, notes]) => ({
            projectKey, project_ID: ID, projectRole_code: role, notes,
            estimatedHours: projectType === FIXED_PRICE ? amount : null,
            daysPerWeek: projectType === TIME_AND_MATERIAL ? amount : null
        })
    ));
    const projectDates = ({ status, startOffset, endOffset }) => ({
        startDate: date(startOffset),
        endDate: endOffset == null ? null : date((status === 'CLOSED' ? 0 : horizonEnd) + endOffset)
    });
    const leadRequirementRows = Object.values(projects).flatMap((project, index) => {
        if (project.roles.some(([role]) => role === PROJECT_LEAD)) return [];
        const { startDate, endDate } = projectDates(project);
        return {
            ID: id('d400', index + 1), project_ID: project.ID, projectRole_code: PROJECT_LEAD,
            ...projectLeadEstimate(project.projectType, startDate, endDate)
        };
    });
    const requirementIds = new Map();
    const requirementRows = requirements.map(({ projectKey, ...values }, index) => {
        const ID = id('d300', index + 1);
        requirementIds.set(projectKey + ':' + values.projectRole_code, ID);
        return { ID, ...values };
    });
    const roleLinks = Object.entries(qualifications).flatMap(([person, roles]) =>
        Object.entries(roles).map(([role, seniority]) => ({
            employee_ID: people[person], projectRole_code: role, seniority_code: seniority
        }))).map((row, index) => ({ ID: id('e300', index + 1), ...row }));
    const absences = createAbsences(date, today);

    await cds.db.tx(async (tx) => {
        const closures = new Set((await tx.run(SELECT.from(OfficeClosures).columns('date'))).map((row) => row.date));
        const assignments = createSchedule(date, horizonEnd, requirementIds, absences, closures);
        const hoursByRequirement = new Map();
        for (const { requirement_ID, selectedDates, hoursPerDay } of assignments) {
            const hours = selectedDates.length * hoursPerDay;
            hoursByRequirement.set(requirement_ID, (hoursByRequirement.get(requirement_ID) || 0) + hours);
        }
        await tx.run(UPSERT.into(Departments).entries(Object.values(departments)));
        await tx.run(UPSERT.into(Employees).entries(employees));
        await tx.run(UPSERT.into(Teams).entries(Object.values(projects).map(({ startOffset, endOffset, roles, ...project }) => ({
            ...project, ...projectDates({ status: project.status, startOffset, endOffset })
        }))));
        await tx.run(UPSERT.into(EmployeeProjectRoles).entries(roleLinks));
        await tx.run(UPSERT.into(ProjectRequirements).entries(requirementRows.map((row) => row.estimatedHours == null ? row : ({
            ...row, estimatedHours: Math.max(row.estimatedHours, Math.ceil((hoursByRequirement.get(row.ID) || 0) * 1.15 / 8) * 8)
        }))));
        await tx.run(UPSERT.into(ProjectRequirements).entries(leadRequirementRows));
        await tx.run(UPSERT.into(TeamAssignments).entries(assignments));
        await tx.run(UPSERT.into(Absences).entries(absences));
    });
}
