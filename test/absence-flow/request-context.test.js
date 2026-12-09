import cds from '@sap/cds';
import { ABS, EMP, TYPES, USERS, as, loadFixture } from './fixtures.js';

// #422 – Context bij een aanvraag voor HR (enkel informatief)
const server = cds.test(import.meta.dirname + '/../..');
const { GET } = server;
const ABSENCE = '/odata/v4/absence';
const karen = as(USERS.karen);
const teamID = 'c5000000-0000-0000-0000-000000000001';
const LATE = 'b5000000-0000-0000-0000-000000000001';
const SICK_AFTERWARDS = 'b5000000-0000-0000-0000-000000000005';

const context = (id, user = karen) => GET(`${ABSENCE}/requestContext(absenceID=${id})`, user);

const assignment = (n, employee_ID) => ({
  ID: `d5000000-0000-0000-0000-00000000000${n}`, employee_ID, team_ID: teamID,
  startDate: '2026-01-01', endDate: '2026-12-31',
  onMonday: true, onTuesday: true, onWednesday: true, onThursday: true, onFriday: true
});

beforeEach(async () => {
  await server.data.reset();
  await loadFixture();
  const { Teams, TeamAssignments, Absences } = cds.entities('teamapp');
  await INSERT.into(Teams).entries({
    ID: teamID, name: 'Context team', owner_ID: EMP.nora, status: 'ACTIVE',
    startDate: '2026-01-01', endDate: '2026-12-31'
  });
  await INSERT.into(TeamAssignments).entries(
    assignment(1, EMP.sam), assignment(2, EMP.nora), assignment(3, EMP.karen)
  );
  await INSERT.into(Absences).entries(
    // Vakantie 6 dagen vooraf ingediend (minNoticeDays = 7) → te laat
    { ID: LATE, employee_ID: EMP.sam, type_code: 'VACATION', status_code: 'PENDING',
      startDate: '2026-10-12', endDate: '2026-10-12', createdAt: '2026-10-06T09:00:00Z' },
    // Ziekte achteraf geregistreerd
    { ID: SICK_AFTERWARDS, employee_ID: EMP.sam, type_code: 'SICK', status_code: 'PENDING',
      startDate: '2026-10-05', endDate: '2026-10-05', createdAt: '2026-10-06T09:00:00Z' },
    // Collega's tijdens 14–16 okt: Nora goedgekeurd, Karen pending
    { ID: 'b5000000-0000-0000-0000-000000000002', employee_ID: EMP.nora, type_code: 'VACATION',
      status_code: 'APPROVED', startDate: '2026-10-15', endDate: '2026-10-15' },
    { ID: 'b5000000-0000-0000-0000-000000000003', employee_ID: EMP.karen, type_code: 'ADV',
      status_code: 'PENDING', startDate: '2026-10-16', endDate: '2026-10-16' },
    // Buiten de periode: telt niet mee
    { ID: 'b5000000-0000-0000-0000-000000000004', employee_ID: EMP.nora, type_code: 'VACATION',
      status_code: 'APPROVED', startDate: '2026-10-20', endDate: '2026-10-20' }
  );
});

test('op tijd ingediende vakantie: saldo-schatting en collega\'s in dezelfde periode', async () => {
  const res = await context(ABS.samMultiHalfStart);
  expect(res.status).toBe(200);
  expect(res.data).toMatchObject({
    lateRequest: false,
    registeredAfterwards: false,
    days: 2.5,
    balanceAfterApproval: 16, // 20 − 1,5 goedgekeurd − 2,5 deze aanvraag
    balanceIsEstimate: true,
    teamColleaguesAbsent: 1,
    teamColleaguesPending: 1,
    hasAttachment: false
  });
});

test('te laat ingediende vakantie', async () => {
  const res = await context(LATE);
  expect(res.data).toMatchObject({ lateRequest: true, registeredAfterwards: false });
});

test('gebruikt het persoonlijke jaarsaldo en telt bedrijfssluitingen niet mee', async () => {
  await INSERT.into('teamapp.LeaveEntitlements').entries({
    employee_ID: EMP.sam, type_code: 'VACATION', year: 2026, days: 25
  });
  const previous = cds.env.teamapp;
  cds.env.teamapp = { ...previous, nonWorkingDates: ['2026-10-15'] };
  try {
    const res = await context(ABS.samMultiHalfStart);
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({ days: 1.5, balanceAfterApproval: 22, balanceIsEstimate: false });
  } finally {
    cds.env.teamapp = previous;
  }
});

test('achteraf geregistreerde ziekte heeft geen saldo', async () => {
  const res = await context(SICK_AFTERWARDS);
  expect(res.data).toMatchObject({
    lateRequest: false, registeredAfterwards: true, balanceAfterApproval: null, balanceIsEstimate: false,
    hasAttachment: false, certificateMissing: true
  });
  expect(res.data.balances.find(row => row.typeCode === 'SICK')).toMatchObject({
    allowance: null, approved: 2, pending: 4, remaining: null, isEstimate: false
  });
});

test('gebruikt een persoonlijk ziekterecht als HR het heeft ingesteld', async () => {
  await INSERT.into('teamapp.LeaveEntitlements').entries({
    employee_ID: EMP.sam, type_code: 'SICK', year: 2026, days: 6
  });
  const res = await context(SICK_AFTERWARDS);
  expect(res.data.balances.find(row => row.typeCode === 'SICK')).toMatchObject({
    allowance: 6, approved: 2, pending: 4, remaining: 4, isEstimate: false
  });
  expect(res.data.balanceAfterApproval).toBe(3);
});

test('ADV telt alleen dagen in het relevante kwartaal en gebruikt het persoonlijke kwartaaltegoed indien aanwezig', async () => {
  await INSERT.into('teamapp.Absences').entries([
    { employee_ID: EMP.sam, type_code: 'ADV', status_code: 'APPROVED', startDate: '2026-09-28', endDate: '2026-10-01',
      endDayPart_code: 'AM' },
    { employee_ID: EMP.sam, type_code: 'ADV', status_code: 'APPROVED', startDate: '2026-07-01', endDate: '2026-07-03' }
  ]);
  const before = await context(ABS.samHalfDayAM);
  expect(before.data.balances.find(row => row.typeCode === 'ADV')).toMatchObject({
    periodStart: '2026-10-01', periodEnd: '2026-12-31', allowance: 3, approved: 0.5, pending: 1,
    remaining: 2.5, isEstimate: true
  });
  expect(before.data.balanceAfterApproval).toBe(2);

  await INSERT.into('teamapp.QuarterlyLeaveEntitlements').entries({
    employee_ID: EMP.sam, type_code: 'ADV', year: 2026, quarter: 4, days: 5
  });
  const configured = await context(ABS.samHalfDayAM);
  expect(configured.data.balances.find(row => row.typeCode === 'ADV')).toMatchObject({
    allowance: 5, approved: 0.5, pending: 1, remaining: 4.5, isEstimate: false
  });
  expect(configured.data.balanceAfterApproval).toBe(4);
});
test('bijlage is zichtbaar en te openen voor HR', async () => {
  const res = await context(ABS.samSickWithCertificate);
  expect(res.data).toMatchObject({ hasAttachment: true, certificateMissing: false, attachmentName: 'medical-certificate.pdf' });
  const file = await GET(`${ABSENCE}/Absences(${ABS.samSickWithCertificate})/attachment`, karen);
  expect(file.status).toBe(200);
});

test('een aanvraag uit een vorig jaar houdt zijn eigen saldo en geeft daarnaast het huidige saldo', async () => {
  const id = cds.utils.uuid();
  const year = new Date().getUTCFullYear();
  await INSERT.into('teamapp.Absences').entries({
    ID: id, employee_ID: EMP.sam, type_code: 'SICK', status_code: 'APPROVED',
    startDate: `${year - 1}-03-02`, endDate: `${year - 1}-03-05`
  });
  const res = await context(id);
  expect(res.data.balances.find(row => row.typeCode === 'SICK').periodStart).toBe(`${year - 1}-01-01`);
  expect(res.data.currentBalances.find(row => row.typeCode === 'SICK').periodStart).toBe(`${year}-01-01`);
});

test('toont een overlap met een andere eigen afwezigheid, halve dagen AM + PM niet', async () => {
  const { Absences } = cds.entities('teamapp');
  const row = (n, startDayPart_code, endDayPart_code) => ({
    ID: `b5100000-0000-0000-0000-00000000000${n}`, employee_ID: EMP.sam, type_code: TYPES.vacation, status_code: 'PENDING',
    startDate: '2027-02-01', endDate: '2027-02-01', startDayPart_code, endDayPart_code
  });
  await INSERT.into(Absences).entries(row(1, 'FULL', 'AM'), row(2, 'PM', 'FULL'));
  expect((await context(row(2).ID)).data.ownOverlap).toBe(false);
  await INSERT.into(Absences).entries(row(3, 'FULL', 'FULL'));
  expect((await context(row(2).ID)).data.ownOverlap).toBe(true);
});

test('enkel HR ziet de context', async () => {
  expect((await context(ABS.samMultiHalfStart, as(USERS.sam))).status).toBe(403);
  expect((await context(ABS.samMultiHalfStart, as(USERS.nora))).status).toBe(403);
});

test('onbekende aanvraag geeft 404', async () => {
  const res = await context('b5000000-0000-0000-0000-000000000099');
  expect(res.status).toBe(404);
});
