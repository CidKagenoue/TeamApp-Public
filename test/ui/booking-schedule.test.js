let schedule;
globalThis.sap = { ui: { define: (_, factory) => { schedule = factory(); } } };
await import('../../app/teamapp/webapp/model/bookingSchedule.js');

const tenDates = [
    '2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27',
    '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'
];
const picked = (dates, dayPart = 'FULL') => dates.map((date) => ({ date, dayPart }));

test('ten picked workdays book 80 full-day hours', () => {
    expect(schedule.workload(picked(tenDates))).toEqual({ workdays: 10, fullDays: 10, halfDays: 0, total: 80 });
});

test.each(['AM', 'PM'])('a two-week %s booking covers the same days for 40 hours', (part) => {
    expect(schedule.workload(picked(tenDates, part))).toEqual({ workdays: 10, fullDays: 0, halfDays: 10, total: 40 });
});

test('sparse dates count only the picked days and allow full days mixed with half-days', () => {
    expect(schedule.workload([...picked(['2026-11-23']), ...picked(['2026-12-04'], 'PM')]))
        .toEqual({ workdays: 2, fullDays: 1, halfDays: 1, total: 12 });
    expect(schedule.workload([])).toBeNull();
});

test('the calendar month disables weekends and only requests dates within the project', () => {
    const month = schedule.monthAvailabilityRange(schedule.localDate('2026-11-01'), '2026-11-12', '2026-12-11');
    expect(month).toMatchObject({ startDate: '2026-11-12', endDate: '2026-11-30', hasWorkdays: true });
    expect(month.disabledDates.map(({ date }) => schedule.toISO(date))).toContain('2026-11-28');
    expect(month.disabledDates.map(({ date }) => schedule.toISO(date))).not.toContain('2026-11-30');
    expect(schedule.monthAvailabilityRange(schedule.localDate('2026-11-01'), '2026-11-28', '2026-11-29').hasWorkdays).toBe(false);
});

test('the calendar opens on today for an active project and on the start month for future projects', () => {
    const today = schedule.localDate('2026-11-28');
    expect(schedule.toISO(schedule.initialDate('2026-11-26', '2026-12-11', today))).toBe('2026-11-28');
    expect(schedule.toISO(schedule.initialDate('2027-01-04', '2027-02-01', today))).toBe('2027-01-04');
});

test('a calendar without a project end can display and check later months', () => {
    const today = schedule.localDate('2026-11-28');
    expect(schedule.toISO(schedule.initialDate('2026-11-26', null, today))).toBe('2026-11-28');
    const month = schedule.monthAvailabilityRange(schedule.localDate('2027-01-01'), '2026-11-26', null, ['2027-01-01']);
    expect(month).toMatchObject({ startDate: '2027-01-01', endDate: '2027-01-31', hasWorkdays: true });
    expect(month.disabledDates.map(({ date }) => schedule.toISO(date))).toContain('2027-01-01');
});

test('invalid dates, weekends and picks more than 366 days apart cannot be booked', () => {
    expect(schedule.workload(picked(['2026-02-30'])).error).toBe('projectBookingNoWorkdays');
    expect(schedule.workload(picked(['2026-11-28'], 'AM')).error).toBe('projectBookingNoWorkdays');
    expect(schedule.workload(picked(['2026-01-01', '2027-01-04'])).error).toBe('projectBookingTooLong');
});
