import cds from '@sap/cds';
import { todayIso } from './lib/incomplete-absence.js';
import { FIXED_PRICE, PROJECT_LEAD, TIME_AND_MATERIAL, assignedDays, assignedHours, bookedDates, hoursOn, previewAssignment,
    projectLeadEstimate, projectQualifications, projectRoleProfile, qualifies, validPeriod, validateAssignment,
    validateBookedSchedule } from './lib/project-planning.js';
import { WEEKDAY_FLAGS, assignmentHalves, dayPartOn, effectiveSelectedDates } from './lib/team-planning.js';
import { configuredClosures, WorkCalendarService } from './lib/workdays.js';

const projectStatuses = ['PLANNED', 'ACTIVE', 'CLOSED'];
const calendarHours = { FULL: 8, AM: 4, PM: 4 };
const employeeName = (firstName, lastName) => [firstName, lastName].filter(Boolean).join(' ');
// Dagen die meetellen: geboekte werkdagen vóór endedAt (zelfde regel als Assigned en de uren in Staffing)
const countedDates = (booking) => bookedDates(booking).filter((date) => !booking.endedAt || date < booking.endedAt);
const dayBefore = (date) => {
    const day = new Date(date + 'T00:00:00Z');
    day.setUTCDate(day.getUTCDate() - 1);
    return day.toISOString().slice(0, 10);
};
const validRoles = async (ProjectRoles, codes) => !codes.length
    || (await SELECT.from(ProjectRoles).columns('code').where({ code: { in: codes } })).length === codes.length;

function assignmentEntry(projectID, data) {
    const { requirementID, employeeID, startDate, endDate, dayPart, hoursPerDay, selectedDates } = data;
    const weekdays = selectedDates && new Set(selectedDates.map((date) => new Date(date + 'T00:00:00Z').getUTCDay()));
    return {
        ID: cds.utils.uuid(), team_ID: projectID, requirement_ID: requirementID, employee_ID: employeeID,
        startDate, endDate, dayPart, hoursPerDay, selectedDates,
        ...Object.fromEntries(WEEKDAY_FLAGS.map((day, i) => [day, !weekdays || weekdays.has(i + 1)]))
    };
}

export default class ProjectService extends WorkCalendarService {
    init() {
        const db = cds.entities('teamapp');
        const { Teams, ProjectRequirements, ProjectRoles, EmployeeProjectRoles, TeamAssignments, Employees } = db;

        // ---------- Project lead ----------
        // Leadperiode = toewijzing op de Project lead-requirement zonder uren (hoursPerDay leeg). Enkel
        // handOverProjectLead en het aanmaken van een project met een lead maken er een. De lead boekt zijn
        // eigen uren op dezelfde requirement (met uren); die boekingen bepalen niet wie de lead is.
        //
        // Regel "huidige project lead": de leadperiode met de laatste startdatum die al begonnen is
        // (startDate <= vandaag) en niet beëindigd is (endedAt leeg of later dan vandaag).
        // Teams.owner_ID volgt die medewerker, want toegang hangt aan owner_ID. Een overdracht met een startdatum
        // in de toekomst wordt pas op die dag owner: daarom berekent elke lees- en schrijfactie op projecten
        // owner_ID opnieuw (syncProjectOwners). Geen huidige lead → owner_ID blijft, zodat het project bereikbaar blijft.
        const leadRequirementIDs = async (projectIDs) => (await SELECT.from(ProjectRequirements).columns('ID')
            .where({ projectRole_code: PROJECT_LEAD, ...(projectIDs && { project_ID: { in: projectIDs } }) }))
            .map(({ ID }) => ID);
        const isLeadPeriod = (row, leadRequirements) => leadRequirements.includes(row.requirement_ID) && row.hoursPerDay == null;
        const isLeadOn = (period, date) => period.startDate <= date && (!period.endedAt || period.endedAt > date);

        const syncProjectOwners = async (projectIDs) => {
            const requirementIDs = await leadRequirementIDs(projectIDs);
            if (!requirementIDs.length) return;
            const today = todayIso();
            const periods = await SELECT.from(TeamAssignments).columns('team_ID', 'employee_ID', 'startDate', 'endedAt')
                .where({ requirement_ID: { in: requirementIDs } }).and`hoursPerDay is null`.orderBy('startDate', 'createdAt');
            // Gesorteerd op startDate: de laatst begonnen periode per project wint
            const current = new Map(periods.filter((period) => isLeadOn(period, today))
                .map((period) => [period.team_ID, period.employee_ID]));
            if (!current.size) return;
            const teams = await SELECT.from(Teams).columns('ID', 'owner_ID').where({ ID: { in: [...current.keys()] } });
            for (const { ID, owner_ID } of teams) {
                if (owner_ID !== current.get(ID)) await UPDATE(Teams, ID).with({ owner_ID: current.get(ID) });
            }
        };

        // Elk project heeft één Project lead-requirement; ontbreekt hij (bv. ouder project), dan wordt hij toegevoegd
        const ensureLeadRequirement = async ({ ID, projectType, startDate, endDate }) => {
            const existing = await SELECT.one.from(ProjectRequirements).columns('ID')
                .where({ project_ID: ID, projectRole_code: PROJECT_LEAD });
            if (existing) return existing.ID;
            const requirementID = cds.utils.uuid();
            await INSERT.into(ProjectRequirements).entries({
                ID: requirementID, project_ID: ID, projectRole_code: PROJECT_LEAD,
                ...projectLeadEstimate(projectType ?? FIXED_PRICE, startDate, endDate)
            });
            return requirementID;
        };

        // Overdracht: maar één huidige lead. Toewijzingen van andere medewerkers op deze requirement stoppen vanaf
        // startDate (endedAt = startDate, dus hun laatste dag is de dag ervoor). Niets wordt gewist: hun boekingen
        // en uren vóór die dag blijven tellen in Assigned.
        const startLeadPeriod = async (projectID, requirementID, employeeID, startDate) => {
            const outgoing = await SELECT.from(TeamAssignments).columns('employee_ID').where`requirement_ID = ${requirementID}
                and employee_ID != ${employeeID} and hoursPerDay is null and (endedAt is null or endedAt > ${startDate})`;
            const outgoingIDs = [...new Set(outgoing.map(row => row.employee_ID))];
            if (outgoingIDs.length) {
                await UPDATE(TeamAssignments).set({ endedAt: startDate })
                    .where({ requirement_ID: requirementID, employee_ID: { in: outgoingIDs } })
                    .and`(endedAt is null or endedAt > ${startDate}) and (endDate >= ${startDate} or hoursPerDay is null)`;
            }
            const ID = cds.utils.uuid();
            await INSERT.into(TeamAssignments).entries({
                ID, team_ID: projectID, requirement_ID: requirementID, employee_ID: employeeID,
                startDate, endDate: startDate, dayPart: 'FULL', hoursPerDay: null,
                ...Object.fromEntries(WEEKDAY_FLAGS.map((day) => [day, false]))
            });
            await syncProjectOwners([projectID]);
            return ID;
        };

        // Projecten waar deze gebruiker een toewijzing op de Project lead-requirement heeft of had (alleen-lezen)
        const leadHistoryProjectIDs = async (userId) => {
            const employee = await SELECT.one.from(Employees).columns('ID').where({ userId });
            const requirementIDs = employee ? await leadRequirementIDs() : [];
            if (!requirementIDs.length) return [];
            const rows = await SELECT.from(TeamAssignments).columns('team_ID')
                .where({ employee_ID: employee.ID, requirement_ID: { in: requirementIDs }, hoursPerDay: null })
                .and`(endedAt is null or endedAt > startDate)`;
            return [...new Set(rows.map(({ team_ID }) => team_ID))];
        };

        // Leesregel LeadEmployee (vroeger @restrict where 'ownerUserId = $user.id'): eigen projecten (owner)
        // plus projecten waar hij lead was. Enkel lezen: bewerken en boeken controleren verder owner_ID.
        this.before('READ', 'Projects', async (req) => {
            await syncProjectOwners();
            if (req.user.is('HR')) return;
            const formerIDs = await leadHistoryProjectIDs(req.user.id);
            req.query.where(formerIDs.length
                ? { ownerUserId: req.user.id, or: { ID: { in: formerIDs } } }
                : { ownerUserId: req.user.id });
        });

        this.on('nonWorkingDates', req => {
            const { startDate, endDate } = req.data;
            if (!validPeriod(startDate, endDate)) return req.reject(400, 'Choose a valid period.');
            return configuredClosures(startDate, endDate);
        });

        this.on('projectPlan', async (req) => {
            if (req.data.projectID) await syncProjectOwners([req.data.projectID]);
            const project = await SELECT.one.from(Teams)
                .columns('ID', 'name', 'description', 'startDate', 'endDate', 'status', 'projectType', 'modifiedAt',
                    'owner_ID as ownerID', 'owner.userId as ownerUserId', 'owner.firstName as ownerFirstName',
                    'owner.lastName as ownerLastName', 'owner.active as ownerActive', 'owner.role.code as ownerRoleCode')
                .where({ ID: req.data.projectID });
            const isOwner = project?.ownerUserId === req.user.id;
            // Vroegere leads mogen het project lezen (canEdit = false)
            if (!project || (!req.user.is('HR') && !isOwner
                && !(await leadHistoryProjectIDs(req.user.id)).includes(project.ID))) {
                return req.reject(404, 'Project not found.');
            }
            const { ownerFirstName, ownerLastName, ownerUserId, ownerActive, ownerRoleCode, ...info } = project;
            const requirements = await SELECT.from(ProjectRequirements)
                .columns('ID', 'projectRole_code as roleCode', 'projectRole.name as roleName', 'estimatedHours', 'daysPerWeek', 'notes')
                .where({ project_ID: project.ID }).orderBy('roleName');
            const assignments = await SELECT.from(TeamAssignments)
                .columns('ID', 'employee_ID', 'requirement_ID', 'startDate', 'endDate', 'dayPart', 'dayOverrides', 'hoursPerDay', 'endedAt', 'selectedDates',
                    ...WEEKDAY_FLAGS, 'employee.firstName as firstName', 'employee.lastName as lastName')
                .where({ team_ID: project.ID }).orderBy('startDate', 'firstName');
            const totals = new Map();
            const roles = new Map(requirements.map((requirement) => [requirement.ID, requirement]));
            const profiles = await projectQualifications(db, [...new Set(assignments.map(row => row.employee_ID))]);
            const today = todayIso();
            const isTimeAndMaterial = info.projectType === TIME_AND_MATERIAL;
            // Leadperiodes staan in leadHistory, niet bij de boekingen (ze hebben geen uren)
            const leadRequirements = requirements.filter(({ roleCode }) => roleCode === PROJECT_LEAD).map(({ ID }) => ID);
            const periods = assignments.filter((row) => isLeadPeriod(row, leadRequirements))
                .filter(({ startDate, endedAt }) => !endedAt || endedAt > startDate); // geannuleerde overdracht niet tonen
            const currentPeriod = periods.filter((period) => isLeadOn(period, today))
                .sort((a, b) => a.startDate.localeCompare(b.startDate)).at(-1);
            // Uren per lead: zijn boekingen op de Project lead-requirement binnen zijn eigen periode
            // (startdatum t.e.m. einddatum, enkel werkdagen die meetellen)
            const leadBookings = assignments.filter((row) => leadRequirements.includes(row.requirement_ID)
                && !isLeadPeriod(row, leadRequirements));
            const workedInPeriod = (employeeID, first, last) => leadBookings.filter((row) => row.employee_ID === employeeID)
                .reduce((total, booking) => {
                    const dates = countedDates(booking).filter((date) => date >= first && (!last || date <= last));
                    return {
                        hours: total.hours + dates.reduce((sum, date) => sum + hoursOn(booking, date), 0),
                        days: total.days + dates.reduce((sum, date) => sum + assignmentHalves(dayPartOn(booking, date)).length / 2, 0)
                    };
                }, { hours: 0, days: 0 });
            // Volgorde: huidige lead, geplande lead, daarna vroegere leads (nieuwste eerst)
            const stateOrder = { CURRENT: 0, UPCOMING: 1, FORMER: 2 };
            const leadHistory = periods.map((period) => {
                const endDate = period.endedAt ? dayBefore(period.endedAt) : null;
                const worked = workedInPeriod(period.employee_ID, period.startDate, endDate);
                return {
                    employeeName: employeeName(period.firstName, period.lastName), startDate: period.startDate, endDate,
                    state: period === currentPeriod ? 'CURRENT' : period.startDate > today ? 'UPCOMING' : 'FORMER',
                    hours: Math.round(worked.hours * 100) / 100, days: worked.days
                };
            }).sort((a, b) => stateOrder[a.state] - stateOrder[b.state] || b.startDate.localeCompare(a.startDate));
            const staffing = assignments.filter((row) => !isLeadPeriod(row, leadRequirements)).map((assignment) => {
                const { ID, employee_ID, requirement_ID, firstName, lastName, startDate, endDate, dayPart, hoursPerDay, endedAt } = assignment;
                const role = roles.get(requirement_ID);
                const profile = role && projectRoleProfile(profiles.get(employee_ID) || [], role.roleCode);
                const plannedHours = isTimeAndMaterial || hoursPerDay == null ? null : assignedHours(assignment);
                // Beëindigd: de periode toont enkel de dagen die meetellen; geboekte dagen vanaf endedAt
                // blijven bestaan, tellen niet mee en worden apart (grijs) getoond
                const booked = endedAt ? bookedDates(assignment) : [];
                const counted = booked.filter((date) => date < endedAt);
                const skipped = booked.filter((date) => date >= endedAt);
                if (requirement_ID && plannedHours != null) {
                    totals.set(requirement_ID, (totals.get(requirement_ID) || 0) + Math.round(plannedHours * 100));
                }
                return {
                    ID, startDate, endDate, endedAt, plannedHours, dayPart: dayPart || 'FULL',
                    hoursPerDay: isTimeAndMaterial ? null : hoursPerDay,
                    plannedDays: isTimeAndMaterial ? assignedDays(assignment) : null,
                    selectedDates: effectiveSelectedDates(assignment),
                    // Dagdelen die voorkomen (één toewijzing kan per dag een ander dagdeel hebben)
                    dayParts: assignment.dayOverrides?.length
                        ? [...new Set(countedDates(assignment).map((date) => dayPartOn(assignment, date)))]
                        : [dayPart || 'FULL'],
                    employeeName: employeeName(firstName, lastName),
                    roleName: role?.roleName, seniorityName: profile?.seniorityName,
                    qualificationRoleName: profile?.roleCode !== role?.roleCode ? profile?.roleName : null,
                    canEnd: !endedAt && endDate >= today,
                    workedStartDate: endedAt ? counted[0] ?? null : startDate,
                    workedEndDate: endedAt ? counted.at(-1) ?? null : endDate,
                    skippedDays: skipped.length, skippedStartDate: skipped[0] ?? null, skippedEndDate: skipped.at(-1) ?? null,
                    afterHandover: role?.roleCode === PROJECT_LEAD
                };
            });
            return {
                project: {
                    ...info, projectType: info.projectType ?? FIXED_PRICE, ownerName: employeeName(ownerFirstName, ownerLastName),
                    ownerActive, ownerRoleCode,
                    canEdit: req.user.is('HR') || (isOwner && ownerActive !== false && ownerRoleCode === 'LEAD'),
                    // Owner gedeactiveerd of geen Lead meer: owner_ID blijft, HR krijgt een waarschuwing
                    leadActive: !info.ownerID || (ownerActive !== false && ownerRoleCode === 'LEAD')
                },
                requirements: requirements.map((row) => ({
                    ...row, allocatedHours: isTimeAndMaterial ? null : (totals.get(row.ID) || 0) / 100
                })),
                assignments: staffing,
                leadHistory
            };
        });

        const activeEmployees = () => SELECT.from(Employees).columns('ID', 'firstName', 'lastName', 'role_code')
            .where`active = true or active is null`.orderBy('firstName', 'lastName');

        this.on('planningEmployees', async () => {
            const employees = await activeEmployees();
            const profiles = await projectQualifications(db, employees.map(employee => employee.ID));
            return employees.map((employee) => {
                const qualifications = profiles.get(employee.ID) || [];
                return {
                    ID: employee.ID, name: employeeName(employee.firstName, employee.lastName),
                    accessRole: employee.role_code, roles: qualifications.map(role => role.roleCode), qualifications
                };
            });
        });

        this.on('saveProject', async (req) => {
            const { projectID, name, description, startDate, endDate, status, ownerID, modifiedAt, requirements: requested } = req.data;
            let existing = projectID ? await SELECT.one.from(Teams, projectID).forUpdate() : null;
            if (projectID && !existing) return req.reject(404, 'Project not found.');
            if (existing) {
                await syncProjectOwners([projectID]);
                existing = await SELECT.one.from(Teams, projectID);
            }
            // Zonder ownerID blijft de huidige owner (de lead verandert via de Project lead-rij)
            let owner = ownerID ?? existing?.owner_ID ?? null;
            if (!req.user.is('HR')) {
                const lead = await SELECT.one.from(Employees).columns('ID', 'active', 'role_code').where({ userId: req.user.id }).forUpdate();
                if (!lead || lead.active === false || lead.role_code !== 'LEAD' || (existing && existing.owner_ID !== lead.ID)) {
                    return req.reject(404, 'Project not found.');
                }
                owner = lead.ID;
            }
            // Gesloten project = alleen-lezen, tenzij dezelfde aanvraag de status naar Planned/Active zet (heropenen).
            // Dan worden de nieuwe status en de andere wijzigingen samen bewaard.
            if (existing?.status === 'CLOSED' && status === 'CLOSED') return req.reject(409, 'PROJECT_CLOSED');
            if (!existing && status === 'CLOSED' && requested?.some((row) => row?.roleCode !== PROJECT_LEAD)) {
                return req.reject(409, 'PROJECT_CLOSED_REQUIREMENTS');
            }
            const currentType = existing?.projectType ?? FIXED_PRICE;
            const projectType = req.data.projectType ?? currentType;
            const isTimeAndMaterial = projectType === TIME_AND_MATERIAL;
            // Project lead-rij zonder schatting → standaard 1 dag per week; een nieuw gesloten project krijgt er geen
            const requirements = Array.isArray(requested) ? requested
                .filter((row) => existing || status !== 'CLOSED' || row?.roleCode !== PROJECT_LEAD)
                .map((row) => row?.roleCode === PROJECT_LEAD && row.estimatedHours == null && row.daysPerWeek == null
                    ? { ...row, ...projectLeadEstimate(projectType, startDate, endDate) } : row)
                : requested;
            if (![FIXED_PRICE, TIME_AND_MATERIAL].includes(projectType)) return req.reject(400, 'Choose a project type.');
            if (existing && projectType !== currentType) return req.reject(409, 'The project type is set when the project is created.');
            if (!name?.trim() || !validPeriod(startDate, isTimeAndMaterial ? (endDate ?? startDate) : endDate) || !projectStatuses.includes(status)
                || !Array.isArray(requirements)) {
                return req.reject(400, 'Enter a name, valid project dates, a status, and the required roles.');
            }
            const roleCodes = requirements.map((row) => row?.roleCode);
            if (new Set(roleCodes).size !== roleCodes.length || requirements.some((row) => {
                const amount = Number(isTimeAndMaterial ? row?.daysPerWeek : row?.estimatedHours);
                return !row?.roleCode || !Number.isFinite(amount) || amount <= 0
                    || (isTimeAndMaterial ? row.estimatedHours != null : row.daysPerWeek != null);
            })
                || !await validRoles(ProjectRoles, roleCodes)) {
                return req.reject(400, isTimeAndMaterial
                    ? 'Choose a different role for each requirement and enter a positive number of days per week.'
                    : 'Choose a different role for each requirement and enter positive estimated hours.');
            }

            if (req.user.is('HR') && ownerID && ownerID !== existing?.owner_ID) {
                const selected = await SELECT.one.from(Employees, ownerID).columns('active', 'role_code').forUpdate();
                if (!selected || selected.active === false || selected.role_code !== 'LEAD') {
                    return req.reject(400, 'Choose an active Lead Employee as the project lead.');
                }
            }
            if (existing && (!modifiedAt || Date.parse(modifiedAt) !== Date.parse(existing.modifiedAt))) {
                return req.reject(409, 'This project changed. Reopen it before saving.');
            }
            const ID = projectID || cds.utils.uuid();
            const saved = existing ? await SELECT.from(ProjectRequirements).where({ project_ID: ID }) : [];
            const savedByRole = new Map(saved.map((row) => [row.projectRole_code, row]));
            // De Project lead-requirement wordt nooit verwijderd (elk project heeft er één)
            const removed = saved.filter((row) => row.projectRole_code !== PROJECT_LEAD && !roleCodes.includes(row.projectRole_code))
                .map((row) => row.ID);
            if (saved.length) {
                const bookings = await SELECT.from(TeamAssignments).where({ requirement_ID: { in: saved.map((row) => row.ID) } });
                if (bookings.some((booking) => removed.includes(booking.requirement_ID))) {
                    return req.reject(409, 'Keep requirements that have assignment history.');
                }
                // Leadperiodes hebben geen werkdagen: ze tellen niet mee voor projectdatums of afsluiten
                const leadRequirements = saved.filter((row) => row.projectRole_code === PROJECT_LEAD).map((row) => row.ID);
                validateBookedSchedule(req, bookings.filter((booking) => !isLeadPeriod(booking, leadRequirements)),
                    { startDate, endDate, status, projectType });
            }

            const fields = { name: name.trim(), description: description?.trim(), startDate, endDate: endDate ?? null,
                status, projectType, owner_ID: owner };
            if (existing) await UPDATE(Teams, ID).with(fields);
            else await INSERT.into(Teams).entries({ ID, ...fields });
            if (removed.length) await DELETE.from(ProjectRequirements).where({ ID: { in: removed } });
            for (const requirement of requirements) {
                const values = { estimatedHours: requirement.estimatedHours ?? null, daysPerWeek: requirement.daysPerWeek ?? null,
                    notes: requirement.notes?.trim() };
                const previous = savedByRole.get(requirement.roleCode);
                if (previous) await UPDATE(ProjectRequirements, previous.ID).with(values);
                else await INSERT.into(ProjectRequirements).entries({
                    ...values, project_ID: ID, projectRole_code: requirement.roleCode
                });
            }
            if (status !== 'CLOSED') {
                const leadRequirementID = await ensureLeadRequirement({ ID, projectType, startDate, endDate });
                // Nieuwe owner (project aangemaakt met een lead, of HR zet een andere owner via de API) → leadperiode,
                // zodat owner_ID en de Project lead-rij gelijk blijven
                if (owner && owner !== existing?.owner_ID) {
                    await startLeadPeriod(ID, leadRequirementID, owner, existing ? todayIso() : startDate);
                }
            }
            return ID;
        });

        const loadStaffingProject = async (req, projectID, lock) => {
            const query = SELECT.one.from(Teams, projectID);
            if (lock) await SELECT.one.from(Teams, projectID).columns('ID').forUpdate();
            await syncProjectOwners([projectID]);
            const project = await query;
            if (!project) req.reject(404, 'Project not found.');
            if (!req.user.is('HR')) {
                const owner = await SELECT.one.from(Employees).columns('userId', 'active', 'role_code').where({ ID: project.owner_ID });
                if (!owner || owner.userId !== req.user.id || owner.active === false || owner.role_code !== 'LEAD') {
                    req.reject(404, 'Project not found.');
                }
            }
            return project;
        };

        const loadRequirementProject = async (req, lock) => {
            const { requirementID } = req.data;
            if (!requirementID) req.reject(400, 'Choose a requirement.');
            let requirement = await SELECT.one.from(ProjectRequirements, requirementID);
            if (!requirement) req.reject(404, 'Requirement not found.');
            const project = await loadStaffingProject(req, requirement.project_ID, lock);
            if (lock) {
                requirement = await SELECT.one.from(ProjectRequirements, requirementID);
                if (!requirement) req.reject(404, 'Requirement not found.');
            }
            return { requirement, project };
        };

        this.on('staffingCandidates', async (req) => {
            const { requirement, project } = await loadRequirementProject(req, false);
            // Project lead-rij: enkel de huidige lead boekt er (eigen uren); overdragen gaat via handOverProjectLead
            if (requirement.projectRole_code === PROJECT_LEAD) {
                const lead = project.owner_ID && await SELECT.one.from(Employees, project.owner_ID)
                    .columns('ID', 'firstName', 'lastName', 'active', 'role_code');
                if (!lead || lead.active === false || lead.role_code !== 'LEAD') return [];
                const role = await SELECT.one.from(ProjectRoles, PROJECT_LEAD).columns('name');
                return [{ ID: lead.ID, name: employeeName(lead.firstName, lead.lastName),
                    qualification: { roleCode: PROJECT_LEAD, roleName: role?.name } }];
            }
            const employees = await activeEmployees();
            const profiles = await projectQualifications(db, employees.map(employee => employee.ID));
            return employees.flatMap(({ ID, firstName, lastName }) => {
                const qualification = projectRoleProfile(profiles.get(ID) || [], requirement.projectRole_code);
                return qualification ? [{ ID, name: employeeName(firstName, lastName), qualification }] : [];
            });
        });

        const loadCandidateProject = async (req, lock) => {
            const { employeeID } = req.data;
            if (!employeeID) req.reject(400, 'Choose an employee.');
            const { requirement, project } = await loadRequirementProject(req, lock);
            const employeeQuery = SELECT.one.from(Employees, employeeID).columns('ID', 'active', 'role_code');
            const employee = await (lock ? employeeQuery.forUpdate() : employeeQuery);
            if (!employee || employee.active === false) req.reject(404, 'Active employee not found.');
            // Project lead-rij: actieve medewerker met de rol Lead, en enkel de huidige lead (owner) zelf
            if (requirement.projectRole_code === PROJECT_LEAD) {
                if (employee.role_code !== 'LEAD') req.reject(400, 'PROJECT_LEAD_NOT_LEAD');
                if (employeeID !== project.owner_ID) req.reject(409, 'PROJECT_LEAD_OWN_HOURS');
                return project;
            }
            const roles = await SELECT.from(EmployeeProjectRoles).columns('projectRole_code').where({ employee_ID: employeeID });
            if (!qualifies(roles.map((row) => row.projectRole_code), requirement.projectRole_code)) {
                req.reject(400, 'The employee needs the required project role.');
            }
            return project;
        };

        const prepareAssignment = async (req, project, input = req.data) => {
            const { days, data } = validateAssignment(req, project, input);
            const availability = await previewAssignment(db, data, days, project.ID);
            if (availability.duplicate) req.reject(409, 'This person is already assigned to this requirement on a chosen workday.');
            if (availability.conflicts.length && !req.data.acceptConflicts) {
                req.reject(409, 'Availability changed or there are conflicts. Check availability before assigning.');
            }
            return { entry: assignmentEntry(project.ID, data), plannedHours: availability.plannedHours };
        };

        this.on('checkCandidate', async (req) => {
            const project = await loadCandidateProject(req, false);
            const { days, data } = validateAssignment(req, project);
            return previewAssignment(db, data, days, project.ID, req.user.is('HR') ? null : req.user.id);
        });

        this.on('assignEmployee', async (req) => {
            const project = await loadCandidateProject(req, true);
            const { entry } = await prepareAssignment(req, project);
            await INSERT.into(TeamAssignments).entries(entry);
            return entry.ID;
        });

        this.on('assignCalendarDays', async (req) => {
            const { requirementID, employeeID, days } = req.data;
            if (!Array.isArray(days) || !days.length || days.length > 366
                || days.some((day) => !day?.date || !Object.hasOwn(calendarHours, day.dayPart))
                || new Set(days.map(({ date }) => date)).size !== days.length) {
                return req.reject(400, 'Choose one schedule for each selected workday.');
            }
            const project = await loadCandidateProject(req, true);
            const input = { requirementID, employeeID };
            validateAssignment(req, project, {
                ...input, selectedDates: days.map(({ date }) => date), dayPart: 'FULL', hoursPerDay: calendarHours.FULL
            });
            // Eén actieve toewijzing per persoon en requirement, ongeacht rol of dagdeel. Heeft deze persoon er al
            // één (endedAt leeg of later dan vandaag), dan komen de nieuwe dagen daarbij; een dag die er al in staat
            // met een ander dagdeel krijgt het nieuwe dagdeel (dayOverrides), de andere dagen houden het hunne.
            // Dagen die er al met hetzelfde dagdeel in staan, worden niet dubbel geteld. Anders: nieuwe toewijzing.
            const today = todayIso();
            const [target] = await SELECT.from(TeamAssignments).where({
                team_ID: project.ID, requirement_ID: requirementID, employee_ID: employeeID
            }).and`hoursPerDay is not null and (endedAt is null or endedAt > ${today})`.orderBy('createdAt').forUpdate();
            const current = new Map(target ? countedDates(target).map((date) => [date, dayPartOn(target, date)]) : []);
            const changes = days.filter(({ date, dayPart }) => current.get(date) !== dayPart);
            if (target?.endedAt && changes.some(({ date }) => date >= target.endedAt)) {
                return req.reject(409, 'ASSIGNMENT_ENDS_EARLIER');
            }
            // Beschikbaarheid en conflicten per dagdeel. Een dag die al in deze toewijzing staat (ander dagdeel)
            // is een wijziging: de eigen boeking van die dag telt niet als dubbel of als conflict.
            const available = (part) => !part || part === 'AVAILABLE';
            for (const [dayPart, hoursPerDay] of Object.entries(calendarHours)) {
                const selectedDates = changes.filter((day) => day.dayPart === dayPart).map(({ date }) => date);
                if (!selectedDates.length) continue;
                const checked = validateAssignment(req, project, { ...input, selectedDates, dayPart, hoursPerDay });
                const { conflicts } = await previewAssignment(db, checked.data, checked.days, project.ID);
                const ownChange = (day) => current.has(day.date) && day.duplicate && available(day.am) && available(day.pm)
                    && day.projects.length <= 1;
                if (conflicts.some((day) => day.duplicate && !current.has(day.date))) {
                    return req.reject(409, 'This person is already assigned to this requirement on a chosen workday.');
                }
                if (conflicts.some((day) => !ownChange(day)) && !req.data.acceptConflicts) {
                    return req.reject(409, 'Availability changed or there are conflicts. Check availability before assigning.');
                }
            }
            const amount = (row) => (project.projectType === TIME_AND_MATERIAL ? assignedDays(row) : assignedHours(row));
            const parts = new Map(target ? bookedDates(target).map((date) => [date, dayPartOn(target, date)]) : []);
            changes.forEach(({ date, dayPart }) => parts.set(date, dayPart));
            const dates = [...parts.keys()].sort();
            // Standaard dagdeel: dat van de bestaande toewijzing, of het meest gekozen dagdeel bij een nieuwe
            const counts = Object.keys(calendarHours).map((part) => [part, dates.filter((date) => parts.get(date) === part).length]);
            const dayPart = target ? (target.dayPart || 'FULL') : counts.reduce((best, next) => (next[1] > best[1] ? next : best))[0];
            const weekdays = new Set(dates.map((date) => new Date(date + 'T00:00:00Z').getUTCDay()));
            const fields = {
                selectedDates: dates, startDate: dates[0], endDate: dates.at(-1),
                dayOverrides: dates.filter((date) => parts.get(date) !== dayPart).map((date) => ({ date, dayPart: parts.get(date) })),
                ...Object.fromEntries(WEEKDAY_FLAGS.map((day, i) => [day, weekdays.has(i + 1)]))
            };
            let added;
            if (target) {
                added = amount({ ...target, ...fields }) - amount(target);
                if (changes.length) await UPDATE(TeamAssignments, target.ID).with(fields);
            } else {
                const entry = { ...assignmentEntry(project.ID, { ...input, dayPart, hoursPerDay: calendarHours[dayPart], selectedDates: dates }), ...fields };
                added = amount(entry);
                await INSERT.into(TeamAssignments).entries(entry);
            }
            added = Math.round(added * 100) / 100;
            return project.projectType === TIME_AND_MATERIAL ? { plannedDays: added } : { plannedHours: added };
        });

        // Vooraf tonen in het overdrachtsdialoog: geboekte dagen van andere leads vanaf startDate die niet meer tellen
        this.on('leadHandoverImpact', async (req) => {
            const { projectID, employeeID, startDate } = req.data;
            if (!projectID || !validPeriod(startDate, startDate)) return [];
            const requirementIDs = await leadRequirementIDs([projectID]);
            if (!requirementIDs.length) return [];
            const bookings = await SELECT.from(TeamAssignments)
                .columns('employee_ID', 'startDate', 'endDate', 'endedAt', 'selectedDates', ...WEEKDAY_FLAGS,
                    'employee.firstName as firstName', 'employee.lastName as lastName')
                .where({ requirement_ID: { in: requirementIDs } })
                .and`hoursPerDay is not null and endDate >= ${startDate} and (endedAt is null or endedAt > ${startDate})`;
            const byEmployee = new Map();
            for (const booking of bookings.filter((row) => row.employee_ID !== employeeID)) {
                const days = countedDates(booking).filter((date) => date >= startDate).length;
                if (!days) continue;
                const name = employeeName(booking.firstName, booking.lastName);
                byEmployee.set(name, (byEmployee.get(name) || 0) + days);
            }
            return [...byEmployee].map(([name, days]) => ({ employeeName: name, days }));
        });

        this.on('handOverProjectLead', async (req) => {
            const { projectID, employeeID, startDate } = req.data;
            if (!projectID) return req.reject(400, 'Choose a project.');
            const project = await loadStaffingProject(req, projectID, true);
            if (project.status === 'CLOSED') return req.reject(409, 'Closed projects cannot receive assignments.');
            const end = project.projectType === TIME_AND_MATERIAL ? null : project.endDate;
            if (!validPeriod(startDate, startDate) || startDate < todayIso() || (project.startDate && startDate < project.startDate)
                || (end && startDate > end)) {
                return req.reject(400, 'PROJECT_LEAD_START_INVALID');
            }
            const employee = employeeID && await SELECT.one.from(Employees, employeeID).columns('ID', 'active', 'role_code').forUpdate();
            if (!employee || employee.active === false || employee.role_code !== 'LEAD') {
                return req.reject(400, 'PROJECT_LEAD_NOT_LEAD');
            }
            const requirementID = await ensureLeadRequirement(project);
            const periods = await SELECT.from(TeamAssignments).columns('employee_ID', 'startDate', 'endedAt')
                .where({ requirement_ID: requirementID }).and`hoursPerDay is null`.orderBy('startDate', 'createdAt');
            if (periods.filter((period) => isLeadOn(period, startDate)).at(-1)?.employee_ID === employeeID) {
                return req.reject(409, 'PROJECT_LEAD_SAME');
            }
            // Ouder project zonder leadperiode: eerst de periode van de huidige owner vastleggen (vanaf de projectstart),
            // zodat hij in de historiek staat en als vroegere lead leestoegang houdt
            const ownerStart = project.startDate || startDate;
            if (project.owner_ID && project.owner_ID !== employeeID && ownerStart < startDate
                && !periods.some((period) => period.employee_ID === project.owner_ID)) {
                await INSERT.into(TeamAssignments).entries({
                    ID: cds.utils.uuid(), team_ID: project.ID, requirement_ID: requirementID, employee_ID: project.owner_ID,
                    startDate: ownerStart, endDate: ownerStart, dayPart: 'FULL', hoursPerDay: null,
                    ...Object.fromEntries(WEEKDAY_FLAGS.map((day) => [day, false]))
                });
            }
            return startLeadPeriod(project.ID, requirementID, employeeID, startDate);
        });

        this.on('endProjectAssignment', async (req) => {
            const { assignmentID } = req.data;
            if (!assignmentID) return req.reject(400, 'Choose an assignment.');
            const assignment = await SELECT.one.from(TeamAssignments, assignmentID).columns('team_ID');
            if (!assignment) return req.reject(404, 'Assignment not found.');
            await loadStaffingProject(req, assignment.team_ID, true);
            const row = await SELECT.one.from(TeamAssignments, assignmentID).forUpdate();
            if (!row) return req.reject(404, 'Assignment not found.');
            if (row.endedAt || row.endDate < todayIso()) return req.reject(409, 'This assignment has already ended.');
            await UPDATE(TeamAssignments, assignmentID).with({ endedAt: todayIso() });
            return true;
        });

        return super.init();
    }
}
