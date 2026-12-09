import { jest } from '@jest/globals';
import { todayIso } from '../srv/lib/incomplete-absence.js';

// "Vandaag" volgt de Belgische datum, niet UTC
afterEach(() => jest.useRealTimers());

test.each([
  ['2026-12-05T23:30:00Z', '2026-12-06'], // winter: 00:30 in Brussel
  ['2026-07-01T22:30:00Z', '2026-07-02'], // zomer: 00:30 in Brussel
  ['2026-12-05T10:00:00Z', '2026-12-05']
])('todayIso op %s → %s', (now, expected) => {
  jest.useFakeTimers({ now: new Date(now) });
  expect(todayIso()).toBe(expected);
});
