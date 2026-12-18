/**
 * Wall-clock dates and times in the effective time zone, for date and time
 * inputs. Instants stay epoch milliseconds; only the editors speak wall clock.
 */

export interface WallClock {
  /** YYYY-MM-DD */
  date: string;
  /** HH:MM, 24 h */
  time: string;
  /** 0 = Sunday */
  weekday: number;
}

const formats = new Map<string, Intl.DateTimeFormat>();

function partsFormat(tz: string): Intl.DateTimeFormat {
  let f = formats.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      weekday: 'short',
    });
    formats.set(tz, f);
  }
  return f;
}

const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function fields(epochMs: number, tz: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of partsFormat(tz).formatToParts(epochMs)) out[p.type] = p.value;
  return out;
}

/** How far the zone's wall clock is ahead of UTC at an instant, in ms. */
function offsetAt(epochMs: number, tz: string): number {
  const f = fields(epochMs, tz);
  const asUtc = Date.UTC(+f.year, +f.month - 1, +f.day, +f.hour, +f.minute, +f.second);
  return asUtc - Math.floor(epochMs / 1000) * 1000;
}

/** The date, time and weekday an instant shows on a clock in `tz`. */
export function wallClock(epochMs: number, tz: string): WallClock {
  const f = fields(epochMs, tz);
  return { date: `${f.year}-${f.month}-${f.day}`, time: `${f.hour}:${f.minute}`, weekday: WEEKDAYS[f.weekday] ?? 0 };
}

/**
 * The instant a wall-clock date and time names in `tz`, or null when the input
 * is malformed. A time skipped by a DST change resolves forward; a repeated one
 * resolves to its later occurrence.
 */
export function fromWallClock(date: string, time: string, tz: string): number | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const t = /^(\d{2}):(\d{2})$/.exec(time);
  if (!d || !t) return null;
  const [y, mo, day, h, mi] = [+d[1], +d[2], +d[3], +t[1], +t[2]];
  if (mo < 1 || mo > 12 || day < 1 || day > 31 || h > 23 || mi > 59) return null;
  const local = Date.UTC(y, mo - 1, day, h, mi);
  if (new Date(local).getUTCDate() !== day) return null;
  let at = local - offsetAt(local, tz);
  const second = offsetAt(at, tz);
  if (second !== offsetAt(local, tz)) at = local - second;
  return at;
}

/** The instant of a wall-clock time (HH:MM) some days from today, as days go in `tz`; null when malformed. */
export function dayAt(now: number, offsetDays: number, hhmm: string, tz: string): number | null {
  const today = wallClock(now, tz);
  // Noon UTC on today's date, so adding whole days never slips over a date line
  const base = fromWallClock(today.date, '12:00', 'UTC')! + offsetDays * 86_400_000;
  return fromWallClock(new Date(base).toISOString().slice(0, 10), hhmm, tz);
}
