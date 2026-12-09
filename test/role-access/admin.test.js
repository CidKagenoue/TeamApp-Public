import cds from '@sap/cds';
import { USERS, EMP, ABS, TYPE, loadFixture, as } from './fixtures.js';

// Ticket 142 / subtaak 147 — Admin-rechten (mocked user: enkel Admin).
// Beslissing a): Admin = enkel gebruikers- en rollenbeheer.

const server = cds.test(import.meta.dirname + '/../..');
const { GET, POST, PATCH, DELETE } = server;

const ABSENCE = '/odata/v4/absence';
const ADMIN = '/odata/v4/admin';
const bram = as(USERS.bram);

const row = (id, ...columns) => SELECT.one.from('teamapp.Absences', id).columns(...columns);

beforeEach(async () => {
  await server.data.reset();
  await loadFixture();
});

describe('Admin — gebruikers en rollen', () => {
  test('gebruikers lezen is toegestaan', async () => {
    const res = await GET(`${ADMIN}/Employees`, bram);
    expect(res.status).toBe(200);
  });

  test('rol van een gebruiker wijzigen is toegestaan', async () => {
    const res = await PATCH(`${ADMIN}/Employees(${EMP.sam})`, { role_code: 'LEAD' }, bram);
    expect(res.status).toBe(200);
    expect((await SELECT.one.from('teamapp.Employees', EMP.sam).columns('role_code')).role_code).toBe('LEAD');
  });

  test('rollen lezen is toegestaan', async () => {
    expect((await GET(`${ADMIN}/Roles`, bram)).status).toBe(200);
  });

  test.todo('assignRole: rol en accountStatus wijzigen, gelogd (actie bestaat nog niet, sprint 1)');
  test.todo('Admin kan eigen rol niet wijzigen (assignRole, sprint 1)');
  test.todo('invite/deactivate/reactivate/reset password (accountStatus bestaat nog niet, sprint 1)');
});

describe('D2 — Admin heeft geen toegang tot afwezigheden', () => {
  test.failing('afwezigheden lezen wordt geweigerd', async () => {
    // D2 – zie docs/role-access-findings.md
    const res = await GET(`${ABSENCE}/Absences`, bram);
    expect(res.status).toBe(403);
  });

  test.failing('afwezigheid op key lezen wordt geweigerd', async () => {
    // D2 – zie docs/role-access-findings.md
    const res = await GET(`${ABSENCE}/Absences(${ABS.lottePending})`, bram);
    expect(res.status).toBe(403);
  });

  test.failing('afwezigheid goedkeuren via status_code wordt geweigerd', async () => {
    // D2 – zie docs/role-access-findings.md
    const res = await PATCH(`${ABSENCE}/Absences(${ABS.lottePending})`, { status_code: 'APPROVED' }, bram);
    expect(res.status).toBe(403);
    expect((await row(ABS.lottePending, 'status_code')).status_code).toBe('PENDING');
  });

  test.failing('afwezigheid wijzigen wordt geweigerd', async () => {
    // D2 – zie docs/role-access-findings.md
    const res = await PATCH(`${ABSENCE}/Absences(${ABS.lottePending})`, { comment: 'changed by admin' }, bram);
    expect(res.status).toBe(403);
    expect((await row(ABS.lottePending, 'comment')).comment).toBe('lotte private reason');
  });

  test.failing('afwezigheid verwijderen wordt geweigerd', async () => {
    // D2 – zie docs/role-access-findings.md
    const res = await DELETE(`${ABSENCE}/Absences(${ABS.lottePending})`, bram);
    expect(res.status).toBe(403);
    expect(await row(ABS.lottePending, 'ID')).toBeTruthy();
  });

  // Slaagt nu enkel omdat Admin geen Employee-rij heeft (handler → 403), niet door @restrict
  test('afwezigheid aanmaken wordt geweigerd', async () => {
    const res = await POST(`${ABSENCE}/Absences`, { type_code: TYPE, startDate: '2027-01-11', endDate: '2027-01-12' }, bram);
    expect(res.status).toBe(403);
  });
});

describe('D10 — Admin beheert geen medewerkergegevens', () => {
  test.failing('employee verwijderen wordt geweigerd', async () => {
    // D10 – zie docs/role-access-findings.md
    const res = await DELETE(`${ADMIN}/Employees(${EMP.lotte})`, bram);
    expect(res.status).toBe(403);
    expect(await SELECT.one.from('teamapp.Employees', EMP.lotte)).toBeTruthy();
  });

  test.failing('departments aanmaken wordt geweigerd', async () => {
    // D10 – zie docs/role-access-findings.md
    const res = await POST(`${ADMIN}/Departments`, { name: 'Hack' }, bram);
    expect(res.status).toBe(403);
  });
});
