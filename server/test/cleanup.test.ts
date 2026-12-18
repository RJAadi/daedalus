import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ulid } from 'ulid';
import { DEFAULT_SETTINGS, type DocJSON, type Settings } from '@daedalus/shared';
import { createTestDb, textDoc } from './helpers.ts';
import type { DatabaseSync } from '../src/db/db.ts';
import { runCleanup, ORPHAN_GRACE_MS } from '../src/backup/cleanup.ts';
import { backupDirFor, tmpDirFor } from '../src/backup/backup.ts';
import * as notebooks from '../src/repo/notebooks.ts';
import * as sections from '../src/repo/sections.ts';
import * as pages from '../src/repo/pages.ts';
import * as boxes from '../src/repo/boxes.ts';
import * as diagrams from '../src/repo/diagrams.ts';
import * as assets from '../src/repo/assets.ts';
import * as trash from '../src/repo/trash.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const T0 = Date.UTC(2026, 10, 1, 9, 0, 0);
const iso = (ms: number) => new Date(ms).toISOString();
const XML = '<mxfile><diagram id="a"><mxGraphModel><root><mxCell id="0"/></root></mxGraphModel></diagram></mxfile>';
const SVG = '<svg xmlns="http://www.w3.org/2000/svg"/>';

let db: DatabaseSync;
let dataDir: string;
let sectionId: string;

beforeEach(() => {
  db = createTestDb();
  dataDir = mkdtempSync(join(tmpdir(), 'daedalus-cleanup-'));
  const nb = notebooks.create(db, { name: 'Work', color: 'blue' }, iso(T0));
  sectionId = sections.create(db, { notebookId: nb.id, name: 'Infra', color: 'teal' }, iso(T0)).id;
});

afterEach(() => {
  db.close();
  rmSync(dataDir, { recursive: true, force: true });
});

const withRetention = (retentionDays: Settings['trash']['retentionDays']): Settings => ({
  ...DEFAULT_SETTINGS,
  trash: { retentionDays },
});

function page(title: string, ...docs: DocJSON[]) {
  const p = pages.create(db, { sectionId, title }, iso(T0));
  for (const doc of docs) boxes.create(db, { id: ulid(), pageId: p.id, x: 0, y: 0, width: null, z: 0, doc }, iso(T0));
  return p;
}

const diagramDoc = (diagramId: string): DocJSON => ({ type: 'doc', content: [{ type: 'diagram', attrs: { diagramId } }] });
const imageDoc = (assetId: string): DocJSON => ({ type: 'doc', content: [{ type: 'image', attrs: { assetId } }] });
const trashIds = () => trash.list(db).map((e) => e.id);
const diagramIds = () => (db.prepare('SELECT id FROM diagram ORDER BY id').all() as Array<{ id: string }>).map((r) => r.id);
const assetIds = () => (db.prepare('SELECT id FROM asset ORDER BY id').all() as Array<{ id: string }>).map((r) => r.id);

/** Sets a file's modification time (the stray sweep goes by it). */
const touch = (path: string, ms: number) => utimesSync(path, ms / 1000, ms / 1000);

describe('cleanup', () => {
  it('› purges roots past retention only (fake clock)', () => {
    const early = page('Early', textDoc('one'));
    const late = page('Late', textDoc('two'));
    const live = page('Live', textDoc('three'));
    trash.softDelete(db, 'page', early.id, iso(T0));
    trash.softDelete(db, 'page', late.id, iso(T0 + DAY));

    // Exactly 30 days is not past retention
    let report = runCleanup(db, dataDir, T0 + 30 * DAY, withRetention(30));
    expect(report.purged.pages).toEqual([]);
    expect(trashIds().sort()).toEqual([early.id, late.id].sort());

    report = runCleanup(db, dataDir, T0 + 30 * DAY + HOUR, withRetention(30));
    expect(report.purged.pages).toEqual([early.id]);
    expect(report.purged.boxes).toHaveLength(1);
    expect(trashIds()).toEqual([late.id]);
    expect(() => pages.get(db, early.id)).toThrow();

    // A shorter retention purges sooner
    report = runCleanup(db, dataDir, T0 + 8 * DAY + HOUR, withRetention(7));
    expect(report.purged.pages).toEqual([late.id]);
    expect(trashIds()).toEqual([]);
    expect(pages.get(db, live.id).deletedAt).toBeNull();
  });

  it('› removes orphan diagrams/assets but keeps those referenced by trashed boxes', () => {
    const old = iso(T0);
    const now = T0 + 10 * DAY;
    const fresh = iso(now - HOUR);
    const diagram = (at: string) => diagrams.create(db, { id: ulid(), xml: XML, svg: SVG }, at).id;
    const image = (text: string, at: string) =>
      assets.put(db, dataDir, Buffer.from(text), 'image/png', `${text}.png`, at);

    const [liveD, trashedD, orphanD, freshD, purgedD] = [diagram(old), diagram(old), diagram(old), diagram(fresh), diagram(old)];
    const [liveA, trashedA, orphanA, freshA] = [image('live', old), image('trashed', old), image('orphan', old), image('fresh', fresh)];
    page('Live', diagramDoc(liveD), imageDoc(liveA.id));
    const inTrash = page('In Trash', diagramDoc(trashedD), imageDoc(trashedA.id));
    trash.softDelete(db, 'page', inTrash.id, iso(now - DAY));
    // Its only box goes with the purge in this run, so the diagram is an orphan by the time orphans are found
    const purged = page('Purged', diagramDoc(purgedD));
    trash.softDelete(db, 'page', purged.id, iso(T0));

    // Stray files: an old unnamed hash, a fresh one, an old partial upload, and anything else (kept)
    const assetsDir = join(dataDir, 'assets');
    const strayOld = 'a'.repeat(64);
    const strayFresh = 'b'.repeat(64);
    for (const name of [strayOld, strayFresh, 'x.part', 'README']) writeFileSync(join(assetsDir, name), 'stray');
    touch(join(assetsDir, strayOld), now - 2 * DAY);
    touch(join(assetsDir, 'x.part'), now - 2 * DAY);
    touch(join(assetsDir, 'README'), now - 2 * DAY);
    touch(join(assetsDir, strayFresh), now - HOUR);
    for (const a of [liveA, trashedA, orphanA, freshA]) touch(assets.path(dataDir, a.sha256), now - 5 * DAY);
    // A restore or upload left behind in tmp
    mkdirSync(join(tmpDirFor(dataDir), 'restore-old'), { recursive: true });
    writeFileSync(join(tmpDirFor(dataDir), 'upload-new.zip'), 'still arriving');
    touch(join(tmpDirFor(dataDir), 'restore-old'), now - 2 * DAY);
    // A backup interrupted while it was written, beside a real backup (kept)
    mkdirSync(backupDirFor(dataDir), { recursive: true });
    for (const name of ['.daedalus-20261001-030000.zip.01J.part', 'daedalus-20261001-030000.zip']) {
      writeFileSync(join(backupDirFor(dataDir), name), 'zip');
      touch(join(backupDirFor(dataDir), name), now - 30 * DAY);
    }

    const report = runCleanup(db, dataDir, now, withRetention(7));

    expect(report.purged.pages).toEqual([purged.id]);
    expect(report.diagrams.sort()).toEqual([orphanD, purgedD].sort());
    expect(report.assets).toEqual([orphanA.id]);
    expect(diagramIds()).toEqual([liveD, trashedD, freshD].sort());
    expect(assetIds()).toEqual([liveA.id, trashedA.id, freshA.id].sort());
    expect(existsSync(assets.path(dataDir, orphanA.sha256))).toBe(false);
    for (const a of [liveA, trashedA, freshA]) expect(existsSync(assets.path(dataDir, a.sha256))).toBe(true);
    expect(report.files.sort()).toEqual([strayOld, 'restore-old', 'x.part', '.daedalus-20261001-030000.zip.01J.part'].sort());
    expect(existsSync(join(backupDirFor(dataDir), 'daedalus-20261001-030000.zip'))).toBe(true);
    expect(existsSync(join(assetsDir, strayFresh))).toBe(true);
    expect(existsSync(join(assetsDir, 'README'))).toBe(true);
    expect(existsSync(join(tmpDirFor(dataDir), 'upload-new.zip'))).toBe(true);

    // A day later the fresh orphans are old enough too; the trashed page's references still hold
    const later = runCleanup(db, dataDir, now + ORPHAN_GRACE_MS, withRetention(7));
    expect(later.diagrams).toEqual([freshD]);
    expect(later.assets).toEqual([freshA.id]);
    expect(diagramIds()).toEqual([liveD, trashedD].sort());
  });

  it('› an orphan image row keeps its file while another row names the same bytes', () => {
    const now = T0 + 10 * DAY;
    const live = assets.put(db, dataDir, Buffer.from('shared'), 'image/png', 'shared.png', iso(T0));
    const shown = page('Live', imageDoc(live.id));
    // Another owner's row for the same bytes, which no box references
    const copy = ulid();
    db.prepare(
      "INSERT INTO asset (id, owner, sha256, mime, size, filename, created_at) VALUES (?, 'someone-else', ?, 'image/png', 6, 'copy.png', ?)"
    ).run(copy, live.sha256, iso(T0));

    const report = runCleanup(db, dataDir, now, withRetention(30));

    expect(report.assets).toEqual([copy]);
    expect(assetIds()).toEqual([live.id]);
    expect(existsSync(assets.path(dataDir, live.sha256))).toBe(true);

    // Once no row names them, the bytes go
    trash.softDelete(db, 'page', shown.id, iso(T0));
    expect(runCleanup(db, dataDir, now, withRetention(7)).assets).toEqual([live.id]);
    expect(existsSync(assets.path(dataDir, live.sha256))).toBe(false);
  });

  it('› nothing to do is a no-op, with or without the assets and tmp folders', () => {
    expect(runCleanup(db, dataDir, T0, DEFAULT_SETTINGS)).toEqual({
      purged: { notebooks: [], sections: [], pages: [], boxes: [] },
      diagrams: [],
      assets: [],
      files: [],
    });
  });
});
