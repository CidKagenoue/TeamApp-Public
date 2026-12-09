import cds from '@sap/cds';
import { USERS, EMP, ABS, TYPE, loadFixture, as } from './fixtures.js';

// Ticket 142 / subtaak 158 — Employee-rechten op serviceniveau.
// Matrix en beslissingen: docs/role-access-matrix.md

const server = cds.test(import.meta.dirname + '/../..');
const { GET, POST, PATCH, DELETE } = server;

const ABSENCE = '/odata/v4/absence';
const ADMIN = '/odata/v4/admin';
const sam = as(USERS.sam);

const statusOf = async (id) => (await SELECT.one.from('teamapp.Absences', id).columns('status_code', 'employee_ID'));

beforeEach(async () => {
  await server.data.reset();
  await loadFixture();
});

describe('D7 — Employee kan eigen aanvraag niet zelf goedkeuren of overdragen', () => {
  test('UPDATE status_code=APPROVED op eigen PENDING-aanvraag wordt geweigerd', async () => {
    // D7 – opgelost op main e0fa6f5 – zie docs/role-access-findings.md
    const res = await PATCH(`${ABSENCE}/Absences(${ABS.samPending})`, { status_code: 'APPROVED' }, sam);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect((await statusOf(ABS.samPending)).status_code).toBe('PENDING');
  });

  test('UPDATE status_code=REJECTED op eigen PENDING-aanvraag wordt geweigerd', async () => {
    // D7 – opgelost op main e0fa6f5 – zie docs/role-access-findings.md
    const res = await PATCH(`${ABSENCE}/Absences(${ABS.samPending})`, { status_code: 'REJECTED' }, sam);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect((await statusOf(ABS.samPending)).status_code).toBe('PENDING');
  });

  test('UPDATE employee_ID naar een andere employee wordt geweigerd', async () => {
    // D7b – opgelost op main e0fa6f5 – zie docs/role-access-findings.md
    const res = await PATCH(`${ABSENCE}/Absences(${ABS.samPending})`, { employee_ID: EMP.lotte }, sam);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect((await statusOf(ABS.samPending)).employee_ID).toBe(EMP.sam);
  });

  test('CREATE met status_code=APPROVED wordt PENDING (handler overschrijft)', async () => {
    const res = await POST(`${ABSENCE}/Absences`, {
      type_code: TYPE, startDate: '2027-01-11', endDate: '2027-01-12', status_code: 'APPROVED'
    }, sam);
    expect(res.status).toBe(201);
    expect(res.data.status_code).toBe('PENDING');
  });

  test('CREATE met employee_ID van een ander wordt aan zichzelf gekoppeld (handler overschrijft)', async () => {
    const res = await POST(`${ABSENCE}/Absences`, {
      type_code: TYPE, startDate: '2027-01-11', endDate: '2027-01-12', employee_ID: EMP.lotte
    }, sam);
    expect(res.status).toBe(201);
    expect(res.data.employee_ID).toBe(EMP.sam);
  });
});

describe('Employee — eigen afwezigheden', () => {
  test('lijst bevat enkel eigen afwezigheden', async () => {
    const res = await GET(`${ABSENCE}/Absences`, sam);
    expect(res.status).toBe(200);
    const ids = res.data.value.map((a) => a.ID);
    expect(ids).toEqual(expect.arrayContaining([ABS.samPending, ABS.samApproved]));
    expect(res.data.value.every((a) => a.employee_ID === EMP.sam)).toBe(true);
  });

  test('eigen afwezigheid op key lezen is toegestaan', async () => {
    const res = await GET(`${ABSENCE}/Absences(${ABS.samPending})`, sam);
    expect(res.status).toBe(200);
    expect(res.data.comment).toBe('sam pending');
  });

  test('nieuwe afwezigheid aanmaken is toegestaan', async () => {
    const res = await POST(`${ABSENCE}/Absences`, {
      type_code: TYPE, startDate: '2027-01-11', endDate: '2027-01-12'
    }, sam);
    expect(res.status).toBe(201);
    expect(res.data.employee_ID).toBe(EMP.sam);
  });

  test('eigen PENDING-aanvraag bewerken (comment) is toegestaan', async () => {
    const res = await PATCH(`${ABSENCE}/Absences(${ABS.samPending})`, { comment: 'updated' }, sam);
    expect(res.status).toBe(200);
  });

  // D4: intrekken is nu een fysieke DELETE, nog geen status WITHDRAWN
  test('eigen PENDING-aanvraag fysiek verwijderen wordt geweigerd', async () => {
    // D16 – regressie sinds main e0fa6f5 – zie docs/role-access-findings.md
    const res = await DELETE(`${ABSENCE}/Absences(${ABS.samPending})`, sam);
    expect(res.status).toBe(403);
  });

  test('eigen APPROVED-aanvraag bewerken wordt geweigerd', async () => {
    const res = await PATCH(`${ABSENCE}/Absences(${ABS.samApproved})`, { comment: 'changed' }, sam);
    expect(res.status).toBe(403);
  });

  test('eigen APPROVED-aanvraag verwijderen wordt geweigerd', async () => {
    const res = await DELETE(`${ABSENCE}/Absences(${ABS.samApproved})`, sam);
    expect(res.status).toBe(403);
  });

});

// Zoals gebouwd: andermans rijen zijn onzichtbaar (instance-based where) → 404, niet 403
describe('Employee — afwezigheden van een andere employee', () => {
  test('niet zichtbaar in de lijst', async () => {
    const res = await GET(`${ABSENCE}/Absences`, sam);
    const ids = res.data.value.map((a) => a.ID);
    expect(ids).not.toContain(ABS.lottePending);
    expect(ids).not.toContain(ABS.lotteApproved);
  });

  test('niet zichtbaar via $filter op employee_ID', async () => {
    const res = await GET(`${ABSENCE}/Absences?$filter=employee_ID eq ${EMP.lotte}`, sam);
    expect(res.status).toBe(200);
    expect(res.data.value).toHaveLength(0);
  });

  test('lezen op key wordt geweigerd (404)', async () => {
    const res = await GET(`${ABSENCE}/Absences(${ABS.lottePending})`, sam);
    expect(res.status).toBe(404);
  });

  test('wijzigen wordt geweigerd en de data blijft ongewijzigd', async () => {
    const res = await PATCH(`${ABSENCE}/Absences(${ABS.lottePending})`, { comment: 'hacked' }, sam);
    expect([403, 404]).toContain(res.status);
    const row = await SELECT.one.from('teamapp.Absences', ABS.lottePending).columns('comment');
    expect(row.comment).toBe('lotte private reason');
  });

  test('intrekken (DELETE) wordt geweigerd en de rij blijft bestaan', async () => {
    const res = await DELETE(`${ABSENCE}/Absences(${ABS.lottePending})`, sam);
    expect([403, 404]).toContain(res.status);
    expect(await SELECT.one.from('teamapp.Absences', ABS.lottePending)).toBeTruthy();
  });

  test('Employees: enkel zichzelf zichtbaar', async () => {
    const res = await GET(`${ABSENCE}/Employees`, sam);
    expect(res.status).toBe(200);
    expect(res.data.value.map((e) => e.ID)).toEqual([EMP.sam]);
  });
});

describe('Employee — beschikbaarheid van teamgenoten', () => {
  test.todo('beschikbaarheid van teamgenoten lezen is toegestaan (Availability-view en Team bestaan nog niet, sprint 2)');
  test.todo('Availability bevat geen absenceType/absence_ID/comment/bijlage voor andermans rijen (CLAUDE.md §4.6, sprint 2)');
});

describe('Employee — HR- en Admin-functies geweigerd', () => {
  test.todo('approveAbsence geweigerd (actie bestaat nog niet, sprint 3; generieke UPDATE gedekt door D7)');
  test.todo('rejectAbsence geweigerd (actie bestaat nog niet, sprint 3)');
  test.todo('assignRole geweigerd (actie bestaat nog niet, sprint 1 — Admin users & roles)');

  test('AdminService Employees lezen → 403', async () => {
    const res = await GET(`${ADMIN}/Employees`, sam);
    expect(res.status).toBe(403);
  });

  test('AdminService employee aanmaken → 403', async () => {
    const res = await POST(`${ADMIN}/Employees`, { firstName: 'X', lastName: 'Y', userId: 'x@example.test' }, sam);
    expect(res.status).toBe(403);
  });

  test('AdminService rol toewijzen (role_code) → 403 en rol ongewijzigd', async () => {
    const res = await PATCH(`${ADMIN}/Employees(${EMP.sam})`, { role_code: 'HR' }, sam);
    expect(res.status).toBe(403);
    const row = await SELECT.one.from('teamapp.Employees', EMP.sam).columns('role_code');
    expect(row.role_code).toBe('EMPLOYEE');
  });

  test('AdminService Roles en Departments → 403', async () => {
    expect((await GET(`${ADMIN}/Roles`, sam)).status).toBe(403);
    expect((await GET(`${ADMIN}/Departments`, sam)).status).toBe(403);
  });

  test('codelijst AbsenceTypes wijzigen wordt geweigerd', async () => {
    const res = await POST(`${ABSENCE}/AbsenceTypes`, { code: 'HACK', name: 'Hack', requestable: true }, sam);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await SELECT.one.from('teamapp.AbsenceTypes').where({ code: 'HACK' })).toBeFalsy();
  });
});
