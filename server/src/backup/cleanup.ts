/**
 * The daily cleanup (03:30 server time, scheduler.ts):
 * 1. Trash entries deleted more than `trash.retentionDays` ago are purged, with
 *    everything under them.
 * 2. Diagrams and images no box references are removed. A box on a page in
 *    Trash still references its diagrams and images, so they stay until that
 *    page is purged. An orphan is removed only once it is a day old: a new
 *    diagram is stored a moment before the box that shows it saves.
 * 3. Files in the assets folder that no image row names (left over from a
 *    restore or an interrupted upload), and leftovers of interrupted uploads,
 *    restores and backups in the tmp and backups folders, are removed once a
 *    day old.
 *
 * The caller emits the delete events (emitPurged, and `diagram` deletes).
 */

import { lstatSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Id, Settings } from '@daedalus/shared';
import { tx, type DatabaseSync } from '../db/db.ts';
import * as trashRepo from '../repo/trash.ts';
import type { Purged } from '../repo/trash.ts';
import * as assetsRepo from '../repo/assets.ts';
import { backupDirFor, tmpDirFor } from './backup.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

/** How old an orphan or a stray file must be before the cleanup removes it. */
export const ORPHAN_GRACE_MS = DAY_MS;

export interface CleanupReport {
  /** What the Trash purge removed. */
  purged: Purged;
  /** Orphan diagrams removed. */
  diagrams: Id[];
  /** Orphan images removed (rows and files). */
  assets: Id[];
  /** Stray files removed from the assets, tmp and backups folders (names). */
  files: string[];
}

const ids = (rows: unknown[]) => (rows as Array<{ id: Id }>).map((r) => r.id);

const isMissing = (error: unknown) => (error as NodeJS.ErrnoException | null)?.code === 'ENOENT';

/** The names in `dir`; none when it doesn't exist (or isn't a folder). */
function entries(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | null)?.code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return [];
    throw error;
  }
}

/**
 * Runs a file step after the rows are committed. A failure is logged and the
 * cleanup goes on, so its report (and the delete events) still go out.
 */
function fileStep<T>(what: string, fallback: T, fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    console.error(`Cleanup could not ${what}:`, error);
    return fallback;
  }
}

/** Removes the names in `dir` that `stray` picks and that were last changed before `before` (epoch ms). */
function sweep(dir: string, before: number, stray: (name: string) => boolean): string[] {
  const removed: string[] = [];
  for (const name of entries(dir)) {
    if (!stray(name)) continue;
    const path = join(dir, name);
    try {
      if (lstatSync(path).mtimeMs >= before) continue;
    } catch (error) {
      if (isMissing(error)) continue;
      throw error;
    }
    rmSync(path, { recursive: true, force: true });
    removed.push(name);
  }
  return removed;
}

export function runCleanup(db: DatabaseSync, dataDir: string, now: number, settings: Settings): CleanupReport {
  const cutoff = new Date(now - settings.trash.retentionDays * DAY_MS).toISOString();
  const graceCutoff = new Date(now - ORPHAN_GRACE_MS).toISOString();

  const { purged, diagrams, assets } = tx(db, () => {
    const purged = trashRepo.purgeOlderThan(db, cutoff);
    const diagrams = ids(
      db
        .prepare(
          `SELECT id FROM diagram d
           WHERE d.updated_at < ? AND NOT EXISTS (SELECT 1 FROM box_ref r WHERE r.kind = 'diagram' AND r.ref_id = d.id)
           ORDER BY id`
        )
        .all(graceCutoff)
    );
    const assets = db
      .prepare(
        `SELECT id, sha256 FROM asset a
         WHERE a.created_at < ? AND NOT EXISTS (SELECT 1 FROM box_ref r WHERE r.kind = 'asset' AND r.ref_id = a.id)
         ORDER BY id`
      )
      .all(graceCutoff) as Array<{ id: Id; sha256: string }>;
    db.prepare('DELETE FROM diagram WHERE id IN (SELECT value FROM json_each(?))').run(JSON.stringify(diagrams));
    db.prepare('DELETE FROM asset WHERE id IN (SELECT value FROM json_each(?))').run(JSON.stringify(assets.map((a) => a.id)));
    return { purged, diagrams, assets };
  });

  // Files go after the rows: a file whose row is gone is only a stray, never a broken image.
  // Rows of different owners can share one file: it stays while any row names it.
  const named = new Set((db.prepare('SELECT sha256 FROM asset').all() as Array<{ sha256: string }>).map((r) => r.sha256));
  for (const { sha256 } of assets) {
    if (named.has(sha256)) continue;
    fileStep(`remove the image file ${sha256}`, undefined, () => rmSync(assetsRepo.path(dataDir, sha256), { force: true }));
  }
  const before = now - ORPHAN_GRACE_MS;
  const files = [
    ...fileStep('sweep the assets folder', [], () =>
      sweep(join(dataDir, 'assets'), before, (name) => (/^[0-9a-f]{64}$/.test(name) && !named.has(name)) || name.endsWith('.part'))
    ),
    ...fileStep('sweep the tmp folder', [], () => sweep(tmpDirFor(dataDir), before, () => true)),
    // A backup interrupted while it was written (backup.ts writes `.<name>.<ulid>.part`, then renames)
    ...fileStep('sweep the backups folder', [], () =>
      sweep(backupDirFor(dataDir), before, (name) => name.startsWith('.') && name.endsWith('.part'))
    ),
  ];

  return { purged, diagrams, assets: assets.map((a) => a.id), files };
}
