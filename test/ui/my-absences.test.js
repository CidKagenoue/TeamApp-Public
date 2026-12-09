import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { jest } from '@jest/globals';

const source = readFileSync(new URL('../../app/teamapp/webapp/controller/MyAbsences.controller.js', import.meta.url), 'utf8');

test('My Absences shares its status filter between the inbox and calendar', async () => {
  let controller;
  const storage = new Map();
  class Filter {
    constructor(path, operator, value) {
      Object.assign(this, { path, operator, value });
    }
  }
  class Sorter {
    constructor(path, descending) {
      Object.assign(this, { path, descending });
    }
  }
  runInNewContext(source, {
    localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
    sap: { ui: { define: (_dependencies, factory) => {
      controller = factory({ extend: (_name, methods) => methods }, null,
        { media: { RANGESETS: { SAP_STANDARD: 'standard' } } }, null, Filter, { EQ: 'EQ' }, Sorter);
    } } }
  });

  let years = [];
  let sorters;
  const filtersByYear = new Map();
  const viewData = {
    '/filterKey': 'ALL', '/sort': { path: 'createdAt', descending: true },
    '/narrow': true, '/calendarDay': new Date(2026, 11, 21)
  };
  const models = {
    absences: {
      setSizeLimit() {},
      getData: () => years,
      getContext: path => ({ getPath: () => path }),
      setData: data => { years = data; },
      setProperty: (property, value, context) => { context.getObject()[property] = value; }
    },
    view: {
      setSizeLimit() {},
      getProperty: path => viewData[path],
      setProperty: (path, value) => { viewData[path] = value; }
    }
  };
  const contextFor = row => ({
    getObject: () => row,
    getProperty: property => row[property],
    getModel: () => models.absences
  });
  const instance = Object.assign(Object.create(controller), {
    _text: key => key,
    getView: () => ({ getModel: name => models[name] }),
    byId: () => ({
      setPressed() {},
      getItems: () => years.map(year => ({
        getBindingContext: () => contextFor(year),
        getContent: () => [{ getBinding: () => ({
          sort: value => { sorters = value; },
          filter: value => { filtersByYear.set(year.year, value); }
        }) }]
      }))
    })
  });

  const pending = { ID: 'leave-1', startDate: '2026-12-10', status_code: 'PENDING' };
  const approved = { ID: 'leave-2', startDate: '2026-12-20', endDate: '2026-12-22', status_code: 'APPROVED',
    startDayPart_code: 'PM', endDayPart_code: 'AM', type: { name: 'Vacation' } };
  const draft = { ID: 'leave-3', startDate: '2027-01-05', status_code: 'DRAFT' };
  instance._setAbsences([pending, approved, draft], 'employee');
  expect(years.map(year => year.year)).toEqual(['2027', '2026']);
  const draftAppointment = viewData['/appointments'].find(({ id }) => id === draft.ID);
  expect(draftAppointment.phoneTitle).toBe('myAbsences.calendarType.UNSET');
  expect(sorters[0]).toMatchObject({ path: 'unread', descending: true });
  const row = years[1].items[0];
  instance._markRead(contextFor(row), row);
  expect(years[1].items.map(item => item.unread)).toEqual([false, true]);
  expect(years).toHaveLength(2);

  instance.onStatusFilterChange({ getSource: () => ({ getSelectedKey: () => 'APPROVED' }) });
  expect(years.map(year => year.matchesFilter)).toEqual([false, true]);
  expect(filtersByYear.get('2026')).toEqual([{ path: 'filterStatus', operator: 'EQ', value: 'APPROVED' }]);
  expect(viewData['/absenceCount']).toBe(3);
  instance.onDisplayModeChange('CALENDAR');
  expect(viewData['/displayMode']).toBe('CALENDAR');
  expect(viewData['/appointments']).toHaveLength(1);
  const [appointment] = viewData['/appointments'];
  expect(appointment.title).toBe('Vacation');
  expect(appointment.phoneTitle).toBe('Vacation');
  expect(appointment.start.getTime()).toBe(new Date(2026, 11, 20, 12).getTime());
  expect(appointment.end.getTime()).toBe(new Date(2026, 11, 22, 12).getTime());
  expect(viewData['/dayAppointments'].map(item => item.id)).toEqual([approved.ID]);
  const selectDay = date => instance.onCalendarDatePress({
    getParameter: name => name === 'startDate' ? date : undefined
  });
  await selectDay(new Date(2026, 11, 23));
  expect(viewData['/dayAppointments']).toHaveLength(0);
  await selectDay(new Date(2026, 11, 22));
  expect(viewData['/dayAppointments'].map(item => item.id)).toEqual([approved.ID]);
  const openDetail = jest.fn();
  instance._openAbsenceDetail = openDetail;
  await instance.onCalendarAppointmentSelect({ getParameter: () => ({ getKey: () => approved.ID }) });
  expect(openDetail.mock.calls[0][0].getPath()).toBe('/1/items/1');
  await instance.onDayAppointmentPress({
    getParameter: () => ({ getBindingContext: () => ({ getProperty: () => approved.ID }) })
  });
  expect(openDetail.mock.calls[1][0].getPath()).toBe('/1/items/1');
  instance._openAbsenceDialog = jest.fn();
  await instance.onRequestAbsence();
  expect(instance._openAbsenceDialog).toHaveBeenLastCalledWith(expect.objectContaining({
    startDate: '2026-12-22', endDate: '2026-12-22', editId: null
  }));
  instance.onStatusFilterChange({ getSource: () => ({ getSelectedKey: () => 'PENDING' }) });
  expect(viewData['/dayAppointments']).toHaveLength(0);
  viewData['/narrow'] = false;
  await instance.onCalendarDatePress({ getParameter: name => ({ startDate: new Date(2027, 0, 5) })[name] });
  expect(instance._openAbsenceDialog).toHaveBeenCalledWith(expect.objectContaining({
    startDate: '2027-01-05', endDate: '2027-01-05', editId: null
  }));

  years[1].expanded = false;
  instance._setAbsences([pending, approved, draft], 'employee');
  expect(years[1].expanded).toBe(false);
  expect(years[1].items[0].unread).toBe(false);
  instance._setAbsences([pending, approved, draft], 'another-employee');
  expect(years[1].items[0].unread).toBe(true);
  instance._setAbsences([{ ...pending, status_code: 'APPROVED', changeDecisionReason: 'Try a different period.' }, approved, draft], 'employee');
  expect(years[1].items[0]).toMatchObject({ unread: true, changeRejected: true, displayStatus: 'APPROVED' });
});
