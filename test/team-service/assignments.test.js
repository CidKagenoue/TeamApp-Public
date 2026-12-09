import cds from '@sap/cds';
import { EMP, USERS, as, loadFixture } from '../absence-flow/fixtures.js';

// Ticket 393 — Testen voor teams (= projecten): teamtoewijzingen via AssignmentService (HR)
// en TeamService (Lead, eigen teams), en de beschikbaarheidscheck bij het toewijzen.

const server = cds.test(import.meta.dirname + '/../..');
const { GET, POST, PATCH, DELETE } = server;
const ASSIGN = '/odata/v4/assignment';
const TEAM = '/odata/v4/team';
const karen = as(USERS.karen);
const nora = as(USERS.nora);
const sam = as(USERS.sam);

const NORA_TEAM = 'c3930000-0000-0000-0000-000000000011';
const KAREN_TEAM = 'c3930000-0000-0000-0000-000000000012';
const EXISTING = 'a3930000-0000-0000-0000-000000000011';

const body = (overrides = {}) => ({
  employee_ID: EMP.sam, team_ID: NORA_TEAM, startDate: '2026-11-16', endDate: '2026-12-18',
  onMonday: true, onWednesday: true, ...overrides
});
const assignmentRow = (ID) => SELECT.one.from('teamapp.TeamAssignments').where({ ID });

beforeEach(async () => {
  await server.data.reset();
  await loadFixture();
  await INSERT.into('teamapp.Teams').entries(
    { ID: NORA_TEAM, name: 'Platform Team', owner_ID: EMP.nora, status: 'ACTIVE' },
    { ID: KAREN_TEAM, name: 'HR team', owner_ID: EMP.karen, status: 'ACTIVE' }
  );
  await INSERT.into('teamapp.TeamAssignments').entries({
    ID: EXISTING, employee_ID: EMP.sam, team_ID: KAREN_TEAM, startDate: '2026-10-05', endDate: '2026-12-31',
    onMonday: true, onTuesday: true
  });
});

describe('Toewijzen via AssignmentService (HR)', () => {
  test('geldige toewijzing → 201, actief (endedAt leeg)', async () => {
    const res = await POST(`${ASSIGN}/TeamAssignments`, body(), karen);
    expect(res.status).toBe(201);
    expect(res.data.endedAt).toBeNull();
  });

  test.each([
    ['zonder medewerker', { employee_ID: null }],
    ['zonder team', { team_ID: null }],
    ['zonder einddatum', { endDate: null }],
    ['einde vóór start', { startDate: '2026-12-18', endDate: '2026-11-16' }],
    ['zonder weekdag', { onMonday: false, onWednesday: false }],
    ['onbestaande medewerker', { employee_ID: 'e9999999-0000-0000-0000-000000000000' }],
    ['onbestaand team', { team_ID: 'c9999999-0000-0000-0000-000000000000' }]
  ])('%s → 400', async (_, overrides) => {
    expect((await POST(`${ASSIGN}/TeamAssignments`, body(overrides), karen)).status).toBe(400);
  });

  test('inactieve medewerker toewijzen → 400', async () => {
    await UPDATE('teamapp.Employees').set({ active: false }).where({ ID: EMP.sam });
    expect((await POST(`${ASSIGN}/TeamAssignments`, body(), karen)).status).toBe(400);
  });

  test('dezelfde actieve toewijzing nog eens → 409', async () => {
    await POST(`${ASSIGN}/TeamAssignments`, body(), karen);
    expect((await POST(`${ASSIGN}/TeamAssignments`, body(), karen)).status).toBe(409);
  });

  test('Lead en Employee hebben geen toegang tot de AssignmentService → 403', async () => {
    expect((await POST(`${ASSIGN}/TeamAssignments`, body(), nora)).status).toBe(403);
    expect((await GET(`${ASSIGN}/TeamAssignments`, sam)).status).toBe(403);
  });
});

describe('Toewijzing beëindigen (historiek blijft)', () => {
  test('endAssignment zet endedAt op vandaag, de rij blijft bestaan', async () => {
    const res = await POST(`${ASSIGN}/TeamAssignments(${EXISTING})/AssignmentService.endAssignment`, {}, karen);
    expect(res.status).toBeLessThan(300);
    const row = await assignmentRow(EXISTING);
    expect(row.endedAt).toBe(new Date().toISOString().slice(0, 10));
  });

  test('een beëindigde toewijzing nog eens beëindigen → 409', async () => {
    await POST(`${ASSIGN}/TeamAssignments(${EXISTING})/AssignmentService.endAssignment`, {}, karen);
    expect((await POST(`${ASSIGN}/TeamAssignments(${EXISTING})/AssignmentService.endAssignment`, {}, karen)).status).toBe(409);
  });

  test('wijzigen of verwijderen van een toewijzing kan niet via de AssignmentService', async () => {
    expect((await PATCH(`${ASSIGN}/TeamAssignments(${EXISTING})`, { onFriday: true }, karen)).status).toBeGreaterThanOrEqual(400);
    expect((await DELETE(`${ASSIGN}/TeamAssignments(${EXISTING})`, karen)).status).toBeGreaterThanOrEqual(400);
    expect(await assignmentRow(EXISTING)).toBeTruthy();
  });
});

describe('Toewijzen door de Lead (TeamService, eigen teams)', () => {
  test('Lead wijst iemand toe aan een eigen team → 201', async () => {
    expect((await POST(`${TEAM}/TeamAssignments`, body(), nora)).status).toBe(201);
  });

  test('Lead wijst iemand toe aan het team van een ander → geweigerd', async () => {
    expect((await POST(`${TEAM}/TeamAssignments`, body({ team_ID: KAREN_TEAM }), nora)).status).toBeGreaterThanOrEqual(400);
    expect(await SELECT.one.from('teamapp.TeamAssignments').where({ team_ID: KAREN_TEAM, endDate: '2026-12-18' })).toBeFalsy();
  });

  test('Lead ziet enkel toewijzingen van eigen teams', async () => {
    await POST(`${TEAM}/TeamAssignments`, body(), nora);
    const res = await GET(`${TEAM}/TeamAssignments`, nora);
    expect(res.status).toBe(200);
    expect(res.data.value.every((a) => a.team_ID === NORA_TEAM)).toBe(true);
  });
});

describe('Beschikbaarheid bij toewijzen (checkAvailability)', () => {
  const check = (params, user = karen) => GET(`${ASSIGN}/checkAvailability(${params})`, user);

  test('geeft per gekozen weekdag AM/PM-status en overlap met andere teams', async () => {
    // Sam, wo 7 – do 8 okt: wo PM en do zijn goedgekeurd verlof (fixture); op wo staat hij niet op HR team
    const res = await check(`employeeID=${EMP.sam},startDate=2026-10-05,endDate=2026-10-09,weekdays='MON,WED,THU'`);
    expect(res.status).toBe(200);
    const byDate = Object.fromEntries(res.data.value.map((d) => [d.date, d]));
    expect(Object.keys(byDate)).toEqual(['2026-10-05', '2026-10-07', '2026-10-08']);
    expect(byDate['2026-10-07']).toMatchObject({ am: 'AVAILABLE', pm: 'UNAVAILABLE' });
    expect(byDate['2026-10-08']).toMatchObject({ am: 'UNAVAILABLE', pm: 'UNAVAILABLE' });
    expect(byDate['2026-10-05'].overlaps).toEqual(['HR team']);
    expect(byDate['2026-10-07'].overlaps).toEqual([]);
  });

  test('zonder weekdag → 400', async () => {
    expect((await check(`employeeID=${EMP.sam},startDate=2026-10-05,endDate=2026-10-09,weekdays=''`)).status).toBe(400);
  });

  test('einde vóór start → 400', async () => {
    expect((await check(`employeeID=${EMP.sam},startDate=2026-10-09,endDate=2026-10-05,weekdays='MON'`)).status).toBe(400);
  });

  test('lead-registratie (INCOMPLETE) telt als niet beschikbaar, ook zonder einddatum', async () => {
    const incomplete = (n, date, extra) => ({
      ID: `b3930000-0000-0000-0000-00000000000${n}`, employee_ID: EMP.sam, status_code: 'INCOMPLETE',
      startDate: date, startDayPart_code: 'FULL', ...extra
    });
    await INSERT.into('teamapp.Absences').entries(
      incomplete(1, '2026-10-12', { endDate: '2026-10-12', endDayPart_code: 'FULL' }),
      incomplete(2, '2026-10-13', { knownUntil: '2026-10-13' })
    );
    const res = await check(`employeeID=${EMP.sam},startDate=2026-10-12,endDate=2026-10-14,weekdays='MON,TUE,WED'`);
    const byDate = Object.fromEntries(res.data.value.map((d) => [d.date, d]));
    expect(byDate['2026-10-12']).toMatchObject({ am: 'UNAVAILABLE', pm: 'UNAVAILABLE' });
    expect(byDate['2026-10-13']).toMatchObject({ am: 'UNAVAILABLE', pm: 'UNAVAILABLE' });
    // Open registratie stopt na knownUntil; 14 okt PM is de pending fixture samMultiHalfStart
    expect(byDate['2026-10-14']).toMatchObject({ am: 'AVAILABLE', pm: 'PENDING' });
  });
});
