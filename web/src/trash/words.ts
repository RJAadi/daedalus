/**
 * What a Trash row says: its name ("Untitled page" for a page with none),
 * where the item was ("Page in Work › Identity",
 * "Section in Work · 4 pages", "Notebook · 2 sections, 11 pages"), when it
 * was deleted ("Deleted 16 Dec 2026 · 14:20") and how long it has left
 * before the daily cleanup deletes it for good ("28 days left").
 */

import type { TrashEntry } from '@daedalus/shared';
import { formatDayTime } from '../lib/dates.ts';
import { count } from '../lib/words.ts';

const DAY_MS = 86_400_000;

const KIND = { notebook: 'Notebook', section: 'Section', page: 'Page' } as const;

/** Its name; a page with none is "Untitled page" (as the page list says), here and in what Trash asks and says. */
export function nameOf(entry: Pick<TrashEntry, 'kind' | 'name'>): string {
  return entry.name || `Untitled ${entry.kind}`;
}

/** Where it was, and what went with it. */
export function locationLine(entry: TrashEntry): string {
  const { kind, path, counts } = entry;
  const where = path.length ? `${KIND[kind]} in ${path.join(' › ')}` : KIND[kind];
  const parts: string[] = [];
  if (kind === 'notebook' && counts?.sections) parts.push(count(counts.sections, 'section'));
  if (kind !== 'page' && counts?.pages) parts.push(count(counts.pages, 'page'));
  return parts.length ? `${where} · ${parts.join(', ')}` : where;
}

/** "Deleted 16 Dec 2026 · 14:20", in `tz` (this browser's zone when not given), on a 24-hour clock. */
export function deletedWords(iso: string, tz?: string): string {
  const when = formatDayTime(iso, tz);
  return when ? `Deleted ${when}` : '';
}

/** Whole days until it is `retentionDays` old, rounded up; 0 once it is due for the next cleanup. */
export function daysLeft(deletedAt: string, retentionDays: number, now: number): number {
  const left = Date.parse(deletedAt) + retentionDays * DAY_MS - now;
  return left > 0 ? Math.ceil(left / DAY_MS) : 0;
}

export function leftWords(days: number): string {
  return days > 0 ? `${count(days, 'day')} left` : 'Goes at the next cleanup';
}
