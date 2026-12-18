/**
 * Dates and times as the picker shows and reads them, in the app's formats
 * rather than the browser's: a 24-hour "16:39" (or "4:39 PM" when Settings
 * asks for 12 hours) and a date written short, "Sun 13
 * Dec", with the year when it isn't this one. Typed text is read day first,
 * in the forms people write: "20/12", "20 Dec", "Dec 20", "2026-12-20",
 * "tomorrow"; "930", "9:30", "21.30", "9:30 pm". Without a year, a date ahead
 * (a time ahead) that has passed rolls to next year; a plain date field doesn't.
 */

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const dateFormat = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

const pad = (n: number) => String(n).padStart(2, '0');

/** "HH:MM" (24 h) as the picker shows it. */
export function formatTimeText(time: string, hour12 = false): string {
  if (!hour12) return time;
  const [h, m] = time.split(':').map(Number);
  return `${h % 12 || 12}:${pad(m)} ${h < 12 ? 'AM' : 'PM'}`;
}

/** A typed time as "HH:MM" (24 h), or null when it isn't one. */
export function parseTimeText(text: string): string | null {
  const m = /^(\d{1,2})(?:[:.]?(\d{2}))?\s*(?:([ap])\.?(?:m\.?)?)?$/.exec(text.trim().toLowerCase());
  if (!m) return null;
  let h = Number(m[1]);
  const min = m[2] === undefined ? 0 : Number(m[2]);
  if (min > 59) return null;
  if (m[3]) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (m[3] === 'p' ? 12 : 0);
  } else if (h > 23) return null;
  return `${pad(h)}:${pad(min)}`;
}

/** "YYYY-MM-DD" as the picker shows it: "Sun 13 Dec", with the year ("Mon 4 Jan 2027") when it isn't `today`'s. */
export function formatDateText(date: string, today?: string): string {
  const [y, mo, d] = date.split('-').map(Number);
  const text = dateFormat.format(Date.UTC(y, mo - 1, d)).replace(',', '');
  return today && today.slice(0, 4) === date.slice(0, 4) ? text.replace(/ \d{4}$/, '') : text;
}

function iso(y: number, mo: number, d: number): string | null {
  const at = new Date(Date.UTC(y, mo - 1, d));
  if (at.getUTCFullYear() !== y || at.getUTCMonth() !== mo - 1 || at.getUTCDate() !== d) return null;
  return `${y}-${pad(mo)}-${pad(d)}`;
}

function month(word: string): number | null {
  const i = MONTHS.findIndex((name) => word.length >= 3 && name.startsWith(word));
  return i < 0 ? null : i + 1;
}

/**
 * A typed date as "YYYY-MM-DD", or null when it isn't one. `today` is
 * "YYYY-MM-DD" on the user's clock. A date typed without a year is this
 * year's; when `future` (a time ahead), one that has
 * already passed this year means next year's.
 */
export function parseDateText(text: string, today: string, { future = true }: { future?: boolean } = {}): string | null {
  const s = text
    .trim()
    .toLowerCase()
    .replace(/^(sun|mon|tue|wed|thu|fri|sat)[a-z]*\.?,?\s+/, '');
  const [ty, tm, td] = today.split('-').map(Number);
  if (s === 'today') return today;
  if (s === 'tomorrow') {
    const next = new Date(Date.UTC(ty, tm - 1, td + 1));
    return iso(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate());
  }

  let d: number;
  let mo: number | null;
  let y: number | null = null;
  let m: RegExpExecArray | null;
  if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s))) [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  else if ((m = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{4}|\d{2}))?$/.exec(s))) {
    [d, mo] = [Number(m[1]), Number(m[2])];
    if (m[3]) y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  } else if ((m = /^(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]+)\.?,?(?:\s+(\d{4}))?$/.exec(s))) {
    [d, mo] = [Number(m[1]), month(m[2])];
    if (m[3]) y = Number(m[3]);
  } else if ((m = /^([a-z]+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?(?:\s+(\d{4}))?$/.exec(s))) {
    [mo, d] = [month(m[1]), Number(m[2])];
    if (m[3]) y = Number(m[3]);
  } else return null;
  if (mo === null) return null;

  if (y !== null) return iso(y, mo, d);
  const thisYear = iso(ty, mo, d);
  if (!future) return thisYear;
  // 29 Feb in a year without one, or a day already gone: next year's
  if (thisYear === null) return iso(ty + 1, mo, d);
  return thisYear < today ? iso(ty + 1, mo, d) : thisYear;
}
