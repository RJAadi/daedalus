import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { rmSync, writeFileSync } from 'node:fs';
import { ulid } from 'ulid';
import type { ServerEvent } from '@daedalus/shared';
import { createTestClock, makeApp, textDoc, type MakeAppResult, type TestClock } from './helpers.ts';
import { backupDirFor, listBackups } from '../src/backup/backup.ts';
import { latestSlot, lastRun, nextSlot, slotsFor, startScheduler, usableZone, type Scheduler } from '../src/scheduler.ts';
import * as notebooks from '../src/repo/notebooks.ts';
import * as sections from '../src/repo/sections.ts';
import * as pages from '../src/repo/pages.ts';
import * as boxes from '../src/repo/boxes.ts';
import * as trash from '../src/repo/trash.ts';
import * as settingsRepo from '../src/repo/settings.ts';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const ZONE = 'Europe/Amsterdam'; // UTC+1 in December
const WEEKLY_MONDAY = 1;
/** Friday 2026-12-18, 12:00 in Amsterdam. */
const START = Date.UTC(2026, 11, 18, 11, 0, 0);
/** Saturday 03:00 and 03:30 in Amsterdam. */
const BACKUP_DUE = Date.UTC(2026, 11, 19, 2, 0);
const CLEANUP_DUE = Date.UTC(2026, 11, 19, 2, 30);
const iso = (ms: number) => new Date(ms).toISOString();
const JSON_HEADERS = { 'content-type': 'application/json' };

let ctx: MakeAppResult;
let clock: TestClock;
let scheduler: Scheduler | null;
let events: ServerEvent[];

beforeEach(() => {
  ctx = makeApp({ clock: createTestClock(START) });
  clock = ctx.clock;
  scheduler = null;
  events = [];
  ctx.bus.subscribe((e) => events.push(e));
});

afterEach(async () => {
  scheduler?.stop();
  vi.restoreAllMocks();
  await ctx.close();
});

function start(): Scheduler {
  scheduler?.stop();
  scheduler = startScheduler({ db: ctx.db, dataDir: ctx.dataDir, clock, tz: ZONE, bus: ctx.bus });
  return scheduler;
}

/** Moves the clock to `ms`, running the scheduler's timers on the way. */
const advanceTo = (ms: number) => clock.advance(ms - clock.now());
const backups = () => listBackups(backupDirFor(ctx.dataDir)).map((b) => b.name);

/** A page in Trash since `deletedAt`. */
function trashedPage(deletedAt: number) {
  const nb = notebooks.create(ctx.db, { name: 'Work', color: 'blue' }, iso(START));
  const s = sections.create(ctx.db, { notebookId: nb.id, name: 'Infra', color: 'teal' }, iso(START));
  const page = pages.create(ctx.db, { sectionId: s.id, title: 'Old' }, iso(START));
  boxes.create(ctx.db, { id: ulid(), pageId: page.id, x: 0, y: 0, width: null, z: 0, doc: textDoc('old') }, iso(START));
  trash.softDelete(ctx.db, 'page', page.id, iso(deletedAt));
  return page;
}

describe('scheduler', () => {
  it('› fires cleanup at 03:30 and a daily backup at 03:00 with a fake clock', () => {
    // Past the 30-day retention from 03:20 on; the cleanup still waits for 03:30
    const page = trashedPage(CLEANUP_DUE - 30 * DAY - 10 * MIN);
    start();

    // Neither job has run yet, so both catch up once at start
    clock.advance(0);
    expect(backups()).toEqual(['daedalus-20261218-110000.zip']);
    expect(lastRun(ctx.db, 'cleanup')).toBe(START);
    expect(trash.list(ctx.db).map((e) => e.id)).toEqual([page.id]);

    advanceTo(BACKUP_DUE - 1);
    expect(backups()).toHaveLength(1);
    advanceTo(BACKUP_DUE);
    expect(backups()).toEqual(['daedalus-20261219-020000.zip', 'daedalus-20261218-110000.zip']);
    expect(lastRun(ctx.db, 'backup')).toBe(BACKUP_DUE);

    advanceTo(CLEANUP_DUE - 1);
    expect(trash.list(ctx.db)).toHaveLength(1);
    expect(lastRun(ctx.db, 'cleanup')).toBe(START);
    advanceTo(CLEANUP_DUE);
    expect(trash.list(ctx.db)).toEqual([]);
    expect(lastRun(ctx.db, 'cleanup')).toBe(CLEANUP_DUE);
    expect(events).toContainEqual({ type: 'delete', entity: 'page', id: page.id });

    // Once a day, at the same wall-clock times
    advanceTo(BACKUP_DUE + DAY - 1);
    expect(backups()).toHaveLength(2);
    advanceTo(CLEANUP_DUE + DAY);
    expect(backups()[0]).toBe('daedalus-20261220-020000.zip');
    expect(lastRun(ctx.db, 'cleanup')).toBe(CLEANUP_DUE + DAY);
  });

  it('› a restart does not repeat a run; after downtime each job catches up once', () => {
    start();
    clock.advance(0);
    advanceTo(CLEANUP_DUE + HOUR);
    expect(backups()).toHaveLength(2);

    // Restart the same day: nothing runs again
    start();
    clock.advance(10 * MIN);
    expect(backups()).toHaveLength(2);
    expect(lastRun(ctx.db, 'cleanup')).toBe(CLEANUP_DUE);

    // Down for three days, then started: one backup and one cleanup, not three
    scheduler!.stop();
    clock.advance(3 * DAY);
    const restartedAt = clock.now();
    start();
    clock.advance(0);
    expect(backups()).toHaveLength(3);
    expect(lastRun(ctx.db, 'backup')).toBe(restartedAt);
    expect(lastRun(ctx.db, 'cleanup')).toBe(restartedAt);
    clock.advance(HOUR);
    expect(backups()).toHaveLength(3);
  });

  it('› settings are read again when they change: a new time, weekly on Monday, off, and retention', async () => {
    // Checks fall half a minute off the minute, so a run on the minute shows the slot timer moved
    advanceTo(START + 30_000);
    start();
    clock.advance(0);
    expect(backups()).toHaveLength(1);

    const patch = (backup: object) =>
      ctx.app.inject({ method: 'PATCH', url: '/api/settings', headers: JSON_HEADERS, payload: { backup } });

    // 13:00 today: the change reaches the scheduler at once, without waiting for 03:00
    expect((await patch({ at: '13:00' })).statusCode).toBe(200);
    clock.advance(0);
    advanceTo(Date.UTC(2026, 11, 18, 12, 0) - 1);
    expect(backups()).toHaveLength(1);
    advanceTo(Date.UTC(2026, 11, 18, 12, 0));
    expect(backups()[0]).toBe('daedalus-20261218-120000.zip');

    // Weekly runs on Monday (the 21st) only
    expect((await patch({ schedule: 'weekly', retention: 2 })).statusCode).toBe(200);
    const MONDAY = Date.UTC(2026, 11, 21, 12, 0);
    advanceTo(MONDAY - 1);
    expect(backups()).toHaveLength(2);
    advanceTo(MONDAY);
    // ...and keeps `retention` backups
    expect(backups()).toEqual(['daedalus-20261221-120000.zip', 'daedalus-20261218-120000.zip']);

    // Off: no more backups; the cleanup still runs daily
    expect((await patch({ schedule: 'off' })).statusCode).toBe(200);
    advanceTo(MONDAY + DAY);
    expect(lastRun(ctx.db, 'cleanup')).toBe(Date.UTC(2026, 11, 22, 2, 30));
    // Past the next Monday's slot, the 28th
    advanceTo(MONDAY + 8 * DAY);
    expect(backups()).toEqual(['daedalus-20261221-120000.zip', 'daedalus-20261218-120000.zip']);
    expect(lastRun(ctx.db, 'cleanup')).toBe(Date.UTC(2026, 11, 29, 2, 30));

    // An invalid HH:MM (stored before the schema checked it) falls back to 03:00
    settingsRepo.patch(ctx.db, { backup: { schedule: 'daily', at: 'whenever' } });
    scheduler!.poke();
    advanceTo(Date.UTC(2026, 11, 30, 2, 0));
    expect(backups()[0]).toBe('daedalus-20261230-020000.zip');
    expect((await patch({ at: '25:00' })).statusCode).toBe(400);
  });

  it('› a failing backup is logged, counts as the run, and the cleanup still runs', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    writeFileSync(backupDirFor(ctx.dataDir), 'a file where the backups folder should be');
    const page = trashedPage(START - 31 * DAY);
    start();

    clock.advance(0);
    clock.advance(10 * MIN);

    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0][0])).toMatch(/Scheduled backup failed/);
    expect(lastRun(ctx.db, 'backup')).toBe(START);
    expect(trash.list(ctx.db).map((e) => e.id)).not.toContain(page.id);
    // The cleanup's report still came back (the broken backups path is no folder to sweep)
    expect(events).toContainEqual({ type: 'delete', entity: 'page', id: page.id });

    // Retried at the next slot
    rmSync(backupDirFor(ctx.dataDir));
    advanceTo(BACKUP_DUE);
    expect(backups()).toEqual(['daedalus-20261219-020000.zip']);
  });

  it('› slots are wall-clock times in the server zone, across DST changes', () => {
    // Spring forward (29 March 2026): 03:30 CEST is 01:30 UTC; the day before it was 02:30 UTC
    const spring = Date.UTC(2026, 2, 29, 12, 0);
    expect(iso(latestSlot(spring, ZONE, '03:30', '03:30'))).toBe('2026-03-29T01:30:00.000Z');
    expect(iso(nextSlot(Date.UTC(2026, 2, 28, 12, 0), ZONE, '03:30', '03:30'))).toBe('2026-03-29T01:30:00.000Z');
    expect(iso(latestSlot(Date.UTC(2026, 2, 29, 1, 0), ZONE, '03:30', '03:30'))).toBe('2026-03-28T02:30:00.000Z');
    // 02:30 doesn't exist that night: the slot is just after the gap
    expect(iso(latestSlot(spring, ZONE, '02:30', '03:00'))).toBe('2026-03-29T01:30:00.000Z');
    // Fall back (25 October 2026): 03:30 CET is 02:30 UTC
    expect(iso(latestSlot(Date.UTC(2026, 9, 25, 12, 0), ZONE, '03:30', '03:30'))).toBe('2026-10-25T02:30:00.000Z');
    // Weekly on Monday: from a Friday, the latest is the Monday before and the next is the coming one
    expect(iso(latestSlot(START, ZONE, '03:00', '03:00', 1))).toBe('2026-12-14T02:00:00.000Z');
    expect(iso(nextSlot(START, ZONE, '03:00', '03:00', 1))).toBe('2026-12-21T02:00:00.000Z');
    // In UTC
    expect(iso(latestSlot(START, 'UTC', '03:00', '03:00'))).toBe('2026-12-18T03:00:00.000Z');
  });

  it('› slots kept between checks are the slots worked out afresh: across DST, a rule change and the clock going back', () => {
    const rules: Array<[string, number | null]> = [
      ['03:00', null],
      ['02:30', null],
      ['03:00', WEEKLY_MONDAY],
    ];
    const kept = slotsFor(ZONE);
    const check = (now: number, [at, weekday]: [string, number | null]) =>
      expect(kept(now, at, '03:00', weekday)).toEqual({ latest: latestSlot(now, ZONE, at, '03:00', weekday), next: nextSlot(now, ZONE, at, '03:00', weekday) });
    // Four days around each DST change, every 10 minutes, the rule changing now and then; then the clock set back a day
    for (const from of [Date.UTC(2026, 2, 27), Date.UTC(2026, 9, 23)]) {
      for (let now = from, i = 0; now < from + 4 * DAY; now += 10 * MIN, i++) check(now, rules[Math.floor(i / 50) % rules.length]);
      check(from + 3 * DAY, rules[0]);
      check(from + 2 * DAY, rules[0]);
    }
  });

  it('› a time zone Intl does not know falls back, with a warning', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(usableZone('Europe/Amsterdam')).toBe('Europe/Amsterdam');
    expect(warn).not.toHaveBeenCalled();
    const zone = usableZone(':/etc/localtime');
    expect(() => new Intl.DateTimeFormat('en-US', { timeZone: zone })).not.toThrow();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('› stop ends the timers and the event subscription', () => {
    const before = ctx.bus.subscriberCount;
    start();
    expect(ctx.bus.subscriberCount).toBe(before + 1);
    scheduler!.stop();
    expect(ctx.bus.subscriberCount).toBe(before);
    clock.advance(2 * DAY);
    expect(backups()).toEqual([]);
    expect(lastRun(ctx.db, 'cleanup')).toBeNull();
  });
});
