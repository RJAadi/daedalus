/**
 * The scheduler: the backup per `settings.backup` (daily or weekly on Monday,
 * at `at`, keeping `retention`) and the daily cleanup at 03:30, both in the
 * server's time zone, on the injected clock.
 *
 * Each job runs when its last run (the `job_run` table) is older than its
 * latest slot, so it runs once per period, a restart doesn't repeat it, and the
 * first check after downtime catches up once. A job that has never run is due.
 * A failure is logged and counts as the run: it is retried at the next slot,
 * not on every check. The backup runs first, so it still holds what the
 * cleanup removes.
 *
 * The scheduler checks at each next slot, at least every TICK_MS (a timer can
 * fire late after the host sleeps), and reads the settings on each check. A
 * `settings` or `reset` event (a settings change, a restore) makes it check
 * again at once.
 */

import { DEFAULT_SETTINGS, HHMM, type Settings } from '@daedalus/shared';
import type { DatabaseSync } from './db/db.ts';
import type { Clock } from './config.ts';
import { emitPurged, type EventBus } from './events.ts';
import * as settingsRepo from './repo/settings.ts';
import { backupDirFor, exportZip, pruneBackups } from './backup/backup.ts';
import { runCleanup } from './backup/cleanup.ts';

export const CLEANUP_AT = '03:30';
/** Weekly backups run on Monday (0 = Sunday). */
export const WEEKLY_ON = 1;
/** The longest the scheduler waits between checks. */
export const TICK_MS = 60_000;

export type Job = 'backup' | 'cleanup';

export interface SchedulerDeps {
  db: DatabaseSync;
  dataDir: string;
  clock: Clock;
  /** The server's IANA time zone; an invalid one falls back to the host's, else UTC. */
  tz: string;
  /** Gets the cleanup's delete events, and tells the scheduler when settings change. */
  bus?: EventBus;
  /** The settings now; read on every check. Default: the stored settings. */
  settings?: () => Settings;
}

export interface Scheduler {
  /** Checks again at once (after a change that may move a slot). */
  poke(): void;
  stop(): void;
}

// ---- Wall-clock slots ---------------------------------------------------------

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(zone: string): Intl.DateTimeFormat {
  let f = formatters.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    formatters.set(zone, f);
  }
  return f;
}

/** The wall clock in `zone` at `ms`, as if that wall time were UTC. */
function wallAsUtc(ms: number, zone: string): number {
  const parts: Record<string, number> = {};
  for (const p of formatter(zone).formatToParts(new Date(ms))) parts[p.type] = Number(p.value);
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
}

/**
 * The instant at which the wall clock in `zone` reads y-m-d h:mi (day may run
 * past the month; Date.UTC carries it over). In a DST gap that is the instant
 * just after the gap; for a time that occurs twice, one of the two.
 */
function instantOf(y: number, m: number, d: number, h: number, mi: number, zone: string): number {
  const wall = Date.UTC(y, m, d, h, mi);
  const second = (ms: number) => Math.floor(ms / 1000) * 1000;
  let t = wall - (wallAsUtc(wall, zone) - second(wall));
  t = wall - (wallAsUtc(t, zone) - second(t));
  return t;
}

/**
 * The latest `hhmm` in `zone` at or before `now`: today's, else the day
 * before; with `weekday` (0 = Sunday), the latest one on that weekday.
 * An `hhmm` that isn't HH:MM uses `fallback`.
 */
export function latestSlot(now: number, zone: string, hhmm: string, fallback: string, weekday: number | null = null): number {
  const [, h, mi] = (HHMM.exec(hhmm) ?? HHMM.exec(fallback)!).map(Number);
  const wall = new Date(wallAsUtc(now, zone));
  const [y, m, d] = [wall.getUTCFullYear(), wall.getUTCMonth(), wall.getUTCDate()];
  const back = weekday === null ? 0 : (wall.getUTCDay() - weekday + 7) % 7;
  const slot = instantOf(y, m, d - back, h, mi, zone);
  return slot <= now ? slot : instantOf(y, m, d - back - (weekday === null ? 1 : 7), h, mi, zone);
}

/** The first `hhmm` in `zone` after `now` (see latestSlot). */
export function nextSlot(now: number, zone: string, hhmm: string, fallback: string, weekday: number | null = null): number {
  const [, h, mi] = (HHMM.exec(hhmm) ?? HHMM.exec(fallback)!).map(Number);
  const wall = new Date(wallAsUtc(now, zone));
  const [y, m, d] = [wall.getUTCFullYear(), wall.getUTCMonth(), wall.getUTCDate()];
  const ahead = weekday === null ? 0 : (weekday - wall.getUTCDay() + 7) % 7;
  const slot = instantOf(y, m, d + ahead, h, mi, zone);
  return slot > now ? slot : instantOf(y, m, d + ahead + (weekday === null ? 1 : 7), h, mi, zone);
}

/**
 * latestSlot and nextSlot of one rule in `zone`, worked out again only when
 * the rule changes or `now` leaves the span between them: inside it both stay
 * the same (no slot falls between), and the Intl arithmetic is most of what a
 * check costs.
 */
export function slotsFor(zone: string) {
  let rule: string | null = null;
  let latest = 0;
  let next = 0;
  return (now: number, hhmm: string, fallback: string, weekday: number | null): { latest: number; next: number } => {
    const key = `${hhmm}|${fallback}|${weekday}`;
    if (key !== rule || now < latest || now >= next) {
      rule = key;
      latest = latestSlot(now, zone, hhmm, fallback, weekday);
      next = nextSlot(now, zone, hhmm, fallback, weekday);
    }
    return { latest, next };
  };
}

/** `tz` when Intl knows it, else the host's zone, else UTC (with a warning). */
export function usableZone(tz: string): string {
  const valid = (zone: string) => {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: zone });
      return true;
    } catch {
      return false;
    }
  };
  if (valid(tz)) return tz;
  const host = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const fallback = host && valid(host) ? host : 'UTC';
  console.warn(`Time zone "${tz}" is not an IANA time zone name; the scheduler uses ${fallback}.`);
  return fallback;
}

// ---- Last runs ------------------------------------------------------------------

export function lastRun(db: DatabaseSync, job: Job): number | null {
  const row = db.prepare('SELECT ran_at FROM job_run WHERE job = ?').get(job) as { ran_at: number } | undefined;
  return row ? row.ran_at : null;
}

function recordRun(db: DatabaseSync, job: Job, now: number): void {
  db.prepare('INSERT INTO job_run (job, ran_at) VALUES (?, ?) ON CONFLICT(job) DO UPDATE SET ran_at = excluded.ran_at').run(
    job,
    now
  );
}

// ---- Scheduler ------------------------------------------------------------------

export function startScheduler(deps: SchedulerDeps): Scheduler {
  const { db, dataDir, clock, bus } = deps;
  const tz = usableZone(deps.tz);
  const readSettings = deps.settings ?? (() => settingsRepo.get(db));

  /** The backup's slot rule under `settings`, or null when backups are off. */
  function backupRule(settings: Settings): { at: string; weekday: number | null } | null {
    const { schedule, at } = settings.backup;
    if (schedule === 'off') return null;
    return { at, weekday: schedule === 'weekly' ? WEEKLY_ON : null };
  }

  /** Runs `fn` when `job` hasn't run since `slot`, and records the run even if it throws. */
  function runIfDue(job: Job, slot: number, now: number, fn: () => void): void {
    const last = lastRun(db, job);
    if (last !== null && last >= slot) return;
    try {
      fn();
    } catch (error) {
      console.error(`Scheduled ${job} failed:`, error);
    } finally {
      recordRun(db, job, now);
    }
  }

  const backupSlots = slotsFor(tz);
  const cleanupSlots = slotsFor(tz);

  /** Runs what is due at `now`; returns when the next slot is. */
  function check(now: number, settings: Settings): number {
    const backup = backupRule(settings);
    const cleanup = cleanupSlots(now, CLEANUP_AT, CLEANUP_AT, null);
    let next = cleanup.next;
    if (backup) {
      const slots = backupSlots(now, backup.at, DEFAULT_SETTINGS.backup.at, backup.weekday);
      next = Math.min(next, slots.next);
      runIfDue('backup', slots.latest, now, () => {
        exportZip(db, dataDir, now);
        pruneBackups(backupDirFor(dataDir), settings.backup.retention);
      });
    }
    runIfDue('cleanup', cleanup.latest, now, () => {
      const report = runCleanup(db, dataDir, now, settings);
      if (bus) {
        emitPurged(bus, report.purged);
        for (const id of report.diagrams) bus.emit({ type: 'delete', entity: 'diagram', id });
      }
    });
    return next;
  }

  let stopped = false;
  let timer: unknown = null;

  function arm(delay: number): void {
    if (stopped) return;
    if (timer !== null) clock.clearTimeout(timer);
    timer = clock.setTimeout(tick, Math.max(0, delay));
  }

  function tick(): void {
    timer = null;
    if (stopped) return;
    const now = clock.now();
    let next = now + TICK_MS;
    try {
      next = Math.min(next, check(now, readSettings()));
    } catch (error) {
      console.error('Scheduler check failed:', error);
    }
    arm(next - now);
  }

  const unsubscribe = bus?.subscribe((event) => {
    if (event.type === 'settings' || event.type === 'reset') arm(0);
  });

  // The first check (and any catch-up) runs right after start, not inside it
  arm(0);

  return {
    poke: () => arm(0),
    stop() {
      stopped = true;
      if (timer !== null) clock.clearTimeout(timer);
      timer = null;
      unsubscribe?.();
    },
  };
}
