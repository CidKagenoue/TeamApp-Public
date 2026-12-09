import cds from '@sap/cds';
import { ABS, EMP, USERS, as, loadFixture } from '../absence-flow/fixtures.js';

// Ticket 392 — Testen voor Medewerker: medewerkersbeheer in AdminService (HR en Admin).
// Regels uit PR #20 (feature/employee-list); zie docs/role-access-matrix.md, sectie D2.

const server = cds.test(import.meta.dirname + '/../..');
const { GET, POST, PATCH, DELETE } = server;
const ADMIN = '/odata/v4/admin';
const TEAM = '/odata/v4/team';
const ABSENCE = '/odata/v4/absence';
const karen = as(USERS.karen);
const nora = as(USERS.nora);
const sam = as(USERS.sam);
const bram = as('bram.peeters@example.test');

const BRAM = 'e1000000-0000-0000-0000-000000000009';
const CLEAN = 'e1000000-0000-0000-0000-000000000010'; // geen afwezigheden, toewijzingen of teams
const TEAM_ID = 'c3920000-0000-0000-0000-000000000001';

const newEmployee = (overrides = {}) => ({
  firstName: 'New', lastName: 'Person', email: 'New.Person@EXAMPLE.TEST', role_code: 'EMPLOYEE', ...overrides
});
const employee = (ID) => SELECT.one.from('teamapp.Employees').where({ ID });

beforeEach(async () => {
  await server.data.reset();
  await loadFixture();
  await INSERT.into('teamapp.Employees').entries(
    { ID: BRAM, userId: 'bram.peeters@example.test', firstName: 'Bram', lastName: 'Peeters', email: 'bram.peeters@example.test', role_code: 'ADMIN' },
    { ID: CLEAN, userId: 'omar.benali@example.test', firstName: 'Omar', lastName: 'Benali', email: 'omar.benali@example.test', role_code: 'EMPLOYEE' }
  );
  await INSERT.into('teamapp.Teams').entries({ ID: TEAM_ID, name: 'Platform Team', owner_ID: EMP.nora, status: 'ACTIVE' });
});

describe('Company settings', () => {
  test('an authenticated Admin can open settings before having an employee profile', async () => {
    await cds.ql.DELETE.from('teamapp.Employees').where({ ID: BRAM });
    const session = await GET(`${ABSENCE}/me()`, bram);
    expect(session.status).toBe(200);
    expect(session.data).toMatchObject({ userId: 'bram.peeters@example.test', roles: ['Admin'] });
    expect((await GET(`${ADMIN}/AbsenceTypes`, bram)).status).toBe(200);
  });

  test('Admin maintains a skill without breaking linked profiles', async () => {
    const created = await POST(`${ADMIN}/Skills`, { name: 'Cloud Integration' }, bram);
    expect(created.status).toBe(201);
    expect(created.data.code).toBe('CLOUD_INTEGRATION');
    expect((await POST(`${ADMIN}/Skills`, { name: ' cloud integration ' }, bram)).status).toBe(409);
    expect((await POST(`${ADMIN}/EmployeeSkills`, { employee_ID: EMP.sam, skill_code: created.data.code }, bram)).status).toBe(201);
    const path = `${ADMIN}/Skills('${created.data.code}')`;
    expect((await PATCH(path, { name: 'Integration' }, bram)).status).toBe(200);
    expect((await DELETE(path, bram)).status).toBe(409);
  });

  test('Admin sets a personal quarterly allowance that HR sees in the request', async () => {
    const allowance = { employee_ID: EMP.sam, type_code: 'ADV', year: 2026, quarter: 4, days: 7.5 };
    const collection = `${ADMIN}/QuarterlyLeaveEntitlements`;
    expect((await POST(collection, allowance, sam)).status).toBe(403);
    expect((await POST(collection, allowance, bram)).status).toBe(201);
    const key = `employee_ID=${EMP.sam},type_code='ADV',year=2026,quarter=4`;
    expect((await PATCH(`${collection}(${key})`, { days: 8 }, bram)).status).toBe(200);
    const result = await GET(`${ABSENCE}/requestContext(absenceID=${ABS.samHalfDayAM})`, karen);
    expect(result.data.balances.find(row => row.typeCode === 'ADV')).toMatchObject({ allowance: 8, isEstimate: false });
    expect((await GET(`${ABSENCE}/requestContext(absenceID=${ABS.samHalfDayAM})`, bram)).status).toBe(403);
  });

  test('a closure saved by Admin is used in leave calculations and the project picker', async () => {
    expect((await POST(`${ADMIN}/OfficeClosures`, { date: '2026-10-15', name: 'Company closure' }, karen)).status).toBe(403);
    expect((await POST(`${ADMIN}/OfficeClosures`, { date: '2026-10-15', name: 'Company closure' }, bram)).status).toBe(201);
    expect((await POST(`${ADMIN}/OfficeClosures`, { date: '2026-10-15', name: 'Second closure' }, bram)).status).toBe(409);
    const result = await GET(`${ABSENCE}/requestContext(absenceID=${ABS.samMultiHalfStart})`, karen);
    expect(result.data.days).toBe(1.5);
    const dates = await GET('/odata/v4/project/nonWorkingDates(startDate=2026-10-01,endDate=2026-10-31)', karen);
    expect(dates.data.value).toContain('2026-10-15');
  });

  test('the leave request form uses an Admin-configured certificate requirement and respects disabled types', async () => {
    const path = `${ADMIN}/AbsenceTypes`;
    expect((await POST(path, { name: 'Company leave', requestable: true }, karen)).status).toBe(403);
    const policy = await POST(path, { name: 'Company leave', requestable: true, certificateAfterDays: 1 }, bram);
    expect(policy.status).toBe(201);
    const day = '2090-10-03';
    const submit = () => POST(`${ABSENCE}/Absences`, { type_code: policy.data.code, startDate: day, endDate: day }, sam);
    expect((await submit()).data.status_code).toBe('DRAFT');
    expect((await PATCH(`${path}('${policy.data.code}')`, { requestable: false }, bram)).status).toBe(200);
    expect((await submit()).status).toBe(400);
  });

  test('Admin can change or clear the sick leave reporting deadline', async () => {
    const path = `${ADMIN}/AbsenceTypes('SICK')`;
    const old = new Date();
    old.setUTCDate(old.getUTCDate() - 3);
    const day = old.toISOString().slice(0, 10);
    const report = () => POST(`${ABSENCE}/Absences`, { type_code: 'SICK', startDate: day, endDate: day }, sam);
    expect((await report()).status).toBe(400);
    expect((await PATCH(path, { reportWithinDays: 4 }, bram)).status).toBe(200);
    expect((await report()).status).toBe(201);
    expect((await PATCH(path, { reportWithinDays: null }, bram)).status).toBe(200);
    expect((await report()).status).toBe(201);
  });
});

describe('Medewerker aanmaken', () => {
  test('HR maakt een medewerker aan: e-mail wordt login, actief', async () => {
    const res = await POST(`${ADMIN}/Employees`, newEmployee(), karen);
    expect(res.status).toBe(201);
    expect(res.data.email).toBe('new.person@example.test');
    expect(res.data.userId).toBe('new.person@example.test');
    expect(res.data.active).toBe(true);
  });

  test('Admin maakt een medewerker aan', async () => {
    expect((await POST(`${ADMIN}/Employees`, newEmployee(), bram)).status).toBe(201);
  });

  test.each([
    ['zonder voornaam', { firstName: '  ' }],
    ['zonder achternaam', { lastName: '' }],
    ['zonder geldig e-mailadres', { email: 'new.person' }],
    ['zonder rol', { role_code: null }]
  ])('%s → 400', async (_, overrides) => {
    expect((await POST(`${ADMIN}/Employees`, newEmployee(overrides), karen)).status).toBe(400);
  });

  test('bestaand e-mailadres (andere hoofdletters) → 409', async () => {
    const res = await POST(`${ADMIN}/Employees`, newEmployee({ email: 'SAM.PEETERS@example.test' }), karen);
    expect(res.status).toBe(409);
  });
});

describe('Rol wijzigen', () => {
  test('HR wijzigt de rol van een andere medewerker', async () => {
    expect((await PATCH(`${ADMIN}/Employees(${EMP.sam})`, { role_code: 'LEAD' }, karen)).status).toBe(200);
    expect((await employee(EMP.sam)).role_code).toBe('LEAD');
  });

  test('HR wijzigt de eigen rol niet → 400', async () => {
    expect((await PATCH(`${ADMIN}/Employees(${EMP.karen})`, { role_code: 'ADMIN' }, karen)).status).toBe(400);
  });

  test('Admin wijzigt de eigen rol niet → 400', async () => {
    expect((await PATCH(`${ADMIN}/Employees(${BRAM})`, { role_code: 'HR' }, bram)).status).toBe(400);
  });

  test('rol leegmaken → 400', async () => {
    expect((await PATCH(`${ADMIN}/Employees(${EMP.sam})`, { role_code: null }, karen)).status).toBe(400);
  });

  test('e-mail of login aanpassen → 400', async () => {
    const path = `${ADMIN}/Employees(${EMP.sam})`;
    expect((await PATCH(path, { email: 'karen@example.test' }, karen)).status).toBe(400);
    expect((await PATCH(path, { userId: 'karen@example.test' }, karen)).status).toBe(400);
  });
});

describe('Medewerker verwijderen', () => {
  test('HR kan een medewerker zonder historiek deactiveren maar niet verwijderen', async () => {
    const path = `${ADMIN}/Employees(${CLEAN})`;
    expect((await DELETE(path, karen)).status).toBe(403);
    expect((await POST(path + '/AdminService.deactivate', {}, karen)).status).toBeLessThan(300);
    expect((await employee(CLEAN)).active).toBe(false);
    expect((await DELETE(path, karen)).status).toBe(403);
    expect(await employee(CLEAN)).toBeTruthy();
  });

  test('Admin kan een medewerker zonder historiek verwijderen → 204', async () => {
    expect((await DELETE(`${ADMIN}/Employees(${CLEAN})`, bram)).status).toBe(204);
    expect(await employee(CLEAN)).toBeFalsy();
  });

  test('medewerker met afwezigheden → 409, blijft bestaan', async () => {
    const res = await DELETE(`${ADMIN}/Employees(${EMP.sam})`, bram);
    expect(res.status).toBe(409);
    expect(res.data.error.message).toMatch(/inactive for planning/);
    expect(await employee(EMP.sam)).toBeTruthy();
  });

  test('medewerker met een teamtoewijzing → 409', async () => {
    await INSERT.into('teamapp.TeamAssignments').entries({
      ID: 'a3920000-0000-0000-0000-000000000001', employee_ID: CLEAN, team_ID: TEAM_ID,
      startDate: '2026-09-01', endDate: '2026-12-31', onMonday: true, endedAt: '2026-10-01'
    });
    expect((await DELETE(`${ADMIN}/Employees(${CLEAN})`, bram)).status).toBe(409);
  });

  test('medewerker die eigenaar is van een team → 409', async () => {
    await UPDATE('teamapp.Teams').set({ owner_ID: CLEAN }).where({ ID: TEAM_ID });
    expect((await DELETE(`${ADMIN}/Employees(${CLEAN})`, bram)).status).toBe(409);
  });

  test('zichzelf verwijderen → 400', async () => {
    expect((await DELETE(`${ADMIN}/Employees(${BRAM})`, bram)).status).toBe(400);
  });
});

describe('Deactiveren en heractiveren', () => {
  test('HR deactiveert en heractiveert een medewerker', async () => {
    expect((await POST(`${ADMIN}/Employees(${EMP.sam})/AdminService.deactivate`, {}, karen)).status).toBeLessThan(300);
    expect((await employee(EMP.sam)).active).toBe(false);
    expect((await POST(`${ADMIN}/Employees(${EMP.sam})/AdminService.reactivate`, {}, karen)).status).toBeLessThan(300);
    expect((await employee(EMP.sam)).active).toBe(true);
  });

  test('zichzelf deactiveren → 400', async () => {
    expect((await POST(`${ADMIN}/Employees(${EMP.karen})/AdminService.deactivate`, {}, karen)).status).toBe(400);
  });

  test('gedeactiveerde medewerker kan niet aan een team toegewezen worden', async () => {
    await POST(`${ADMIN}/Employees(${EMP.sam})/AdminService.deactivate`, {}, karen);
    const res = await POST(`${TEAM}/TeamAssignments`, {
      team_ID: TEAM_ID, employee_ID: EMP.sam, startDate: '2026-11-16', endDate: '2026-12-18', onMonday: true
    }, karen);
    expect(res.status).toBeGreaterThanOrEqual(400);
  });
});

describe('Aantal teams per medewerker (teamCounts)', () => {
  test('telt enkel actieve, niet-verlopen toewijzingen, per team één keer', async () => {
    const SECOND = 'c3920000-0000-0000-0000-000000000002';
    const THIRD = 'c3920000-0000-0000-0000-000000000003';
    await INSERT.into('teamapp.Teams').entries(
      { ID: SECOND, name: 'Integration Team', owner_ID: EMP.nora, status: 'ACTIVE' },
      { ID: THIRD, name: 'Orion', owner_ID: EMP.nora, status: 'ACTIVE' }
    );
    const a = (ID, team_ID, endedAt = null, endDate = '2099-12-31') => ({
      ID, employee_ID: EMP.sam, team_ID, startDate: '2026-09-01', endDate, onMonday: true, endedAt
    });
    await INSERT.into('teamapp.TeamAssignments').entries(
      a('a3920000-0000-0000-0000-000000000011', TEAM_ID),
      a('a3920000-0000-0000-0000-000000000012', TEAM_ID),
      a('a3920000-0000-0000-0000-000000000013', SECOND, '2026-10-01'),
      a('a3920000-0000-0000-0000-000000000014', THIRD, null, '2026-09-30')
    );
    const res = await GET(`${ADMIN}/teamCounts()`, karen);
    expect(res.status).toBe(200);
    expect(res.data.value.find((r) => r.employeeID === EMP.sam).teams).toBe(1);
  });
});

describe('Toegang tot medewerkersbeheer', () => {
  test.each([['Employee', sam], ['Lead', nora]])('%s → 403', async (_, user) => {
    expect((await GET(`${ADMIN}/Employees`, user)).status).toBe(403);
    expect((await POST(`${ADMIN}/Employees`, newEmployee(), user)).status).toBe(403);
  });
});
