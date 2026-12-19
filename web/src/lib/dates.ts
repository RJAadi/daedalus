/**
 * Dates as the app writes them: a page's date under its title reads
 * "Fri 18 Dec 2026 · 09:41", in this browser's time zone, on a 24-hour clock.
 */

const formats = new Map<string, Intl.DateTimeFormat>();

function format(tz: string | undefined): Intl.DateTimeFormat {
  const key = tz ?? '';
  let f = formats.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    formats.set(key, f);
  }
  return f;
}

/** A page's date (an ISO instant), or '' when it can't be read. */
export function formatPageDate(iso: string, tz?: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  const part = Object.fromEntries(format(tz).formatToParts(at).map((p) => [p.type, p.value]));
  return `${part.weekday} ${part.day} ${part.month} ${part.year} · ${part.hour}:${part.minute}`;
}

const clocks = new Map<string, Intl.DateTimeFormat>();

/** The time of day of an ISO instant, "14:02" (24-hour), or '' when it can't be read. */
export function formatClock(iso: string, tz?: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  const key = tz ?? '';
  let f = clocks.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    clocks.set(key, f);
  }
  return f.format(at);
}

const dayTimes = new Map<string, Intl.DateTimeFormat>();

/** A day and time without the weekday, "16 Dec 2026 · 14:20" (Trash, the backups list), or '' when it can't be read. */
export function formatDayTime(iso: string, tz?: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  const key = tz ?? '';
  let f = dayTimes.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', { timeZone: tz, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    dayTimes.set(key, f);
  }
  const part = Object.fromEntries(f.formatToParts(at).map((p) => [p.type, p.value]));
  return `${part.day} ${part.month} ${part.year} · ${part.hour}:${part.minute}`;
}
