import cds from '@sap/cds';
import { USERS, EMP, ABS, TYPE, loadFixture, as } from './fixtures.js';

// Ticket 142 / subtaak 147 — HR-rechten (mocked user: Employee + HR).

const server = cds.test(import.meta.dirname + '/../..');
const { GET, POST, PATCH, DELETE } = server;

const ABSENCE = '/odata/v4/absence';
const ADMIN = '/odata/v4/admin';
const karen = as(USERS.karen);

const row = (id, ...columns) => SELECT.one.from('teamapp.Absences', id).columns(...columns);
const hrAbsence = (id, user = karen) => GET(`${ABSENCE}/HRAbsences(${id})`, user);

beforeEach(async () => {
  await server.data.reset();
  await loadFixture();
});

describe('HR — alle aanvragen zien inclusief type', () => {
  test('lijst bevat aanvragen van andere employees met type en comment', async () => {
    const res = await GET(`${ABSENCE}/Absences`, karen);
    expect(res.status).toBe(200);
    const lotte = res.data.value.find((a) => a.ID === ABS.lottePending);
    expect(lotte).toBeTruthy();
    expect(lotte.type_code).toBe(TYPE);
    expect(lotte.comment).toBe('lotte private reason');
  });

  test('type is op te vragen via $expand=type', async () => {
    const res = await GET(`${ABSENCE}/Absences(${ABS.lottePending})?$expand=type`, karen);
    expect(res.status).toBe(200);
    expect(res.data.type.code).toBe(TYPE);
  });
});

describe('HR — eigen en namens iemand aanvragen', () => {
  test('eigen afwezigheid aanmaken is toegestaan', async () => {
    const res = await POST(`${ABSENCE}/Absences`, { type_code: TYPE, startDate: '2027-01-11', endDate: '2027-01-12' }, karen);
    expect(res.status).toBe(201);
    expect(res.data.employee_ID).toBe(EMP.karen);
  });

  test('generieke CREATE blijft een aanvraag van de ingelogde medewerker', async () => {
    const res = await POST(`${ABSENCE}/Absences`, {
      type_code: TYPE, startDate: '2027-01-11', endDate: '2027-01-12', employee_ID: EMP.lotte
    }, karen);
    expect(res.status).toBe(201);
    expect(res.data.employee_ID).toBe(EMP.karen);
  });
});

describe('HR — registreren en corrigeren namens een medewerker', () => {
  const fields = {
    type: TYPE, startDate: '2023-10-09', endDate: '2023-10-09',
    startDayPart: 'FULL', endDayPart: 'AM', hrNote: 'Late report confirmed by HR'
  };
  const register = (data, user = karen) => POST(`${ABSENCE}/registerOnBehalf`, { ...fields, employeeID: EMP.lotte, ...data }, user);
  const correct = (data, user = karen) => POST(`${ABSENCE}/correctAbsence`, { ...fields, absenceID: ABS.lotteApproved, ...data }, user);

  test('registreert een late halve dag goedgekeurd op naam van de medewerker', async () => {
    const res = await register({});
    expect(res.status).toBe(200);
    const id = res.data.value;
    expect(await row(id, 'employee_ID', 'status_code', 'createdBy', 'hrNote')).toEqual({
      employee_ID: EMP.lotte, status_code: 'APPROVED', createdBy: USERS.karen, hrNote: fields.hrNote
    });
    expect((await hrAbsence(id)).data.hrNote).toBe(fields.hrNote);
    const ownAbsence = await GET(`${ABSENCE}/Absences(${id})`, as(USERS.lotte));
    expect(ownAbsence.status).toBe(200);
    expect(ownAbsence.data).toMatchObject({ startDate: fields.startDate, endDayPart_code: 'AM', days: 0.5 });
    expect(ownAbsence.data).not.toHaveProperty('hrNote');
  });

  test.each([USERS.sam, USERS.nora, USERS.bram])('alleen HR krijgt toegang tot registratie, correctie en notities (%s)', async (user) => {
    expect((await register({}, as(user))).status).toBe(403);
    expect((await correct({}, as(user))).status).toBe(403);
    expect((await hrAbsence(ABS.lotteApproved, as(user))).status).toBe(403);
  });

  test.each([
    { endDate: '2023-10-08' }, { startDate: '2023-02-30' }, { type: 'HOLIDAY' },
    { startDayPart: 'PM' }, { hrNote: '   ' }
  ])('weigert ongeldige registratie %j', async (data) => {
    expect((await register(data)).status).toBe(400);
  });

  test('weigert registratie voor een onbekende medewerker', async () => {
    expect((await register({ employeeID: ABS.lotteApproved })).status).toBe(404);
  });

  test('een herhaalde registratie maakt geen tweede afwezigheid aan', async () => {
    const registrationID = cds.utils.uuid();
    expect((await register({ registrationID })).data.value).toBe(registrationID);
    expect((await register({ registrationID })).data.value).toBe(registrationID);
    expect((await register({ registrationID, hrNote: 'Different registration' })).status).toBe(409);
    expect(await row(registrationID, 'hrNote')).toEqual({ hrNote: fields.hrNote });
  });

  const history = id => GET(`${ABSENCE}/HRAbsenceChanges?$filter=absenceID%20eq%20${id}`, karen);
  const revisionValue = (entry, side, field) => entry[side]?.[field] ?? entry[`${side}_${field}`];

  test('registreert de acteur en oude en nieuwe waarden bij registratie en correctie', async () => {
    const registered = await register({});
    const id = registered.data.value;
    const previous = (await hrAbsence(id)).data;
    expect((await correct({ absenceID: id, expectedModifiedAt: previous.modifiedAt, endDayPart: 'FULL', hrNote: 'Period corrected' })).status).toBe(204);
    const res = await history(id);
    expect(res.status).toBe(200);
    expect(res.data.value).toHaveLength(2);
    const first = res.data.value.find(entry => entry.event === 'REGISTERED');
    const second = res.data.value.find(entry => entry.event === 'CORRECTED');
    expect(first.createdBy).toBe(USERS.karen);
    expect(first.createdAt).toBeTruthy();
    expect(revisionValue(first, 'current', 'statusCode')).toBe('APPROVED');
    expect(revisionValue(second, 'previous', 'endDayPart')).toBe('AM');
    expect(revisionValue(second, 'current', 'endDayPart')).toBe('FULL');
    expect(revisionValue(second, 'previous', 'hrNote')).toBe(fields.hrNote);
  });

  test('slaat de afwijzing, reden en historiek samen op en toont de reden aan de eigenaar', async () => {
    const id = ABS.lottePending;
    const { modifiedAt } = (await hrAbsence(id)).data;
    const endpoint = `${ABSENCE}/decideAbsence`;
    const reason = 'Please choose a different period.';
    const decisionInput = { absenceID: id, expectedModifiedAt: modifiedAt, approve: false };
    expect((await POST(endpoint, { ...decisionInput, reason }, as(USERS.nora))).status).toBe(403);
    expect((await POST(endpoint, { ...decisionInput, reason: ' ' }, karen)).status).toBe(400);
    expect(await row(id, 'status_code', 'rejectReason')).toMatchObject({ status_code: 'PENDING', rejectReason: null });
    expect((await POST(endpoint, { ...decisionInput, reason }, karen)).status).toBe(204);
    expect((await POST(endpoint, { ...decisionInput, reason }, karen)).status).toBe(409);
    const read = `${ABSENCE}/myRejectionReason(absenceID=${id})`;
    expect((await GET(read, as(USERS.lotte))).data.value).toBe(reason);
    expect((await GET(read, as(USERS.nora))).status).toBe(404);
    expect((await GET(`${ABSENCE}/Absences(${id})`, as(USERS.lotte))).data).not.toHaveProperty('rejectReason');
    expect((await GET(`${ABSENCE}/HRAbsenceChanges`, as(USERS.lotte))).status).toBe(403);
    const changes = (await history(id)).data.value;
    const decision = changes.find(entry => entry.event === 'DECISION');
    expect(revisionValue(decision, 'previous', 'statusCode')).toBe('PENDING');
    expect(revisionValue(decision, 'current', 'statusCode')).toBe('REJECTED');
    expect(revisionValue(decision, 'current', 'rejectReason')).toBe(reason);
    expect(changes).toHaveLength(1);
  });

  test('controleert overlappende dagdelen en kan de gecorrigeerde registratie zelf uitsluiten', async () => {
    const registered = await register({});
    const id = registered.data.value;
    const teamID = cds.utils.uuid();
    await INSERT.into('teamapp.Teams').entries({ ID: teamID, name: 'Test project', owner_ID: EMP.nora });
    await INSERT.into('teamapp.TeamAssignments').entries({
      team_ID: teamID, employee_ID: EMP.lotte, startDate: fields.startDate, endDate: fields.startDate,
      selectedDates: [fields.startDate], onMonday: true, dayPart: 'PM'
    });
    const preview = (startPart, endPart, ignoreID = 'null', user = karen) => GET(
      `${ABSENCE}/hrAbsenceConflicts(employeeID=${EMP.lotte},startDate=${fields.startDate},endDate=${fields.endDate},startDayPart='${startPart}',endDayPart='${endPart}',absenceID=${ignoreID})`, user);
    expect((await preview('FULL', 'AM')).data).toMatchObject({ absence: true, projects: [] });
    expect((await preview('PM', 'FULL')).data).toMatchObject({ absence: false, projects: ['Test project'] });
    expect((await preview('FULL', 'AM', id)).data).toMatchObject({ absence: false, projects: [] });
    expect((await preview('FULL', 'AM', 'null', as(USERS.sam))).status).toBe(403);
  });

  test('corrigeert dezelfde afwezigheid en weigert een intussen verouderde versie', async () => {
    const previous = (await hrAbsence(ABS.lotteApproved)).data;
    expect((await correct({ expectedModifiedAt: previous.modifiedAt })).status).toBe(204);
    const updated = await row(ABS.lotteApproved, 'employee_ID', 'status_code', 'startDate', 'endDayPart_code', 'comment', 'modifiedBy', 'hrNote');
    expect(updated).toMatchObject({ employee_ID: EMP.lotte, status_code: 'APPROVED', startDate: fields.startDate,
      endDayPart_code: 'AM', comment: 'lotte approved', modifiedBy: USERS.karen, hrNote: fields.hrNote });
    expect((await correct({ expectedModifiedAt: previous.modifiedAt, endDayPart: 'FULL' })).status).toBe(409);
    expect((await hrAbsence(ABS.lotteApproved)).data.endDayPart_code).toBe('AM');
  });

  test.each(['PENDING', 'INCOMPLETE'])('een correctie op %s blijft wachten op een beslissing', async (status_code) => {
    const id = ABS.lottePending;
    if (status_code === 'INCOMPLETE') {
      await UPDATE('teamapp.Absences', id).set({ status_code, type_code: null, endDate: null,
        openEnded: true, knownUntil: '2023-10-09', registeredBy_ID: EMP.nora });
    }
    const { modifiedAt } = (await hrAbsence(id)).data;
    expect((await correct({ absenceID: id, expectedModifiedAt: modifiedAt })).status).toBe(204);
    expect(await row(id, 'status_code', 'openEnded', 'endDate')).toMatchObject({ status_code: 'PENDING', openEnded: false, endDate: fields.endDate });
  });

  test.each(['WITHDRAWN', 'REJECTED', 'DRAFT'])('weigert wijzigingen aan een afwezigheid met status %s', async (status_code) => {
    await UPDATE('teamapp.Absences', ABS.lotteApproved).set({ status_code });
    const { modifiedAt } = (await hrAbsence(ABS.lotteApproved)).data;
    expect((await correct({ expectedModifiedAt: modifiedAt })).status).toBe(409);
  });
});

describe('D7 — HR kan eigen aanvraag niet zelf goedkeuren', () => {
  // Te bevestigen door het team: mag HR een eigen aanvraag goedkeuren? Test verwacht nee.
  test.failing('UPDATE status_code=APPROVED op eigen PENDING-aanvraag wordt geweigerd', async () => {
    // D7 (HR, te bevestigen door het team) – zie docs/role-access-findings.md
    const res = await PATCH(`${ABSENCE}/Absences(${ABS.karenPending})`, { status_code: 'APPROVED' }, karen);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect((await row(ABS.karenPending, 'status_code')).status_code).toBe('PENDING');
  });
});

describe('HR — goedkeuren en afwijzen', () => {
  test('PENDING-aanvraag goedkeuren: status wordt APPROVED', async () => {
    const { modifiedAt } = (await hrAbsence(ABS.lottePending)).data;
    const res = await POST(`${ABSENCE}/decideAbsence`, { absenceID: ABS.lottePending, approve: true, expectedModifiedAt: modifiedAt }, karen);
    expect(res.status).toBe(204);
    expect((await row(ABS.lottePending, 'status_code')).status_code).toBe('APPROVED');
  });

  test('afwijzen zonder reden via generieke update wordt geweigerd', async () => {
    const res = await PATCH(`${ABSENCE}/Absences(${ABS.lottePending})`, { status_code: 'REJECTED' }, karen);
    expect(res.status).toBe(400);
    expect((await row(ABS.lottePending, 'status_code')).status_code).toBe('PENDING');
  });

  test('een incomplete aanvraag kan niet worden goedgekeurd', async () => {
    const id = ABS.lottePending;
    await UPDATE('teamapp.Absences', id).set({ status_code: 'INCOMPLETE' });
    const { modifiedAt } = (await hrAbsence(id)).data;
    const res = await POST(`${ABSENCE}/decideAbsence`, { absenceID: id, approve: true, expectedModifiedAt: modifiedAt }, karen);
    expect(res.status).toBe(409);
  });
  test.todo('requestCertificate bij INCOMPLETE (actie bestaat nog niet, sprint 3)');
});

describe('HR — medewerkers beheren (AdminService)', () => {
  test('employees lezen is toegestaan', async () => {
    const res = await GET(`${ADMIN}/Employees`, karen);
    expect(res.status).toBe(200);
  });

  test('employee aanmaken is toegestaan', async () => {
    const res = await POST(`${ADMIN}/Employees`, {
      email: 'new.person@example.test', firstName: 'New', lastName: 'Person', role_code: 'EMPLOYEE'
    }, karen);
    expect(res.status).toBe(201);
  });

  // Teambeslissing PR #20 (feature/employee-list): HR mag rollen van anderen wijzigen, niet de eigen rol
  test('rol van een andere medewerker wijzigen is toegestaan', async () => {
    const res = await PATCH(`${ADMIN}/Employees(${EMP.sam})`, { role_code: 'LEAD' }, karen);
    expect(res.status).toBe(200);
    expect((await SELECT.one.from('teamapp.Employees', EMP.sam).columns('role_code')).role_code).toBe('LEAD');
  });

  test('eigen rol wijzigen wordt geweigerd', async () => {
    const res = await PATCH(`${ADMIN}/Employees(${EMP.karen})`, { role_code: 'ADMIN' }, karen);
    expect(res.status).toBe(400);
    expect((await SELECT.one.from('teamapp.Employees', EMP.karen).columns('role_code')).role_code).toBe('HR');
  });

  test('HR kan een medewerker met afwezigheden niet verwijderen', async () => {
    const res = await DELETE(`${ADMIN}/Employees(${EMP.sam})`, karen);
    expect(res.status).toBe(403);
    expect(await SELECT.one.from('teamapp.Employees', EMP.sam)).toBeTruthy();
  });

  test('rollen wijzigen wordt geweigerd', async () => {
    const res = await POST(`${ADMIN}/Roles`, { code: 'HACK', name: 'Hack' }, karen);
    expect(res.status).toBe(403);
  });
});
