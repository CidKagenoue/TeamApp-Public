import cds from '@sap/cds';
import { EMP, USERS, as, loadFixture } from '../absence-flow/fixtures.js';

// Ticket 393 — Testen voor teams (= projecten): bezetting per team (OccupancyService.teamOccupancy).
// P1 uit de teststrategie: halve dag = 0,5, pending apart, enkel ingeplande weekdagen tellen,
// available + unavailable + pending = planned.
//
// Referentieweek ma 5 – vr 9 okt 2026. Afwezigheden van Sam komen uit de fixture:
//   di 6 okt SICK PENDING · wo 7 okt PM – do 8 okt VACATION APPROVED · vr 9 okt AM ADV PENDING
// Planning in deze test:
//   Sam   ma, wo, do (zoals CLAUDE.md §7)  → zijn pending op di en vr telt NIET mee
//   Nora  ma–vr, geen afwezigheden
//   Karen di en vr, toewijzing beëindigd op vr 9 okt → telt enkel op di; di PM pending

const server = cds.test(import.meta.dirname + '/../..');
const { GET } = server;
const karen = as(USERS.karen);
const nora = as(USERS.nora);
const sam = as(USERS.sam);

const TEAM_ID = 'c3930000-0000-0000-0000-000000000001';
const OTHER_TEAM = 'c3930000-0000-0000-0000-000000000002';
const WEEK = '2026-10-05';

const assignment = (ID, employee_ID, days, extra = {}) => ({
  ID, employee_ID, team_ID: TEAM_ID, startDate: '2026-09-01', endDate: '2027-03-31',
  onMonday: days.includes('MON'), onTuesday: days.includes('TUE'), onWednesday: days.includes('WED'),
  onThursday: days.includes('THU'), onFriday: days.includes('FRI'), ...extra
});

const occupancy = (user, params = {}) => {
  const query = { teamID: TEAM_ID, weekStart: WEEK, ...params };
  const args = Object.entries(query)
    .map(([k, v]) => (k === 'teamID' || k === 'weekStart') ? `${k}=${v}` : `${k}='${v}'`)
    .join(',');
  return GET(`/odata/v4/occupancy/teamOccupancy(${args})`, user);
};

beforeEach(async () => {
  await server.data.reset();
  await loadFixture();
  await INSERT.into('teamapp.Teams').entries(
    { ID: TEAM_ID, name: 'Platform Team', owner_ID: EMP.nora, status: 'ACTIVE' },
    { ID: OTHER_TEAM, name: 'HR team', owner_ID: EMP.karen, status: 'ACTIVE' }
  );
  await INSERT.into('teamapp.TeamAssignments').entries(
    assignment('a3930000-0000-0000-0000-000000000001', EMP.sam, ['MON', 'WED', 'THU']),
    assignment('a3930000-0000-0000-0000-000000000002', EMP.nora, ['MON', 'TUE', 'WED', 'THU', 'FRI']),
    assignment('a3930000-0000-0000-0000-000000000003', EMP.karen, ['TUE', 'FRI'], { endedAt: '2026-10-09' })
  );
  await INSERT.into('teamapp.Absences').entries({
    ID: 'b3930000-0000-0000-0000-000000000001', employee_ID: EMP.karen, type_code: 'VACATION', status_code: 'PENDING',
    startDate: '2026-10-06', startDayPart_code: 'PM', endDate: '2026-10-06', endDayPart_code: 'FULL'
  });
  await UPDATE('teamapp.Employees').set({ location: 'Antwerp' }).where({ ID: { in: [EMP.sam, EMP.nora] } });
  await UPDATE('teamapp.Employees').set({ location: 'Ghent' }).where({ ID: EMP.karen });
});

describe('Bezetting per dag (totalen)', () => {
  test('planned / available / unavailable / pending per dag kloppen', async () => {
    const res = await occupancy(karen);
    expect(res.status).toBe(200);
    const totals = res.data.totals.map(({ date, planned, available, unavailable, pending }) =>
      ({ date, planned, available: Number(available), unavailable: Number(unavailable), pending: Number(pending) }));
    expect(totals).toEqual([
      { date: '2026-10-05', planned: 2, available: 2, unavailable: 0, pending: 0 },
      { date: '2026-10-06', planned: 2, available: 1.5, unavailable: 0, pending: 0.5 },
      { date: '2026-10-07', planned: 2, available: 1.5, unavailable: 0.5, pending: 0 },
      { date: '2026-10-08', planned: 2, available: 1, unavailable: 1, pending: 0 },
      { date: '2026-10-09', planned: 1, available: 1, unavailable: 0, pending: 0 }
    ]);
  });

  test('available + unavailable + pending = planned, elke dag', async () => {
    const res = await occupancy(karen);
    for (const t of res.data.totals) {
      expect(Number(t.available) + Number(t.unavailable) + Number(t.pending)).toBe(t.planned);
    }
  });
});

describe('Rijen per medewerker', () => {
  test('niet ingeplande dag heeft geen status (pending van Sam op di/vr telt niet mee)', async () => {
    const res = await occupancy(karen);
    const samRow = res.data.rows.find((r) => r.employeeID === EMP.sam);
    const day = (d) => samRow.days.find((x) => x.date === d);
    expect(day('2026-10-06')).toMatchObject({ planned: false, am: null, pm: null });
    expect(day('2026-10-09')).toMatchObject({ planned: false, am: null, pm: null });
  });

  test('halve dag: Sam wo 7 okt AM beschikbaar, PM niet', async () => {
    const res = await occupancy(karen);
    const day = res.data.rows.find((r) => r.employeeID === EMP.sam).days.find((d) => d.date === '2026-10-07');
    expect(day).toMatchObject({ planned: true, am: 'AVAILABLE', pm: 'UNAVAILABLE' });
  });

  test('beëindigde toewijzing telt niet meer vanaf endedAt', async () => {
    const res = await occupancy(karen);
    const days = res.data.rows.find((r) => r.employeeID === EMP.karen).days;
    expect(days.find((d) => d.date === '2026-10-06').planned).toBe(true);
    expect(days.find((d) => d.date === '2026-10-09').planned).toBe(false);
  });

  test('rijen alfabetisch op naam', async () => {
    const res = await occupancy(karen);
    const names = res.data.rows.map((r) => r.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
  });

  test('team zonder toewijzingen in die week → lege rijen en nullen', async () => {
    const res = await occupancy(karen, { teamID: OTHER_TEAM });
    expect(res.data.rows).toEqual([]);
    expect(res.data.totals.every((t) => t.planned === 0)).toBe(true);
  });
});

describe('Filters', () => {
  test('locatie: enkel Ghent → enkel Karen', async () => {
    const res = await occupancy(karen, { location: 'Ghent' });
    expect(res.data.rows.map((r) => r.employeeID)).toEqual([EMP.karen]);
    expect(res.data.totals.find((t) => t.date === '2026-10-06').planned).toBe(1);
  });

  test('beschikbaarheid UNAVAILABLE: enkel medewerkers met een onbeschikbare halve dag', async () => {
    const res = await occupancy(karen, { availability: 'UNAVAILABLE' });
    expect(res.data.rows.map((r) => r.employeeID)).toEqual([EMP.sam]);
  });

  test('ongeldige beschikbaarheid → 400', async () => {
    expect((await occupancy(karen, { availability: 'SICK' })).status).toBe(400);
  });

  test('week die niet op maandag begint → 400', async () => {
    expect((await occupancy(karen, { weekStart: '2026-10-06' })).status).toBe(400);
  });
});

describe('Toegang', () => {
  test('Lead ziet de bezetting van een eigen team', async () => {
    expect((await occupancy(nora)).status).toBe(200);
  });

  test('Lead ziet geen team van iemand anders → 404', async () => {
    expect((await occupancy(nora, { teamID: OTHER_TEAM })).status).toBe(404);
  });

  test('Employee heeft geen toegang → 403', async () => {
    expect((await occupancy(sam)).status).toBe(403);
  });

  test('Lead ziet geen afwezigheidstype of reden in de bezetting (CLAUDE.md §4.6)', async () => {
    const res = await occupancy(nora);
    const json = JSON.stringify(res.data);
    expect(json).not.toMatch(/VACATION|SICK|ADV|comment|type_code/);
  });
});
