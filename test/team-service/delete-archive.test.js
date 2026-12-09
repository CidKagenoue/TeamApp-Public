import cds from '@sap/cds';
import { EMP, USERS, as, loadFixture } from '../absence-flow/fixtures.js';

// Ticket 356 — afgeronde teams (= projecten) veilig uit gebruik nemen.
// Verwijderen: enkel HR, enkel zonder toewijzingen (ook geen beëindigde). Anders archiveren.

const server = cds.test(import.meta.dirname + '/../..');
const { GET, POST, DELETE } = server;
const TEAM = '/odata/v4/team';
const karen = as(USERS.karen);
const nora = as(USERS.nora);
const bram = as('bram.peeters@example.test');

const EMPTY = 'c3560000-0000-0000-0000-000000000001';
const WITH_MEMBER = 'c3560000-0000-0000-0000-000000000002';
const WITH_ENDED = 'c3560000-0000-0000-0000-000000000003';
const ARCHIVED = 'c3560000-0000-0000-0000-000000000004';

const team = (ID, name, status = 'ACTIVE') => ({
  ID, name, owner_ID: EMP.nora, status, startDate: '2026-09-01', endDate: '2026-12-31'
});
const assignment = (ID, team_ID, endedAt = null) => ({
  ID, team_ID, employee_ID: EMP.sam, startDate: '2026-09-01', endDate: '2026-12-31', onMonday: true, endedAt
});
const exists = async (entity, ID) => !!(await SELECT.one.from(entity).columns('ID').where({ ID }));

beforeEach(async () => {
  await server.data.reset();
  await loadFixture();
  await INSERT.into('teamapp.Teams').entries(
    team(EMPTY, 'Empty team'),
    team(WITH_MEMBER, 'Team with member'),
    team(WITH_ENDED, 'Team with ended assignment'),
    team(ARCHIVED, 'Archived team', 'CLOSED')
  );
  await INSERT.into('teamapp.TeamAssignments').entries(
    assignment('a3560000-0000-0000-0000-000000000001', WITH_MEMBER),
    assignment('a3560000-0000-0000-0000-000000000002', WITH_ENDED, '2026-10-01')
  );
});

describe('Team verwijderen (HR)', () => {
  test('team zonder toewijzingen verwijderen → 204', async () => {
    expect((await DELETE(`${TEAM}/Teams(${EMPTY})`, karen)).status).toBe(204);
    expect(await exists('teamapp.Teams', EMPTY)).toBe(false);
  });

  test('team met een actief lid verwijderen → 409, team en toewijzing blijven', async () => {
    const res = await DELETE(`${TEAM}/Teams(${WITH_MEMBER})`, karen);
    expect(res.status).toBe(409);
    expect(res.data.error.message).toMatch(/Archive it instead/);
    expect(await exists('teamapp.Teams', WITH_MEMBER)).toBe(true);
    expect(await exists('teamapp.TeamAssignments', 'a3560000-0000-0000-0000-000000000001')).toBe(true);
  });

  test('team met enkel een beëindigde toewijzing verwijderen → 409 (historiek)', async () => {
    expect((await DELETE(`${TEAM}/Teams(${WITH_ENDED})`, karen)).status).toBe(409);
    expect(await exists('teamapp.Teams', WITH_ENDED)).toBe(true);
  });

  test('gearchiveerd team zonder toewijzingen mag verwijderd worden', async () => {
    expect((await DELETE(`${TEAM}/Teams(${ARCHIVED})`, karen)).status).toBe(204);
  });
});

describe('Team verwijderen door andere rollen → geweigerd', () => {
  test('Lead kan zelfs een eigen leeg team niet verwijderen', async () => {
    expect((await DELETE(`${TEAM}/Teams(${EMPTY})`, nora)).status).toBe(403);
    expect(await exists('teamapp.Teams', EMPTY)).toBe(true);
  });

  test('Admin kan een team niet verwijderen', async () => {
    expect((await DELETE(`${TEAM}/Teams(${EMPTY})`, bram)).status).toBe(403);
  });

  test('Employee heeft geen toegang tot de teamservice', async () => {
    expect((await DELETE(`${TEAM}/Teams(${EMPTY})`, as(USERS.sam))).status).toBe(403);
  });
});

describe('Team archiveren', () => {
  test('Lead archiveert een eigen team → CLOSED, toewijzingen blijven bewaard', async () => {
    const res = await POST(`${TEAM}/Teams(${WITH_MEMBER})/TeamService.archive`, {}, nora);
    expect(res.status).toBeLessThan(300);
    const row = await SELECT.one.from('teamapp.Teams').columns('status').where({ ID: WITH_MEMBER });
    expect(row.status).toBe('CLOSED');
    expect(await exists('teamapp.TeamAssignments', 'a3560000-0000-0000-0000-000000000001')).toBe(true);
  });

  test('HR archiveert een team', async () => {
    expect((await POST(`${TEAM}/Teams(${WITH_MEMBER})/TeamService.archive`, {}, karen)).status).toBeLessThan(300);
  });

  test('een gearchiveerd team opnieuw archiveren → 409', async () => {
    expect((await POST(`${TEAM}/Teams(${ARCHIVED})/TeamService.archive`, {}, karen)).status).toBe(409);
  });

  test('een gearchiveerd team krijgt geen nieuwe toewijzing → 409', async () => {
    const res = await POST(`${TEAM}/TeamAssignments`, {
      team_ID: ARCHIVED, employee_ID: EMP.sam, startDate: '2026-11-16', endDate: '2026-12-18', onMonday: true
    }, karen);
    expect(res.status).toBe(409);
  });

  test('ook via de AssignmentService (TeamPlanning) geen nieuwe toewijzing → 409', async () => {
    const res = await POST('/odata/v4/assignment/TeamAssignments', {
      team_ID: ARCHIVED, employee_ID: EMP.sam, startDate: '2026-11-16', endDate: '2026-12-18', onMonday: true
    }, karen);
    expect(res.status).toBe(409);
  });

  test('een gearchiveerd team blijft leesbaar met zijn historiek', async () => {
    const res = await GET(`${TEAM}/Teams(${ARCHIVED})`, karen);
    expect(res.status).toBe(200);
    expect(res.data.status).toBe('CLOSED');
  });
});
