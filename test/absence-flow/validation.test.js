// Ticket 145 / subtaak 146 — Validatie: testskeletten.
// Eén test.todo per geautomatiseerd P1/P2-geval uit docs/test-cases-absence-flow.md (zelfde ID en scenario).
// Testdata: ./fixtures.js. Implementatie volgt in ticket 145.

describe('Validatie', () => {
  test.todo('VAL-01 – Einddatum vóór startdatum (Employee, P1)');
  test.todo('VAL-02 – Geen type (Employee, P2)');
  test.todo('VAL-03 – Geen start- of einddatum (Employee, P2)');
  test.todo('VAL-04 – Type niet aanvraagbaar (Employee, P2)');
  test.todo('VAL-05 – Ongeldige dagdeelcombinatie (Employee, P2)');
  test.todo('VAL-06 – Bijlage te groot (Employee, P2)');
  test.todo('VAL-07 – Bijlage verkeerd formaat (Employee, P2)');
  test.todo('VAL-08 – Weekenddagen tellen niet mee (Employee, P1)');
  test.todo('VAL-09 – Berekend aantal dagen in 0,5-stappen (Employee, P1)');
  test.todo('VAL-11 – Statutory/vakantie te laat aangevraagd (Employee, P2)');
});
