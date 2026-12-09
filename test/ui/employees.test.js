import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../../app/teamapp/webapp/controller/Employees.controller.js', import.meta.url), 'utf8');

function model(data = {}) {
  return {
    setData: values => Object.assign(data, values),
    getProperty: path => data[path.slice(1)],
    setProperty: (path, value) => { data[path.slice(1)] = value; }
  };
}

test.each([
  { roles: ['HR'], canDelete: false },
  { roles: ['HR', 'Admin'], canDelete: false },
  { roles: ['Admin'], canDelete: true }
])('Employees loads assignments and sets deletion visibility for $roles', async ({ roles, canDelete }) => {
  const employeeID = '11111111-1111-1111-1111-111111111111';
  const data = {
    Employees: [{ ID: employeeID, firstName: 'Sam', lastName: 'Peeters' }],
    ProjectRoles: [{ code: 'DEV', name: 'Developer' }, { code: 'QA', name: 'Tester' }],
    EmployeeFunctions: [
      { employee_ID: employeeID, projectRole_code: 'DEV', seniority_code: 'JUNIOR' },
      { employee_ID: employeeID, projectRole_code: 'QA', seniority_code: 'SENIOR' }
    ],
    'teamCounts()': [{ employeeID, teams: 1 }],
    'teamAssignments()': [{ employeeID, teamName: 'Project Atlas', startDate: '2026-09-01', endDate: '2026-12-31', weekdays: ['MON'] }]
  };
  const api = {
    request: async url => ({ value: data[url.split('/').at(-1).split('?')[0]] || [] }),
    isAuthenticationRequired: () => false
  };
  const dateFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  let controller;
  runInNewContext(source, {
    sap: { ui: { define: (_dependencies, factory) => {
      controller = factory({ extend: (_name, methods) => methods }, null,
        { getDateInstance: () => dateFormat }, null, null, null, api);
    } } }
  });
  const models = {
    emp: model({ roleKey: 'ALL', departmentKey: 'ALL', statusKey: 'ALL' }),
    loadState: model()
  };
  const instance = Object.assign(Object.create(controller), {
    getView: () => ({ getModel: name => models[name] }),
    getOwnerComponent: () => ({ getSessionPromise: async () => ({ roles }) }),
    _text: key => key === 'dayMon' ? 'Mon' : key
  });

  await instance._load();

  expect(models.loadState.getProperty('/error')).toBe(false);
  expect(models.emp.getProperty('/canDeleteEmployee')).toBe(canDelete);
  expect(models.emp.getProperty('/canOpenCalendar')).toBe(roles.includes('HR'));
  expect(models.emp.getProperty('/visible')).toMatchObject([{
    id: employeeID,
    teams: 1,
    assignments: [{ text: 'Project Atlas · 1 Sept 2026 – 31 Dec 2026 · Mon' }]
  }]);

  models.emp.setProperty('/functionKey', 'DEV');
  models.emp.setProperty('/seniorityKey', 'SENIOR');
  instance._apply();
  expect(models.emp.getProperty('/visible')).toHaveLength(0);
  models.emp.setProperty('/seniorityKey', 'JUNIOR');
  instance._apply();
  expect(models.emp.getProperty('/visible')).toHaveLength(1);
});
