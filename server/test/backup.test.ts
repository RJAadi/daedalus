import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { errorCodes } from 'fastify';
import { ulid } from 'ulid';
import { UPLOAD_HEADER, type BackupEntry, type DocJSON, type ServerEvent } from '@daedalus/shared';
import {
  createTestClock,
  makeApp,
  packBackup,
  rezip,
  textDoc,
  codeDoc,
  unpackBackup,
  type MakeAppResult,
  type TestClock,
} from './helpers.ts';
import { seed } from '../src/seed.ts';
import { SCHEMA_VERSION, type DatabaseSync } from '../src/db/db.ts';
import {
  BackupError,
  NOT_BACKED_UP,
  backupDirFor,
  exportZip,
  listBackups,
  pruneBackups,
  restoreZip,
  tmpDirFor,
} from '../src/backup/backup.ts';
import { ZipWriter } from '../src/backup/zip.ts';
import { ORPHAN_GRACE_MS, runCleanup } from '../src/backup/cleanup.ts';
import { receiveUpload } from '../src/http/routes/backups.ts';
import { RAW_BODY_ROUTES } from '../src/http/app.ts';
import * as notebooks from '../src/repo/notebooks.ts';
import * as sections from '../src/repo/sections.ts';
import * as pages from '../src/repo/pages.ts';
import * as boxes from '../src/repo/boxes.ts';
import * as diagrams from '../src/repo/diagrams.ts';
import * as assets from '../src/repo/assets.ts';
import * as trash from '../src/repo/trash.ts';
import * as settingsRepo from '../src/repo/settings.ts';
import * as secrets from '../src/repo/secrets.ts';
import { searchNotes } from '../src/repo/search.ts';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const T0 = Date.UTC(2026, 11, 18, 10, 0, 0);
const iso = (ms: number) => new Date(ms).toISOString();
const JSON_HEADERS = { 'content-type': 'application/json' };
const UPLOAD = { 'content-type': 'application/zip', [UPLOAD_HEADER]: '1' };
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>';
const XML = '<mxfile><diagram id="a" name="Page-1"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" value="Load balancer" vertex="1"/></root></mxGraphModel></diagram></mxfile>';
const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from('a backup test image')]);
const GIF = Buffer.from('GIF89a, another image');

/** The tables data.json carries, with their sort orders (as backup.ts reads them). */
const TABLES: Record<string, string> = {
  notebook: 'id',
  section: 'id',
  page: 'id',
  box: 'id',
  box_ref: 'box_id, kind, ref_id',
  diagram: 'id',
  asset: 'id',
  setting: 'key',
};

let ctx: MakeAppResult;
let db: DatabaseSync;
let clock: TestClock;
let dataDir: string;
let dir: string;
let events: ServerEvent[];

beforeEach(async () => {
  ctx = makeApp({ clock: createTestClock(T0) });
  ({ db, clock, dataDir } = ctx);
  dir = backupDirFor(dataDir);
  await seed(db, clock);
  events = [];
  ctx.bus.subscribe((e) => events.push(e));
});

afterEach(async () => {
  vi.restoreAllMocks();
  await ctx.close();
});

/** Work › Infra › Runbook (code, a diagram with a draft, an image) › a trashed subpage; changed settings. */
function fixture() {
  const now = iso(clock.now());
  const nb = notebooks.create(db, { name: 'Work', color: 'blue' }, now);
  const s = sections.create(db, { notebookId: nb.id, name: 'Infra', color: 'teal' }, now);
  const page = pages.create(db, { sectionId: s.id, title: 'Runbook' }, now);
  const sub = pages.create(db, { sectionId: s.id, title: 'Old steps', parentPageId: page.id }, now);
  const diagramId = ulid();
  diagrams.create(db, { id: diagramId, xml: XML, svg: SVG }, now);
  diagrams.setDraft(db, diagramId, `${XML}<!-- draft -->`, 1);
  const png = assets.put(db, dataDir, PNG, 'image/png', 'shot.png', now);
  const gif = assets.put(db, dataDir, GIF, 'image/gif', 'anim.gif', now);
  const box = (pageId: string, doc: DocJSON) =>
    boxes.create(db, { id: ulid(), pageId, x: 16, y: 16, width: 240, z: 0, doc }, now);
  box(page.id, codeDoc('terraform plan -out tfplan\n\tindented\ttabs  '));
  box(page.id, {
    type: 'doc',
    content: [
      { type: 'diagram', attrs: { diagramId, displayWidth: 320 } },
      { type: 'image', attrs: { assetId: png.id, displayWidth: null, alt: 'shot' } },
    ],
  });
  box(sub.id, { type: 'doc', content: [{ type: 'image', attrs: { assetId: gif.id, displayWidth: null, alt: '' } }] });
  trash.softDelete(db, 'page', sub.id, iso(clock.now() + MIN));
  settingsRepo.patch(db, { theme: { preset: 'teal' }, trash: { retentionDays: 14 }, backup: { retention: 5 } });
  return { nb, s, page, sub, diagramId, png, gif };
}

/** Every row of every table a backup carries. */
function snapshot() {
  return Object.fromEntries(
    Object.entries(TABLES).map(([table, order]) => [table, db.prepare(`SELECT * FROM ${table} ORDER BY ${order}`).all()])
  );
}

const secretRows = () => db.prepare('SELECT * FROM secret ORDER BY key').all();
const assetFiles = () => (existsSync(join(dataDir, 'assets')) ? readdirSync(join(dataDir, 'assets')).sort() : []);
const backupNames = () => listBackups(dir).map((b) => b.name);
const zipOf = (name: string) => readFileSync(join(dir, name));

/** Restores `zip` and expects a refusal with `code`, the data, files and backups as they were. */
function expectRefused(zip: Uint8Array | string, code: string, message?: RegExp) {
  const before = { rows: snapshot(), secrets: secretRows(), files: assetFiles(), backups: backupNames() };
  let error: unknown;
  try {
    restoreZip(db, dataDir, zip, clock.now());
  } catch (e) {
    error = e;
  }
  expect(error).toBeInstanceOf(BackupError);
  expect((error as BackupError).code).toBe(code);
  if (message) expect((error as BackupError).message).toMatch(message);
  expect(snapshot()).toEqual(before.rows);
  expect(secretRows()).toEqual(before.secrets);
  expect(assetFiles()).toEqual(before.files);
  expect(backupNames()).toEqual(before.backups);
  expect(existsSync(tmpDirFor(dataDir)) ? readdirSync(tmpDirFor(dataDir)) : []).toEqual([]);
  return error as BackupError;
}

function restoreRequest(payload: Buffer, headers: Record<string, string> = UPLOAD) {
  return ctx.app.inject({ method: 'POST', url: '/api/restore', headers, payload });
}

describe('backup and restore', () => {
  it('› export → restore round trip keeps every row and asset byte', () => {
    const f = fixture();
    const name = exportZip(db, dataDir, clock.now());
    expect(name).toBe('daedalus-20261218-100000.zip');
    const before = snapshot();
    const bytes = { [f.png.sha256]: PNG, [f.gif.sha256]: GIF };

    // The zip holds exactly the layout, readable by another zip reader
    const parts = unpackBackup(zipOf(name));
    expect(parts.manifest).toEqual({
      app: 'daedalus',
      schemaVersion: SCHEMA_VERSION,
      createdAt: iso(T0),
      counts: { notebooks: 2, sections: 2, pages: 3, boxes: 6, diagrams: 2, assets: 2 },
    });
    expect(Object.keys(parts.files).sort()).toEqual([`assets/${f.gif.sha256}`, `assets/${f.png.sha256}`].sort());
    expect(Buffer.from(parts.files[`assets/${f.png.sha256}`])).toEqual(PNG);
    expect(parts.data).toEqual(JSON.parse(JSON.stringify(before)));
    // Every table is carried or deliberately left out; secrets and the index are not in the file
    const tables = (
      db.prepare("SELECT name FROM pragma_table_list WHERE schema = 'main' AND type IN ('table', 'virtual')").all() as Array<{
        name: string;
      }>
    )
      .map((t) => t.name)
      .filter((t) => !t.startsWith('sqlite_'))
      .sort();
    expect(tables).toEqual([...Object.keys(TABLES), ...NOT_BACKED_UP].sort());
    expect(parts.data.secret).toBeUndefined();

    // Change everything: rows, settings, files, and the passcode
    clock.advance(HOUR);
    const later = iso(clock.now());
    notebooks.create(db, { name: 'Added later', color: 'red' }, later);
    boxes.setDoc(db, before.box[0].id as string, textDoc('rewritten'), 1, later);
    trash.restore(db, 'page', f.sub.id, later);
    diagrams.save(db, f.diagramId, XML, '<svg/>', 1, later);
    settingsRepo.patch(db, { theme: { preset: 'berry' } });
    rmSync(assets.path(dataDir, f.png.sha256));
    secrets.set(db, 'passcode_hash', 'scrypt$set-after-the-backup');
    const secretsBefore = secretRows();
    // The safety backup leaves out the image just removed
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const { safetyBackup } = restoreZip(db, dataDir, join(dir, name), clock.now());

    expect(warn.mock.calls).toEqual([[expect.stringMatching(/^Backup daedalus-20261218-110000\.zip: left out 1 image/)]]);

    expect(safetyBackup).toBe('daedalus-20261218-110000.zip');
    expect(snapshot()).toEqual(before);
    for (const [sha, content] of Object.entries(bytes)) expect(readFileSync(assets.path(dataDir, sha))).toEqual(content);
    // The passcode and the other secrets stay as they were
    expect(secretRows()).toEqual(secretsBefore);
    // The search index is rebuilt from the restored rows
    expect(searchNotes(db, 'terraform').map((h) => h.title)).toEqual(['Runbook']);
    expect(searchNotes(db, 'rewritten')).toEqual([]);
    expect(searchNotes(db, 'balancer')).toHaveLength(1);
    expect(searchNotes(db, 'steps')).toEqual([]); // the subpage is in Trash again
    expect(db.prepare('SELECT rowid, page_id, box_id FROM search ORDER BY rowid').all()).toEqual(
      db.prepare('SELECT rowid, page_id, box_id FROM search_row ORDER BY rowid').all()
    );
    // The staging folder is gone
    expect(readdirSync(tmpDirFor(dataDir))).toEqual([]);
  });

  it('› restore takes a safety backup first', () => {
    fixture();
    const backup = zipOf(exportZip(db, dataDir, clock.now()));
    clock.advance(HOUR);
    const added = notebooks.create(db, { name: 'Added after the backup', color: 'red' }, iso(clock.now()));
    const current = snapshot();

    // When the safety backup can't be written, nothing is restored
    rmSync(dir, { recursive: true });
    writeFileSync(dir, 'a file where the backups folder should be');
    let error: unknown;
    try {
      restoreZip(db, dataDir, backup, clock.now());
    } catch (e) {
      error = e;
    }
    expect(error).toMatchObject({ code: 'safety_backup_failed', statusCode: 500 });
    expect(snapshot()).toEqual(current);
    rmSync(dir);

    const { safetyBackup } = restoreZip(db, dataDir, backup, clock.now());
    expect(readdirSync(dir)).toEqual([safetyBackup]);
    expect(() => notebooks.get(db, added.id)).toThrow();

    // The safety backup undoes the restore
    clock.advance(MIN);
    restoreZip(db, dataDir, join(dir, safetyBackup), clock.now());
    expect(snapshot()).toEqual(current);
  });

  it('› newer schemaVersion is refused', async () => {
    fixture();
    const backup = zipOf(exportZip(db, dataDir, clock.now()));
    const newer = rezip(backup, (p) => {
      p.manifest.schemaVersion = SCHEMA_VERSION + 1;
      p.data = { notebooks: 'reshaped by a later version' } as never;
    });

    expectRefused(newer, 'newer_backup', /newer version of Daedalus/);

    const res = await restoreRequest(newer);
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: 'newer_backup' });
    expect(events).toEqual([]);
  });

  it('› retention keeps 14', () => {
    const names = Array.from({ length: 20 }, (_, i) => exportZip(db, dataDir, T0 + i * DAY));
    expect(names[0]).toBe('daedalus-20261218-100000.zip');
    writeFileSync(join(dir, 'notes.txt'), 'not a backup');
    writeFileSync(join(dir, 'daedalus-20261218-100000-2.zip'), 'not a backup name either');

    const removed = pruneBackups(dir, 14);

    expect([...removed].sort()).toEqual(names.slice(0, 6));
    expect(backupNames()).toEqual(names.slice(6).reverse());
    expect(existsSync(join(dir, 'notes.txt'))).toBe(true);
    expect(existsSync(join(dir, 'daedalus-20261218-100000-2.zip'))).toBe(true);
    // Always at least one
    expect(pruneBackups(dir, 0)).toHaveLength(13);
    expect(backupNames()).toEqual([names[19]]);
  });

  it('› two backups in one second get the next free second', () => {
    expect(exportZip(db, dataDir, T0 + 400)).toBe('daedalus-20261218-100000.zip');
    expect(exportZip(db, dataDir, T0 + 900)).toBe('daedalus-20261218-100001.zip');
    expect(listBackups(dir)).toEqual([
      { name: 'daedalus-20261218-100001.zip', size: expect.any(Number), createdAt: iso(T0 + 1000) },
      { name: 'daedalus-20261218-100000.zip', size: expect.any(Number), createdAt: iso(T0) },
    ]);
  });

  it('› a zip outside the layout, with unsafe names, or an image that fails its hash is refused; nothing changes', () => {
    const f = fixture();
    const backup = zipOf(exportZip(db, dataDir, clock.now()));
    const pngEntry = `assets/${f.png.sha256}`;
    rmSync(assets.path(dataDir, f.png.sha256)); // so a restore would have to write it

    const parts = () => unpackBackup(backup);
    const withExtra = (extra: Record<string, Uint8Array>) => packBackup(parts(), extra);
    const byte = new Uint8Array([1]);

    expectRefused(withExtra({ 'notes.txt': byte }), 'invalid_backup', /unexpected entry/);
    expectRefused(withExtra({ '../evil': byte }), 'invalid_backup', /unsafe name/);
    expectRefused(withExtra({ 'assets/../../evil': byte }), 'invalid_backup', /unsafe name/);
    expectRefused(withExtra({ '/etc/evil': byte }), 'invalid_backup', /unsafe name/);
    expectRefused(withExtra({ 'C:\\evil': byte }), 'invalid_backup', /unsafe name/);
    expectRefused(withExtra({ [`assets/${'0'.repeat(64)}`]: byte }), 'invalid_backup', /belongs to no image/);
    expectRefused(withExtra({ [`assets/${f.png.sha256.toUpperCase()}`]: byte }), 'invalid_backup', /unexpected entry/);
    expectRefused(
      rezip(backup, (p) => (p.files[pngEntry] = Buffer.from('not the image'))),
      'invalid_backup',
      /doesn't match its hash/
    );
    expectRefused(rezip(backup, (p) => (p.manifest.app = 'slipstream')), 'invalid_backup', /not a Daedalus backup/);
    expectRefused(packBackup({ ...parts(), manifest: undefined }), 'invalid_backup', /no manifest/);
    expectRefused(packBackup({ ...parts(), data: undefined }), 'invalid_backup', /no data\.json/);
    expectRefused(Buffer.from('PK but not a zip'), 'invalid_backup', /Not a zip/);
    expectRefused(backup.subarray(0, backup.length - 30), 'invalid_backup');
    expectRefused(rezip(backup, (p) => (p.data.box[0].doc = '{"type":"paragraph"}')), 'invalid_backup', /box\.0\.doc/);
    expectRefused(rezip(backup, (p) => (p.data.asset[0].sha256 = '../../escape')), 'invalid_backup', /asset\.0\.sha256/);
    expectRefused(rezip(backup, (p) => (p.data.notebook[0].surprise = 1)), 'invalid_backup');
    // A diagram draft comes with the version it was based on, never above the saved one
    const drafted = (p: { data: Record<string, any[]> }) => p.data.diagram.find((d) => d.draft_xml !== null);
    expectRefused(rezip(backup, (p) => (drafted(p).draft_base_version = null)), 'invalid_backup', /draft_base_version/);
    expectRefused(rezip(backup, (p) => (drafted(p).draft_base_version = 2)), 'invalid_backup', /draft_base_version/);
    expectRefused(rezip(backup, (p) => delete drafted(p).draft_base_version), 'invalid_backup', /draft_base_version/);
    expectRefused(
      rezip(backup, (p) => Object.assign(drafted(p), { draft_xml: null })),
      'invalid_backup',
      /draft_base_version/
    );
    // A backup can't carry secrets: the passcode is the server's
    expectRefused(
      rezip(backup, (p) => (p.data.secret = [{ key: 'passcode_hash', value: 'scrypt$planted' }])),
      'invalid_backup'
    );

    // A name twice (fflate can't write that; the server's writer can)
    const doubled = join(dataDir, 'doubled.zip');
    const fd = openSync(doubled, 'w');
    const zip = new ZipWriter(fd, T0);
    const { manifest, data } = parts();
    zip.add('manifest.json', Buffer.from(JSON.stringify(manifest)));
    zip.add('data.json', Buffer.from(JSON.stringify(data)));
    zip.add('data.json', Buffer.from(JSON.stringify(data)));
    zip.finish();
    closeSync(fd);
    expectRefused(doubled, 'invalid_backup', /twice/);
  });

  it("› a backup the database can't take is refused, and the images it moved in are removed again", () => {
    const f = fixture();
    const backup = zipOf(exportZip(db, dataDir, clock.now()));
    rmSync(assets.path(dataDir, f.png.sha256));
    vi.spyOn(console, 'warn').mockImplementation(() => {}); // the safety backup lacks that image
    // A box on a page the file doesn't have: only the database's foreign key sees it
    const orphanBox = rezip(backup, (p) => (p.data.box[0].page_id = 'no-such-page'));

    const error = expectRefused(orphanBox, 'invalid_backup', /doesn't fit the database/);
    expect(error.statusCode).toBe(400);
    expect(existsSync(assets.path(dataDir, f.png.sha256))).toBe(false);
  });

  it('› box text and code, box_ref and diagram labels are rebuilt from the docs and diagrams, whatever the file says', () => {
    const f = fixture();
    const backup = zipOf(exportZip(db, dataDir, clock.now()));
    const expected = snapshot();
    const diagramBox = (expected.box as Array<{ id: string; doc: string }>).find((b) => b.doc.includes(f.diagramId))!;
    const variants: Record<string, Buffer> = {
      'box_ref rows stripped': rezip(backup, (p) => (p.data.box_ref = [])),
      'box_ref, box.text, box.code and diagram.labels left out': rezip(backup, (p) => {
        delete p.data.box_ref;
        for (const row of p.data.box) {
          delete row.text;
          delete row.code;
        }
        for (const row of p.data.diagram) delete row.labels;
      }),
      'bogus text, code, labels and refs': rezip(backup, (p) => {
        for (const row of p.data.box) {
          row.text = 'bogus';
          row.code = 'bogus';
        }
        for (const row of p.data.diagram) row.labels = 'bogus';
        p.data.box_ref = [{ box_id: diagramBox.id, kind: 'diagram', ref_id: 'no-such-diagram' }];
      }),
    };

    for (const [label, zip] of Object.entries(variants)) {
      restoreZip(db, dataDir, zip, clock.now());

      // The same rows a backup from the exporter gives
      expect(snapshot(), label).toEqual(expected);
      // Search finds the doc's code and the diagram's labels, as what they are, and nothing the file made up
      expect(searchNotes(db, 'terraform').map((h) => [h.title, h.kind]), label).toEqual([['Runbook', 'code']]);
      expect(searchNotes(db, 'balancer').map((h) => [h.boxId, h.kind]), label).toEqual([[diagramBox.id, 'diagram']]);
      expect(searchNotes(db, 'bogus'), label).toEqual([]);
      // The page has its diagram's metadata
      expect(diagrams.listByPage(db, f.page.id).map((d) => d.id), label).toEqual([f.diagramId]);
      // A cleanup past the grace period keeps the diagram and both images (the GIF's box is in Trash)
      const report = runCleanup(db, dataDir, clock.now() + ORPHAN_GRACE_MS + HOUR, settingsRepo.get(db));
      expect(report, label).toMatchObject({ diagrams: [], assets: [] });
      expect(snapshot(), label).toEqual(expected);
      for (const a of [f.png, f.gif]) expect(existsSync(assets.path(dataDir, a.sha256)), label).toBe(true);
    }
  });

  it('› two image rows with the same bytes put one file in the backup, which restores', () => {
    const f = fixture();
    // Another owner's row for the same bytes: owners share the assets folder
    db.prepare(
      "INSERT INTO asset (id, owner, sha256, mime, size, filename, created_at) VALUES (?, 'someone-else', ?, 'image/png', ?, 'copy.png', ?)"
    ).run(ulid(), f.png.sha256, PNG.length, iso(T0));
    const name = exportZip(db, dataDir, clock.now());
    const before = snapshot();

    expect(Object.keys(unpackBackup(zipOf(name)).files).sort()).toEqual([`assets/${f.gif.sha256}`, `assets/${f.png.sha256}`].sort());
    clock.advance(MIN);
    restoreZip(db, dataDir, join(dir, name), clock.now());
    expect(snapshot()).toEqual(before);
  });

  it('› back up now, list, download and delete', async () => {
    fixture();
    const first = await ctx.app.inject({ method: 'POST', url: '/api/backups', headers: JSON_HEADERS });
    expect(first.statusCode).toBe(200);
    expect(first.json()).toEqual({ name: 'daedalus-20261218-100000.zip', size: expect.any(Number), createdAt: iso(T0) });
    const second = (await ctx.app.inject({ method: 'POST', url: '/api/backups', headers: JSON_HEADERS })).json<BackupEntry>();
    expect(second.name).toBe('daedalus-20261218-100001.zip');

    expect((await ctx.app.inject({ method: 'GET', url: '/api/backups' })).json()).toEqual([second, first.json()]);

    const download = await ctx.app.inject({ method: 'GET', url: `/api/backups/${second.name}` });
    expect(download.statusCode).toBe(200);
    expect(download.headers['content-type']).toBe('application/zip');
    expect(download.headers['content-disposition']).toBe(`attachment; filename="${second.name}"`);
    expect(download.headers['cache-control']).toBe('no-store');
    expect(download.rawPayload).toEqual(zipOf(second.name));

    const del = await ctx.app.inject({ method: 'DELETE', url: `/api/backups/${second.name}`, headers: JSON_HEADERS });
    expect(del.statusCode).toBe(200);
    expect((await ctx.app.inject({ method: 'GET', url: '/api/backups' })).json()).toEqual([first.json()]);
    const again = await ctx.app.inject({ method: 'DELETE', url: `/api/backups/${second.name}`, headers: JSON_HEADERS });
    expect(again.statusCode).toBe(404);
  });

  it('› a backup name must be exactly daedalus-YYYYMMDD-HHMMSS.zip', async () => {
    const outside = 'daedalus-20261201-030000.zip';
    writeFileSync(join(dataDir, outside), 'outside the backups folder');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'daedalus-20261201-030000.zip.part'), 'a partial file');

    for (const name of [
      `..%2F${outside}`,
      '..%2F..%2F..%2Fetc%2Fpasswd',
      '%2Fetc%2Fpasswd',
      'daedalus.db',
      'daedalus-20261201-030000.zip.part',
      'daedalus-20261201-030000-2.zip',
      'daedalus-2026121-030000.zip',
    ]) {
      const get = await ctx.app.inject({ method: 'GET', url: `/api/backups/${name}` });
      expect(get.statusCode, name).toBe(400);
      expect(get.json()).toMatchObject({ error: 'invalid_name' });
      const del = await ctx.app.inject({ method: 'DELETE', url: `/api/backups/${name}`, headers: JSON_HEADERS });
      expect(del.statusCode, name).toBe(400);
    }
    expect(existsSync(join(dataDir, outside))).toBe(true);
    expect(existsSync(join(dir, 'daedalus-20261201-030000.zip.part'))).toBe(true);

    // A good name that isn't there, or isn't a plain file
    expect((await ctx.app.inject({ method: 'GET', url: '/api/backups/daedalus-20990101-000000.zip' })).statusCode).toBe(404);
    mkdirSync(join(dir, 'daedalus-20990101-000001.zip'));
    expect((await ctx.app.inject({ method: 'GET', url: '/api/backups/daedalus-20990101-000001.zip' })).statusCode).toBe(404);
  });

  it('› POST /api/restore needs the upload header, refuses what is not a backup with its code, and emits reset', async () => {
    const f = fixture();
    const backup = zipOf(exportZip(db, dataDir, clock.now()));
    clock.advance(HOUR);
    const added = notebooks.create(db, { name: 'Added later', color: 'red' }, iso(clock.now()));

    // Restore is one of exactly two raw-body routes, each needing the header
    expect([...RAW_BODY_ROUTES]).toEqual(['POST /api/assets', 'POST /api/restore']);
    // Without the same-origin header: a cross-site form could post a zip
    const noHeader = await restoreRequest(backup, { 'content-type': 'application/zip' });
    expect(noHeader.statusCode).toBe(403);
    expect(noHeader.json()).toEqual({ error: 'upload_header_required' });

    // Not labelled as a zip
    const json = await restoreRequest(backup, { 'content-type': 'application/json', [UPLOAD_HEADER]: '1' });
    expect(json.statusCode).toBe(415);
    expect(json.json()).toEqual({ error: 'unsupported_type' });

    // Not a backup
    const wrong = await restoreRequest(Buffer.from('definitely not a zip'));
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json()).toMatchObject({ error: 'invalid_backup', message: expect.any(String) });
    const invalidRow = await restoreRequest(rezip(backup, (p) => (p.data.page[0].title = 42)));
    expect(invalidRow.statusCode).toBe(400);
    expect(invalidRow.json()).toMatchObject({ error: 'invalid_backup', issues: expect.any(Array) });
    expect(events).toEqual([]);
    expect(notebooks.get(db, added.id).name).toBe('Added later');

    // Declared larger than a backup upload may be
    const huge = await restoreRequest(backup, { ...UPLOAD, 'content-length': String(1024 * 1024 * 1024 + 1) });
    expect(huge.statusCode).toBe(413);
    expect(huge.json()).toEqual({ error: 'too_large' });

    const res = await restoreRequest(backup, { 'content-type': 'application/x-zip-compressed', [UPLOAD_HEADER]: '1' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, safetyBackup: 'daedalus-20261218-110000.zip' });
    expect(events).toEqual([{ type: 'reset' }]);
    expect(() => notebooks.get(db, added.id)).toThrow();
    expect(pages.get(db, f.page.id).title).toBe('Runbook');
    // The upload is not kept
    expect(readdirSync(tmpDirFor(dataDir))).toEqual([]);
  });

  it('› an upload streams to a file and stops at the limit', async () => {
    const tmp = tmpDirFor(dataDir);
    const path = await receiveUpload(Readable.from([Buffer.from('0123456789')]), 10, tmp, 10);
    expect(readFileSync(path, 'utf8')).toBe('0123456789');
    rmSync(path);

    const chunks = [Buffer.from('012345'), Buffer.from('6789'), Buffer.from('X')];
    await expect(receiveUpload(Readable.from(chunks), NaN, tmp, 10)).rejects.toBeInstanceOf(
      errorCodes.FST_ERR_CTP_BODY_TOO_LARGE
    );
    await expect(receiveUpload(Readable.from([]), 11, tmp, 10)).rejects.toBeInstanceOf(errorCodes.FST_ERR_CTP_BODY_TOO_LARGE);
    expect(readdirSync(tmp)).toEqual([]);
  });

  it('› an image missing from the assets folder is left out of the backup, which still restores', () => {
    const f = fixture();
    rmSync(assets.path(dataDir, f.gif.sha256));
    writeFileSync(assets.path(dataDir, f.png.sha256), 'damaged on disk');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const name = exportZip(db, dataDir, clock.now());

    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toMatch(/left out 2 image file/);
    expect(Object.keys(unpackBackup(zipOf(name)).files)).toEqual([]);
    const before = snapshot();
    clock.advance(MIN);
    restoreZip(db, dataDir, join(dir, name), clock.now());
    expect(snapshot()).toEqual(before);
  });
});
