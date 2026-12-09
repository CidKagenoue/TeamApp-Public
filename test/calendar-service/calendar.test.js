import cds from '@sap/cds';
import { EMP, USERS, as, loadFixture } from '../absence-flow/fixtures.js';

// Ticket 394 — Testen voor de teamkalender (CalendarService).
// Zelfde planning en referentieweek als test/team-service/occupancy.test.js:
//   Sam ma/wo/do · Nora ma–vr · Karen di/vr, beëindigd op vr 9 okt, di 6 okt PM pending.

const server = cds.test(import.meta.dirname + '/../..');
const { GET } = server;
const CALENDAR = '/odata/v4/calendar';
const sam = as(USERS.sam);
const nora = as(USERS.nora);
const karen = as(USERS.karen);
const bram = as('bram.peeters@example.test');

const TEAM_ID = 'c3940000-0000-0000-0000-000000000001';
const OTHER_TEAM = 'c3940000-0000-0000-0000-000000000002';
const WEEK = '2026-10-05';

const assignment = (ID, employee_ID, days, extra = {}) => ({
  ID, employee_ID, team_ID: TEAM_ID, startDate: '2026-09-01', endDate: '2027-03-31',
  onMonday: days.includes('MON'), onTuesday: days.includes('TUE'), onWednesday: days.includes('WED'),
  onThursday: days.includes('THU'), onFriday: days.includes('FRI'), ...extra
});
const calendar = (user, teamID = TEAM_ID, weekStart = WEEK) =>
  GET(`${CALENDAR}/teamCalendar(teamID=${teamID},weekStart=${weekStart})`, user);
const numbers = (totals) => totals.map(({ date, planned, available, unavailable, pending }) =>
  ({ date, planned, available: Number(available), unavailable: Number(unavailable), pending: Number(pending) }));

beforeEach(async () => {
  await server.data.reset();
  await loadFixture();
  await INSERT.into('teamapp.Teams').entries(
    { ID: TEAM_ID, name: 'Platform Team', owner_ID: EMP.nora, status: 'ACTIVE' },
    { ID: OTHER_TEAM, name: 'Integration Team', owner_ID: EMP.nora, status: 'ACTIVE' }
  );
  await INSERT.into('teamapp.TeamAssignments').entries(
    assignment('a3940000-0000-0000-0000-000000000001', EMP.sam, ['MON', 'WED', 'THU']),
    assignment('a3940000-0000-0000-0000-000000000002', EMP.nora, ['MON', 'TUE', 'WED', 'THU', 'FRI']),
    assignment('a3940000-0000-0000-0000-000000000003', EMP.karen, ['TUE', 'FRI'], { endedAt: '2026-10-09' })
  );
  await INSERT.into('teamapp.Absences').entries({
    ID: 'b3940000-0000-0000-0000-000000000001', employee_ID: EMP.karen, type_code: 'VACATION', status_code: 'PENDING',
    startDate: '2026-10-06', startDayPart_code: 'PM', endDate: '2026-10-06', endDayPart_code: 'FULL'
  });
});

describe('Kalender van de Lead (eigen team)', () => {
  test('één rij per lid, alfabetisch, met teamnaam', async () => {
    const res = await calendar(nora);
    expect(res.status).toBe(200);
    expect(res.data.teamName).toBe('Platform Team');
    expect(res.data.rows.map((r) => r.name)).toEqual(['Karen Dubois', 'Nora Vermeulen', 'Sam Peeters']);
  });

  test('totaalrij: planned / available / unavailable / pending per dag', async () => {
    const res = await calendar(nora);
    expect(numbers(res.data.totals)).toEqual([
      { date: '2026-10-05', planned: 2, available: 2, unavailable: 0, pending: 0 },
      { date: '2026-10-06', planned: 2, available: 1.5, unavailable: 0, pending: 0.5 },
      { date: '2026-10-07', planned: 2, available: 1.5, unavailable: 0.5, pending: 0 },
      { date: '2026-10-08', planned: 2, available: 1, unavailable: 1, pending: 0 },
      { date: '2026-10-09', planned: 1, available: 1, unavailable: 0, pending: 0 }
    ]);
  });

  test('niet ingeplande dag = "Not on this team" (planned false, geen status)', async () => {
    const res = await calendar(nora);
    const sams = res.data.rows.find((r) => r.employeeID === EMP.sam).days;
    expect(sams.find((d) => d.date === '2026-10-06')).toMatchObject({ planned: false, am: null, pm: null });
  });

  test('kalender en bezetting tonen exact dezelfde cijfers (CLAUDE.md §4.3)', async () => {
    const cal = await calendar(nora);
    const occ = await GET(`/odata/v4/occupancy/teamOccupancy(teamID=${TEAM_ID},weekStart=${WEEK})`, nora);
    expect(occ.status).toBe(200);
    expect(numbers(cal.data.totals)).toEqual(numbers(occ.data.totals));
  });

  test('geen afwezigheidstype, reden of commentaar in de kalender (CLAUDE.md §4.6)', async () => {
    const json = JSON.stringify((await calendar(nora)).data);
    expect(json).not.toMatch(/VACATION|SICK|ADV|comment|type_code|training/);
  });
});

describe('Kalender van een Employee', () => {
  test('ziet dezelfde teamkalender als de lead (alle teamleden en totalen)', async () => {
    const [mine, lead] = await Promise.all([calendar(sam), calendar(nora)]);
    expect(mine.status).toBe(200);
    expect(mine.data).toEqual(lead.data);
    expect(mine.data.rows.map((r) => r.employeeID)).toEqual(
      expect.arrayContaining([EMP.sam, EMP.nora, EMP.karen])
    );
  });

  test('ziet wanneer een collega afwezig is, zonder type, reden of commentaar', async () => {
    const res = await calendar(sam);
    const karens = res.data.rows.find((r) => r.employeeID === EMP.karen);
    expect(karens.days.some((d) => d.am === 'PENDING' || d.pm === 'PENDING')).toBe(true);
    expect(JSON.stringify(res.data)).not.toMatch(/VACATION|SICK|ADV|comment|type_code|training/);
  });

  test('team waar hij geen lid van is → 404', async () => {
    expect((await calendar(sam, OTHER_TEAM)).status).toBe(404);
  });
});

describe('Kalender van HR', () => {
  test('HR die lid is van het team ziet alle leden', async () => {
    const res = await calendar(karen);
    expect(res.status).toBe(200);
    expect(res.data.rows).toHaveLength(3);
  });

  test('HR ziet de kalender van elk team', async () => {
    const res = await calendar(karen, OTHER_TEAM);
    expect(res.status).toBe(200);
  });
});

describe('Toegang en validatie', () => {
  test('Admin heeft geen kalender (CLAUDE.md §3) → 403', async () => {
    expect((await calendar(bram)).status).toBe(403);
  });

  test('week die niet op maandag begint → 400', async () => {
    expect((await calendar(nora, TEAM_ID, '2026-10-06')).status).toBe(400);
  });

  test('onbestaand team → 404', async () => {
    expect((await calendar(nora, 'c9999999-0000-0000-0000-000000000000')).status).toBe(404);
  });

  test('oud-teamlid ziet de teamkalender niet meer → 404', async () => {
    await UPDATE('teamapp.TeamAssignments').set({ endedAt: '2026-10-01' }).where({ ID: 'a3940000-0000-0000-0000-000000000001' });
    expect((await calendar(sam)).status).toBe(404);
    expect((await GET(`${CALENDAR}/myTeams()`, sam)).data.value).toEqual([]);
  });

  test('Lead ziet de agenda van een oud-teamlid niet meer → 404', async () => {
    await UPDATE('teamapp.TeamAssignments').set({ endedAt: '2026-10-01' }).where({ ID: 'a3940000-0000-0000-0000-000000000001' });
    expect((await GET(`${CALENDAR}/employeeCalendar(employeeID=${EMP.sam})`, nora)).status).toBe(404);
  });
});

describe('Mijn teams en mijn planning', () => {
  test('myTeams: Lead ziet de teams die hij beheert', async () => {
    const res = await GET(`${CALENDAR}/myTeams()`, nora);
    expect(res.data.value.map((t) => t.name)).toEqual(['Integration Team', 'Platform Team']);
  });

  test('myTeams: Employee ziet enkel teams waarin hij zit', async () => {
    const res = await GET(`${CALENDAR}/myTeams()`, sam);
    expect(res.data.value.map((t) => t.ID)).toEqual([TEAM_ID]);
  });

  test('myAssignments: eigen planning met teamnaam en weekdagen', async () => {
    const res = await GET(`${CALENDAR}/myAssignments()`, sam);
    expect(res.data.value).toEqual([
      { teamName: 'Platform Team', startDate: '2026-09-01', endDate: '2027-03-31', weekdays: ['MON', 'WED', 'THU'], dayPart: 'FULL' }
    ]);
  });
});
