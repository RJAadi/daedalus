import { describe, expect, it } from 'vitest';
import { formatClock, formatPageDate } from '../src/lib/dates.ts';

describe('the page date', () => {
  it('reads as the day, the date and the time on a 24-hour clock, in the given zone', () => {
    expect(formatPageDate('2026-12-18T08:41:00.000Z', 'Europe/Amsterdam')).toBe('Fri 18 Dec 2026 · 09:41');
    expect(formatPageDate('2026-12-18T23:05:00.000Z', 'Europe/Amsterdam')).toBe('Sat 19 Dec 2026 · 00:05');
    expect(formatPageDate('2027-03-01T12:00:00.000Z', 'UTC')).toBe('Mon 1 Mar 2027 · 12:00');
  });

  it('says nothing for a date it can’t read', () => {
    expect(formatPageDate('not a date', 'UTC')).toBe('');
  });
});

describe('the time of day', () => {
  it('reads HH:MM on a 24-hour clock, in the given zone (a conflict copy’s “edited here at”)', () => {
    expect(formatClock('2026-12-18T13:02:00.000Z', 'Europe/Amsterdam')).toBe('14:02');
    expect(formatClock('2026-12-18T23:05:00.000Z', 'Europe/Amsterdam')).toBe('00:05');
    expect(formatClock('nope', 'UTC')).toBe('');
  });
});
