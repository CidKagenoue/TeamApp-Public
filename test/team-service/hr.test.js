import cds from '@sap/cds';
import { EMP, USERS, as, loadFixture } from '../absence-flow/fixtures.js';

const server = cds.test(import.meta.dirname + '/../..');
const { GET, POST, PATCH } = server;
const TEAM = '/odata/v4/team';
const karen = as(USERS.karen);

const leadTeam = 'c3000000-0000-0000-0000-000000000001';

beforeEach(async () => {
  await server.data.reset();
  await loadFixture();
  await INSERT.into('teamapp.Teams').entries({
    ID: leadTeam,
    name: 'Lead-owned team',
    owner_ID: EMP.nora,
    status: 'ACTIVE',
    startDate: '2026-01-01',
    endDate: '2026-12-31'
  });
});

describe('HR team management', () => {
  test('can create a team', async () => {
    const res = await POST(`${TEAM}/Teams`, {
      name: 'HR planning team',
      startDate: '2026-01-01',
      endDate: '2026-12-31'
    }, karen);

    expect(res.status).toBe(201);
    expect(res.data.owner_ID).toBe(EMP.karen);
  });

  test('can view and update a team owned by a lead', async () => {
    expect((await GET(`${TEAM}/Teams(${leadTeam})`, karen)).status).toBe(200);

    const res = await PATCH(`${TEAM}/Teams(${leadTeam})`, {
      name: 'Updated planning team',
      startDate: '2026-02-01',
      endDate: '2026-11-30',
      status: 'PLANNED'
    }, karen);

    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({
      ID: leadTeam,
      name: 'Updated planning team',
      startDate: '2026-02-01',
      endDate: '2026-11-30',
      status: 'PLANNED',
      owner_ID: EMP.nora
    });
  });
});
