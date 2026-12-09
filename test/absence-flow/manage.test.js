import cds from '@sap/cds';
import { ABS, USERS, as, loadFixture } from './fixtures.js';

const server = cds.test(import.meta.dirname + '/../..');
const { GET, POST, PATCH } = server;
const ABSENCE = '/odata/v4/absence';
const approvedID = ABS.samApprovedToChange;
const stored = id => SELECT.one.from('teamapp.Absences', id);
const withdraw = (id, user) => POST(`${ABSENCE}/Absences(${id})/AbsenceService.withdraw`, {}, as(user));
const change = async (kind, user = USERS.sam) => POST(`${ABSENCE}/requestAbsenceChange`, {
  absenceID: approvedID, expectedModifiedAt: (await stored(approvedID)).modifiedAt, kind,
  ...(kind === 'MODIFY' ? { startDate: '2027-01-11', endDate: '2027-01-12', startDayPart: 'PM' } : {})
}, as(user));
const decide = async (approve, reason = null) => POST(`${ABSENCE}/decideAbsence`, {
  absenceID: approvedID, expectedModifiedAt: (await stored(approvedID)).modifiedAt, approve, reason
}, as(USERS.karen));

beforeEach(async () => {
  await server.data.reset();
  await loadFixture();
});

describe('Beheer', () => {
  test('BEH-01 – PENDING-aanvraag bewerken en dagen herberekenen', async () => {
    const url = `${ABSENCE}/Absences(${ABS.samFullDay})`;
    const res = await PATCH(url, { startDate: '2027-01-11', endDate: '2027-01-12', endDayPart_code: 'AM', comment: 'Nieuwe periode' }, as(USERS.sam));
    expect(res.status).toBe(200);
    expect((await GET(url, as(USERS.sam))).data).toMatchObject({ comment: 'Nieuwe periode', days: 1.5, status_code: 'PENDING' });
  });

  test('BEH-02 – PENDING-aanvraag intrekken (Employee, P1)', async () => {
    // Andere gebruiker mag niet intrekken
    expect((await withdraw(ABS.samFullDay, USERS.nora)).status).toBe(403);

    // Eigenaar trekt in: PENDING -> WITHDRAWN
    expect((await withdraw(ABS.samFullDay, USERS.sam)).status).toBe(204);
    expect((await SELECT.one.from('teamapp.Absences', ABS.samFullDay)).status_code).toBe('WITHDRAWN');

    // Nog eens intrekken kan niet meer
    expect((await withdraw(ABS.samFullDay, USERS.sam)).status).toBe(409);

    // HR kan een ingetrokken aanvraag niet meer goedkeuren
    const approve = await PATCH(`${ABSENCE}/Absences(${ABS.samFullDay})`, { status_code: 'APPROVED' }, as(USERS.karen));
    expect(approve.status).toBe(409);
    expect((await SELECT.one.from('teamapp.Absences', ABS.samFullDay)).status_code).toBe('WITHDRAWN');
  });
  test('BEH-03 – INCOMPLETE-aanvraag intrekken', async () => {
    await UPDATE('teamapp.Absences', ABS.samFullDay).set({ status_code: 'INCOMPLETE' });
    expect((await withdraw(ABS.samFullDay, USERS.sam)).status).toBe(204);
    expect((await stored(ABS.samFullDay)).status_code).toBe('WITHDRAWN');
  });

  test('ziekte-draft zonder attest intrekken', async () => {
    await UPDATE('teamapp.Absences', ABS.samFullDay).set({ status_code: 'DRAFT' });
    expect((await withdraw(ABS.samFullDay, USERS.nora)).status).toBe(403);
    expect((await withdraw(ABS.samFullDay, USERS.sam)).status).toBe(204);
    expect((await stored(ABS.samFullDay)).status_code).toBe('WITHDRAWN');
  });

  test.each([approvedID, ABS.samRejected])('BEH-04/10 – aanvraag %s kan niet rechtstreeks worden overschreven', async id => {
    const res = await PATCH(`${ABSENCE}/Absences(${id})`, { comment: 'Nieuwe opmerking' }, as(USERS.sam));
    expect(res.status).toBe(403);
  });

  test('BEH-05/07 – aangevraagde wijziging vervangt de oude periode zodra HR goedkeurt', async () => {
    const before = await stored(approvedID);
    expect((await change('MODIFY', USERS.nora)).status).toBe(404);
    expect((await change('MODIFY')).status).toBe(204);
    expect((await change('CANCEL')).status).toBe(409);
    expect(await stored(approvedID)).toMatchObject({
      status_code: 'APPROVED', startDate: before.startDate, endDate: before.endDate,
      changeKind: 'MODIFY', requestedStartDate: '2027-01-11', requestedEndDate: '2027-01-12'
    });
    expect((await decide(true)).status).toBe(204);
    expect(await stored(approvedID)).toMatchObject({
      status_code: 'APPROVED', startDate: '2027-01-11', endDate: '2027-01-12',
      startDayPart_code: 'PM', changeKind: null
    });
    // Tweede beslissing: melding gaat over een beslissing, niet over een correctie
    const again = await decide(true);
    expect(again.status).toBe(409);
    expect(again.data.error.message).toBe('A decision has already been made on this absence. Reload to see the current status.');
    const entries = await SELECT.from('teamapp.AbsenceChanges').where({ absence_ID: approvedID });
    expect(entries).toEqual(expect.arrayContaining([
      expect.objectContaining({ event: 'CHANGE_REQUESTED', createdBy: USERS.sam }),
      expect.objectContaining({ event: 'CHANGE_APPROVED', createdBy: USERS.karen })
    ]));
  });

  test('BEH-08 – HR wijst wijziging af en laat oude periode staan', async () => {
    const before = await stored(approvedID);
    expect((await change('MODIFY')).status).toBe(204);
    expect((await decide(false, 'Probeer een andere periode.')).status).toBe(204);
    expect(await stored(approvedID)).toMatchObject({
      status_code: 'APPROVED', startDate: before.startDate, endDate: before.endDate,
      changeKind: null, changeDecisionReason: 'Probeer een andere periode.'
    });
  });

  test('BEH-06/09 – aangevraagde annulatie beëindigt de afwezigheid pas na goedkeuring', async () => {
    const before = await stored(approvedID);
    expect((await change('CANCEL')).status).toBe(204);
    expect(await stored(approvedID)).toMatchObject({
      status_code: 'APPROVED', startDate: before.startDate, endDate: before.endDate, changeKind: 'CANCEL'
    });
    expect((await decide(true)).status).toBe(204);
    expect(await stored(approvedID)).toMatchObject({ status_code: 'CANCELLED', changeKind: null });
  });
});
