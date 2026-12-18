/**
 * The date and time picker speaks the app's formats, not the browser's: the
 * time in 24 h ("16:39") unless 12 h is asked for, and the date written short
 * ("Sun 13 Dec", with the year when it isn't this one). Both fields take
 * typed text in the forms people write.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/svelte';
import DateTimePicker from '../src/ui/DateTimePicker.svelte';
import { formatDateText, formatTimeText, parseDateText, parseTimeText } from '../src/ui/dateTimeText.ts';
import { fromWallClock } from '../src/lib/zoned.ts';

const TZ = 'Europe/Amsterdam';
const AT = fromWallClock('2026-12-13', '16:39', TZ)!; // a Sunday
const TODAY = '2026-12-13';

afterEach(() => (document.body.innerHTML = ''));

describe('date and time text', () => {
  it('writes the time in 24 h, or 12 h when asked', () => {
    expect(formatTimeText('16:39', false)).toBe('16:39');
    expect(formatTimeText('09:05', false)).toBe('09:05');
    expect(formatTimeText('16:39', true)).toBe('4:39 PM');
    expect(formatTimeText('00:15', true)).toBe('12:15 AM');
  });

  it('reads the times people type', () => {
    for (const [text, time] of [
      ['16:39', '16:39'], ['9:05', '09:05'], ['0905', '09:05'], ['930', '09:30'], ['17', '17:00'], ['9', '09:00'],
      ['21.30', '21:30'], ['4:39 PM', '16:39'], ['4:39pm', '16:39'], ['12 am', '00:00'], ['12:30 PM', '12:30'], ['9p', '21:00'],
    ] as const) expect(parseTimeText(text), text).toBe(time);
    for (const bad of ['', '25:00', '12:60', '13 pm', 'soon', '1:2:3']) expect(parseTimeText(bad), bad).toBeNull();
  });

  it('writes the date with its weekday, and the year when it is not this one', () => {
    expect(formatDateText('2026-12-13', TODAY)).toBe('Sun 13 Dec');
    expect(formatDateText('2027-01-04', TODAY)).toBe('Mon 4 Jan 2027');
    expect(formatDateText('2027-01-04')).toBe('Mon 4 Jan 2027');
  });

  it('reads the dates people type, day first', () => {
    for (const [text, date] of [
      ['2026-12-20', '2026-12-20'], ['20/12/2026', '2026-12-20'], ['20/12', '2026-12-20'], ['20.12.26', '2026-12-20'],
      ['20 Dec', '2026-12-20'], ['20 december 2026', '2026-12-20'], ['Dec 20', '2026-12-20'], ['Sun 20 Dec 2026', '2026-12-20'],
      ['today', '2026-12-13'], ['Tomorrow', '2026-12-14'], ['4 Jan', '2027-01-04'], ['4/1', '2027-01-04'],
    ] as const) expect(parseDateText(text, TODAY), text).toBe(date);
    for (const bad of ['', '31/2', '32 Dec', '13/13', 'someday']) expect(parseDateText(bad, TODAY), bad).toBeNull();
  });

  it('reads a past date without a year as this year\'s when it needn\'t be ahead (a date field), and as next year\'s for a time ahead', () => {
    // A time ahead (a scheduled backup, say): 4 Jan has passed, so it is next year's
    expect(parseDateText('4 Jan', TODAY)).toBe('2027-01-04');
    expect(parseDateText('4/1', TODAY, { future: true })).toBe('2027-01-04');
    // A date field records any day: 4 Jan is this year's
    for (const text of ['4 Jan', '4/1', 'Jan 4', 'Sun 4 Jan']) expect(parseDateText(text, TODAY, { future: false }), text).toBe('2026-01-04');
    expect(parseDateText('20 Dec', TODAY, { future: false })).toBe('2026-12-20');
    expect(parseDateText('4 Jan 2025', TODAY, { future: false })).toBe('2025-01-04');
  });
});

describe('DateTimePicker', () => {
  it('shows a 24-hour time and the app date, not the browser\'s', () => {
    const { getByRole } = render(DateTimePicker, { props: { value: AT, tz: TZ, now: AT, onchange: vi.fn() } });
    expect((getByRole('textbox', { name: 'Time' }) as HTMLInputElement).value).toBe('16:39');
    expect((getByRole('textbox', { name: 'Date' }) as HTMLInputElement).value).toBe('Sun 13 Dec');
  });

  it('shows a 12-hour time when Settings asks for one', () => {
    const { getByRole } = render(DateTimePicker, { props: { value: AT, tz: TZ, now: AT, hour12: true, onchange: vi.fn() } });
    expect((getByRole('textbox', { name: 'Time' }) as HTMLInputElement).value).toBe('4:39 PM');
  });

  it('takes a typed time and date, and tidies them on leaving the field', async () => {
    const onchange = vi.fn();
    const { getByRole } = render(DateTimePicker, { props: { value: AT, tz: TZ, now: AT, onchange } });
    const time = getByRole('textbox', { name: 'Time' }) as HTMLInputElement;
    await fireEvent.input(time, { target: { value: '930' } });
    expect(onchange).toHaveBeenLastCalledWith(fromWallClock('2026-12-13', '09:30', TZ));
    await fireEvent.blur(time);
    expect(time.value).toBe('09:30');
    const date = getByRole('textbox', { name: 'Date' }) as HTMLInputElement;
    await fireEvent.input(date, { target: { value: '20/12' } });
    expect(onchange).toHaveBeenLastCalledWith(fromWallClock('2026-12-20', '09:30', TZ));
  });

  it('says what it wants when the text is not a time', async () => {
    const onchange = vi.fn();
    const { getByRole, findByText } = render(DateTimePicker, { props: { value: AT, tz: TZ, now: AT, onchange } });
    const time = getByRole('textbox', { name: 'Time' });
    await fireEvent.input(time, { target: { value: '25:00' } });
    await fireEvent.blur(time);
    expect(onchange).not.toHaveBeenCalled();
    expect(time.getAttribute('aria-invalid')).toBe('true');
    expect(await findByText('Type a time, such as 17:30')).toBeTruthy();
  });

  it('with no value, a typed date shows the time it is saved with', async () => {
    const onchange = vi.fn();
    const { getByRole } = render(DateTimePicker, { props: { value: null, tz: TZ, now: AT, onchange } });
    const time = getByRole('textbox', { name: 'Time' }) as HTMLInputElement;
    expect(time.value).toBe('');
    await fireEvent.input(getByRole('textbox', { name: 'Date' }), { target: { value: '20/12' } });
    expect(onchange).toHaveBeenLastCalledWith(fromWallClock('2026-12-20', '09:00', TZ));
    expect(time.value).toBe('09:00');
  });

  it('with no value and a 12-hour clock, the time it fills in reads 9:00 AM', async () => {
    const { getByRole } = render(DateTimePicker, { props: { value: null, tz: TZ, now: AT, hour12: true, onchange: vi.fn() } });
    await fireEvent.input(getByRole('textbox', { name: 'Date' }), { target: { value: '20/12' } });
    expect((getByRole('textbox', { name: 'Time' }) as HTMLInputElement).value).toBe('9:00 AM');
  });

  it('a date field (no time, not ahead) keeps a past day in this year', async () => {
    const onchange = vi.fn();
    const { getByRole } = render(DateTimePicker, { props: { value: null, tz: TZ, now: AT, withTime: false, future: false, onchange } });
    await fireEvent.input(getByRole('textbox', { name: 'Date' }), { target: { value: '4 Jan' } });
    expect(onchange).toHaveBeenLastCalledWith(fromWallClock('2026-01-04', '00:00', TZ));
  });
});
