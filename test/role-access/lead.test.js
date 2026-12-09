import cds from '@sap/cds';
import { USERS, EMP, ABS, TYPE, loadFixture, as } from './fixtures.js';

// Ticket 142 / subtaak 147 — Lead-rechten (mocked user: Employee + LeadEmployee).
// Beslissing b): Lead "beheren" = enkel bekijken (Available/Unavailable/Pending).
// Beslissing c): type/reden/comment/bijlage van anderen nooit zichtbaar.

const server = cds.test(import.meta.dirname + '/../..');
const { GET, POST, PATCH, DELETE } = server;

const ABSENCE = '/odata/v4/absence';
const ADMIN = '/odata/v4/admin';
const nora = as(USERS.nora);

const row = (id, ...columns) => SELECT.one.from('teamapp.Absences', id).columns(...columns);

beforeEach(async () => {
  await server.data.reset();
  await loadFixture();
});

describe('Lead — eigen afwezigheden (erft Employee)', () => {
  test('eigen afwezigheid aanmaken is toegestaan', async () => {
    const res = await POST(`${ABSENCE}/Absences`, { type_code: TYPE, startDate: '2027-01-11', endDate: '2027-01-12' }, nora);
    expect(res.status).toBe(201);
    expect(res.data.employee_ID).toBe(EMP.nora);
  });

  test('eigen PENDING-aanvraag bewerken (comment) is toegestaan', async () => {
    const res = await PATCH(`${ABSENCE}/Absences(${ABS.noraPending})`, { comment: 'updated' }, nora);
    expect(res.status).toBe(200);
  });

  test('eigen PENDING-aanvraag fysiek verwijderen wordt geweigerd', async () => {
    const res = await DELETE(`${ABSENCE}/Absences(${ABS.noraPending})`, nora);
    expect(res.status).toBe(403);
  });
});

describe('D7 — Lead kan eigen aanvraag niet zelf goedkeuren of overdragen', () => {
  test('UPDATE status_code=APPROVED op eigen PENDING-aanvraag wordt geweigerd', async () => {
    // D7 – opgelost op main e0fa6f5 – zie docs/role-access-findings.md
    const res = await PATCH(`${ABSENCE}/Absences(${ABS.noraPending})`, { status_code: 'APPROVED' }, nora);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect((await row(ABS.noraPending, 'status_code')).status_code).toBe('PENDING');
  });

  test('UPDATE employee_ID naar een andere employee wordt geweigerd (D7b)', async () => {
    // D7b – opgelost op main e0fa6f5 – zie docs/role-access-findings.md
    const res = await PATCH(`${ABSENCE}/Absences(${ABS.noraPending})`, { employee_ID: EMP.lotte }, nora);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect((await row(ABS.noraPending, 'employee_ID')).employee_ID).toBe(EMP.nora);
  });
});

describe('Lead — enkel eigen aanvragen in AbsenceService', () => {
  test('lijst bevat enkel eigen aanvragen', async () => {
    const res = await GET(`${ABSENCE}/Absences`, nora);
    expect(res.status).toBe(200);
    expect(res.data.value.map(a => a.employee_ID)).toEqual([EMP.nora]);
  });

  test.each(['', '?$expand=type', '?$select=ID,status_code', '/attachment'])(
    'andermans aanvraag blijft afgeschermd (%s)', async (suffix) => {
      const res = await GET(`${ABSENCE}/Absences(${ABS.lottePending})${suffix}`, nora);
      expect(res.status).toBe(404);
    }
  );
  test('Lead ziet geen afwezigheden van employees buiten het eigen team', async () => {
    const list = await GET(`${ABSENCE}/Absences`, nora);
    expect(list.status).toBe(200);
    expect(list.data.value.map((a) => a.ID)).not.toContain(ABS.karenPending);
    const res = await GET(`${ABSENCE}/Absences(${ABS.karenPending})`, nora);
    expect(res.status).toBe(404);
  });
});

describe('Lead — andermans afwezigheden niet wijzigen of goedkeuren', () => {
  test('andermans aanvraag goedkeuren via status_code wordt geweigerd', async () => {
    const res = await PATCH(`${ABSENCE}/Absences(${ABS.lottePending})`, { status_code: 'APPROVED' }, nora);
    expect([403, 404]).toContain(res.status);
    expect((await row(ABS.lottePending, 'status_code')).status_code).toBe('PENDING');
  });

  test('andermans aanvraag wijzigen wordt geweigerd', async () => {
    const res = await PATCH(`${ABSENCE}/Absences(${ABS.lottePending})`, { comment: 'changed by lead' }, nora);
    expect([403, 404]).toContain(res.status);
    expect((await row(ABS.lottePending, 'comment')).comment).toBe('lotte private reason');
  });

  test('andermans aanvraag verwijderen wordt geweigerd', async () => {
    const res = await DELETE(`${ABSENCE}/Absences(${ABS.lottePending})`, nora);
    expect([403, 404]).toContain(res.status);
    expect(await row(ABS.lottePending, 'ID')).toBeTruthy();
  });

  test('beslissen wordt geweigerd voor Lead', async () => {
    const res = await POST(`${ABSENCE}/decideAbsence`, { absenceID: ABS.lottePending, approve: true }, nora);
    expect(res.status).toBe(403);
  });
});

describe('Lead — teams en dashboard', () => {
  test.todo('eigen teams aanmaken, leden toevoegen/verwijderen, archiveren (Team bestaat nog niet, sprint 2)');
  test.todo('planned days en periode per lid enkel lezen, niet zetten (setTeamPlanning, sprint 2)');
  test.todo('capaciteitsdashboard enkel voor eigen teams (sprint 4)');
});

describe('Lead — HR- en Admin-functies geweigerd', () => {
  test('AdminService Employees → 403', async () => {
    expect((await GET(`${ADMIN}/Employees`, nora)).status).toBe(403);
  });

  test('AdminService rol toewijzen → 403', async () => {
    const res = await PATCH(`${ADMIN}/Employees(${EMP.sam})`, { role_code: 'HR' }, nora);
    expect(res.status).toBe(403);
  });
});

// D18 – regressie sinds main ad80171, zie docs/role-access-findings.md
describe('Lead — medewerkers (D18)', () => {
  test('Employees: enkel zichzelf en eigen teamleden zichtbaar', async () => {
    const res = await GET(`${ABSENCE}/Employees`, nora);
    expect(res.status).toBe(200);
    expect(res.data.value.map((e) => e.ID).sort()).toEqual([EMP.sam, EMP.lotte, EMP.nora].sort());
  });

  test('medewerker buiten het eigen team op key lezen → 404', async () => {
    const res = await GET(`${ABSENCE}/Employees(${EMP.karen})`, nora);
    expect(res.status).toBe(404);
  });
});
