// Ticket 145 / subtaak 146 — Indienen: testskeletten.
// Eén test.todo per geautomatiseerd P1/P2-geval uit docs/test-cases-absence-flow.md (zelfde ID en scenario).
// Testdata: ./fixtures.js. Implementatie volgt in ticket 145.
import cds from '@sap/cds';
import { EMP, TYPES, USERS, as, loadFixture } from './fixtures.js';

const server = cds.test(import.meta.dirname + '/../..');
const { POST } = server;
const ABSENCE = '/odata/v4/absence';

beforeEach(async () => {
  await server.data.reset();
  await loadFixture();
});

describe('Indienen', () => {
  test('IND-01 – Volledige dag aanvragen (Employee, P1)', async () => {
    const res = await POST(`${ABSENCE}/Absences`, {
      type_code: TYPES.vacation,
      startDate: '2027-03-15',
      endDate: '2027-03-15',
      startDayPart_code: 'FULL',
      endDayPart_code: 'FULL'
    }, as(USERS.sam));

    expect(res.status).toBe(201);
    expect(res.data.status_code).toBe('PENDING');
    expect(res.data.employee_ID).toBe(EMP.sam);
  });
  test.todo('IND-02 – Meerdere dagen, halve eerste en laatste dag (Employee, P1)');
  test.todo('IND-03 – Meerdere dagen, halve eerste dag (Employee, P1)');
  test.todo('IND-04 – Eén halve dag — Morning (Employee, P1)');
  test.todo('IND-05 – Eén halve dag — Afternoon (Employee, P1)');
  test.todo('IND-06 – Aanvraag met commentaar (Employee, P2)');
  test.todo('IND-07 – Aanvraag met bijlage (Employee, P2)');
  test.todo('IND-09 – Server zet employee en status (Employee, P1)');

  test('IND-10 – Lead dient eigen afwezigheid in (Lead, P1)', async () => {
    const res = await POST(`${ABSENCE}/Absences`, {
      type_code: TYPES.vacation,
      startDate: '2027-03-22',
      endDate: '2027-03-22',
      startDayPart_code: 'FULL',
      endDayPart_code: 'FULL'
    }, as(USERS.nora));

    expect(res.status).toBe(201);
    expect(res.data.status_code).toBe('PENDING');
    expect(res.data.employee_ID).toBe(EMP.nora);
  });
});
