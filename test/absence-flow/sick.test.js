import cds from '@sap/cds';
import { CERTIFICATE_PDF, TYPES, USERS, as, loadFixture } from './fixtures.js';

const server = cds.test(import.meta.dirname + '/../..');
const { PATCH, POST } = server;
const ABSENCE = '/odata/v4/absence';
const sam = as(USERS.sam);

beforeEach(async () => {
  await server.data.reset();
  await loadFixture();
});

describe('Ziekte', () => {
  test('ZIE-07 – ziektemelding zonder attest is een concept dat na upload kan worden ingediend', async () => {
    const today = new Date().toISOString().slice(0, 10);
    const created = await POST(`${ABSENCE}/Absences`, {
      type_code: TYPES.sick,
      startDate: today,
      endDate: today,
      startDayPart_code: 'FULL',
      endDayPart_code: 'FULL'
    }, sam);

    expect(created.status).toBe(201);
    expect(created.data.status_code).toBe('DRAFT');

    const uploaded = await PATCH(`${ABSENCE}/Absences(${created.data.ID})`, {
      attachment: CERTIFICATE_PDF,
      attachmentType: 'application/pdf',
      attachmentName: 'medical-certificate.pdf'
    }, sam);
    expect(uploaded.status).toBe(200);
    expect((await SELECT.one.from('teamapp.Absences', created.data.ID)).attachmentName)
      .toBe('medical-certificate.pdf');

    const submitted = await POST(
      `${ABSENCE}/Absences(${created.data.ID})/AbsenceService.submit`,
      {},
      sam
    );
    expect(submitted.status).toBeLessThan(300);
    expect((await SELECT.one.from('teamapp.Absences', created.data.ID)).status_code).toBe('PENDING');
  });

  test.todo('ZIE-01 – Ziekte vandaag melden (Employee, P1)');
  test.todo('ZIE-02 – Ziekte binnen 24 u na de startdatum (Employee, P1)');
  test.todo('ZIE-03 – Ziekte na 24 u geblokkeerd (Employee, P1)');
  test.todo('ZIE-04 – Grens van de 24 u (Employee, P2)');
  test.todo('ZIE-05 – Eén dag ziek zonder attest (Employee, P1)');
  test.todo('ZIE-06 – Meer dan één dag ziek zonder attest (Employee, P1)');
  test.todo('ZIE-07 – Attest achteraf toevoegen (Employee, P1)');
  test.todo('ZIE-08 – Meer dan één dag ziek met attest bij indienen (Employee, P2)');
  test.todo('ZIE-09 – HR kan INCOMPLETE niet goedkeuren (HR, P1)');
  test.todo('ZIE-10 – Drempel attest komt uit de data (Employee, P2)');
});
