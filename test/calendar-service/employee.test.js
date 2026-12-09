import cds from '@sap/cds';
import { EMP, USERS, as, loadFixture } from '../absence-flow/fixtures.js';

const server = cds.test(import.meta.dirname + '/../..');
const { GET } = server;
const CALENDAR = '/odata/v4/calendar';
const sam = as(USERS.sam);

const teamID = 'c4000000-0000-0000-0000-000000000001';

beforeEach(async () => {
  await server.data.reset();
  await loadFixture();
  await INSERT.into('teamapp.Teams').entries({
    ID: teamID,
    name: 'Shared delivery team',
    owner_ID: EMP.nora,
    status: 'ACTIVE',
    startDate: '2026-01-01',
    endDate: '2026-12-31'
  });
  await INSERT.into('teamapp.TeamAssignments').entries(
    {
      ID: 'd4000000-0000-0000-0000-000000000001',
      employee_ID: EMP.sam,
      team_ID: teamID,
      startDate: '2026-01-01',
      endDate: '2026-12-31',
      onMonday: true,
      onTuesday: true,
      onWednesday: true,
      onThursday: true,
      onFriday: true
    },
    {
      ID: 'd4000000-0000-0000-0000-000000000002',
      employee_ID: EMP.nora,
      team_ID: teamID,
      startDate: '2026-01-01',
      endDate: '2026-12-31',
      onMonday: true,
      onTuesday: true,
      onWednesday: true,
      onThursday: true,
      onFriday: true
    }
  );
});

test('employee sees every team member and the full team capacity', async () => {
  const res = await GET(
    `${CALENDAR}/teamCalendar(teamID=${teamID},weekStart=2026-10-05)`,
    sam
  );

  expect(res.status).toBe(200);
  expect(res.data.rows.map((row) => row.employeeID).sort()).toEqual([EMP.nora, EMP.sam].sort());
  expect(res.data.totals.map((total) => total.planned)).toEqual([2, 2, 2, 2, 2]);
});

test('employee sees only their own team schedule', async () => {
  const res = await GET(`${CALENDAR}/myAssignments()`, sam);

  expect(res.status).toBe(200);
  expect(res.data.value).toEqual([{
    teamName: 'Shared delivery team',
    dayPart: 'FULL',
    startDate: '2026-01-01',
    endDate: '2026-12-31',
    weekdays: ['MON', 'TUE', 'WED', 'THU', 'FRI']
  }]);
});

test('lead ziet lead-registraties in de agenda van een teamlid, ook zonder einddatum', async () => {
  await INSERT.into('teamapp.Absences').entries({
    ID: 'b4000000-0000-0000-0000-000000000001', employee_ID: EMP.sam, status_code: 'INCOMPLETE',
    startDate: '2026-11-02', startDayPart_code: 'FULL', knownUntil: '2026-11-04'
  });
  const res = await GET(`${CALENDAR}/employeeCalendar(employeeID=${EMP.sam})`, as(USERS.nora));
  expect(res.status).toBe(200);
  expect(res.data.absences).toContainEqual(expect.objectContaining({
    status_code: 'INCOMPLETE', startDate: '2026-11-02', endDate: '2026-11-04'
  }));
});
