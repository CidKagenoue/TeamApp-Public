// Ticket 143 — formatters van My Absences (app/teamapp/webapp/model/formatter.js).
// formatter.js is een UI5-module zonder dependencies; een minimale shim voor sap.ui.define laadt hem in Jest.

let formatter;
globalThis.sap = { ui: { define: (deps, factory) => { formatter = factory(); } } };
await import('../../app/teamapp/webapp/model/formatter.js');

// Zelfde teksten als i18n.properties
const TEXTS = {
  partAM: 'AM', partPM: 'PM', daysOne: '{0} day', daysOther: '{0} days',
  projectSeniorityAndRole: '{0} {1}', projectCandidateWithLevel: '{0} · {1}',
  projectSeniorityNotSet: 'Seniority not set', projectNoAssignmentRole: 'No project role recorded'
};
const bundle = { getText: (key, args = []) => TEXTS[key].replace(/\{(\d+)\}/g, (_, index) => args[index]) };

describe('project seniority labels', () => {
  test.each([
    ['Frontend developer', 'Senior', 'Senior Frontend developer'],
    ['Full-stack developer', 'Medior', 'Medior Full-stack developer'],
    ['Backend developer', null, 'Backend developer · Seniority not set']
  ])('%s with level %s keeps the function in the label', (role, level, expected) => {
    expect(formatter.projectQualification(role, level, bundle)).toBe(expected);
    expect(formatter.projectStaffRole(role, level, null, bundle)).toBe(expected);
  });

  test('staffing with a fallback shows both the project role and the actual qualification', () => {
    expect(formatter.projectStaffRole('Backend developer', 'Senior', 'Full-stack developer', bundle))
      .toBe('Backend developer · Senior Full-stack developer');
  });
});

describe('period — halve dagen', () => {
  test.each([
    ['volledige dag', '2026-11-12', '2026-11-12', 'FULL', 'FULL', 'Thu 12 Nov'],
    ['één dag voormiddag', '2026-10-09', '2026-10-09', 'FULL', 'AM', 'Fri 9 Oct AM'],
    ['één dag namiddag', '2026-10-26', '2026-10-26', 'PM', 'FULL', 'Mon 26 Oct PM'],
    ['meerdere dagen, halve eerste dag', '2026-10-14', '2026-10-16', 'PM', 'FULL', 'Wed 14 Oct PM – Fri 16 Oct'],
    ['meerdere dagen, halve laatste dag', '2026-10-19', '2026-10-20', 'FULL', 'AM', 'Mon 19 Oct – Tue 20 Oct AM'],
    ['meerdere dagen, halve eerste en laatste dag', '2026-10-21', '2026-10-23', 'PM', 'AM', 'Wed 21 Oct PM – Fri 23 Oct AM'],
    ['over een weekend', '2026-10-30', '2026-11-03', 'FULL', 'FULL', 'Fri 30 Oct – Tue 3 Nov']
  ])('%s', (_, start, end, startPart, endPart, expected) => {
    expect(formatter.period(start, end, startPart, endPart, bundle)).toBe(expected);
  });

  test('zonder start- of einddatum → lege tekst', () => {
    expect(formatter.period(null, '2026-10-09', 'FULL', 'FULL', bundle)).toBe('');
    expect(formatter.period('2026-10-09', undefined, 'FULL', 'FULL', bundle)).toBe('');
  });

  // UI5 levert meestal "en" of "en-US"; de volgorde moet "EEE d MMM" blijven
  test.each(['en', 'en-US', 'en-GB'])('locale %s → zelfde volgorde', (locale) => {
    expect(formatter.period('2026-10-14', '2026-10-16', 'PM', 'FULL', bundle, locale)).toBe('Wed 14 Oct PM – Fri 16 Oct');
  });

  test('locale nl-BE → Nederlandse namen in dezelfde volgorde', () => {
    expect(formatter.period('2026-10-14', '2026-10-14', 'FULL', 'FULL', bundle, 'nl-BE')).toBe('wo 14 okt');
  });
});

describe('statusState en statusIcon', () => {
  test.each([
    ['DRAFT', 'Warning', 'sap-icon://edit'],
    ['INCOMPLETE', 'Warning', 'sap-icon://edit'],
    ['APPROVED', 'Success', 'sap-icon://accept'],
    ['PENDING', 'Warning', 'sap-icon://pending'],
    ['REJECTED', 'Error', 'sap-icon://decline']
  ])('%s → %s met icoon %s', (code, state, icon) => {
    expect(formatter.statusState(code)).toBe(state);
    expect(formatter.statusIcon(code)).toBe(icon);
  });

  test('APPROVED is groen', () => {
    expect(formatter.statusState('APPROVED')).toBe('Success');
  });

  test('onbekende status → None zonder icoon', () => {
    expect(formatter.statusState('UNKNOWN')).toBe('None');
    expect(formatter.statusIcon(undefined)).toBe('');
  });
});

describe('days en submitted', () => {
  test.each([[0.5, '0.5 day'], [1, '1 day'], [2.5, '2.5 days'], [null, '']])('days(%s) → "%s"', (value, expected) => {
    expect(formatter.days(value, bundle)).toBe(expected);
  });

  test('submitted toont dag, maand en jaar', () => {
    expect(formatter.submitted('2026-10-06T09:00:00Z')).toBe('6 Oct 2026');
    expect(formatter.submitted(null)).toBe('');
  });
});
