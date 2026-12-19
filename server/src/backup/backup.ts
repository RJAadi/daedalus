/**
 * Backup and restore: a zip of a versioned JSON export of the tables, plus the
 * image files.
 *
 * A backup is `$DATA_DIR/backups/daedalus-YYYYMMDD-HHMMSS.zip` (export time,
 * UTC) holding exactly:
 * - `manifest.json`: `{ app: 'daedalus', schemaVersion, createdAt, counts }`;
 * - `data.json`: every row of the TABLES as stored, keyed by table. `secret`
 *   stays out (the passcode and session keys stay with the server), and so do
 *   the search index and the scheduler's state, which a restore rebuilds or keeps;
 * - `assets/<sha256>`: the bytes of each image, once per distinct hash.
 *
 * A restore checks the whole archive before it changes anything (layout,
 * schema version, every row, every image against its hash), takes a safety
 * backup of the current data, then replaces every table in one transaction and
 * rebuilds the search index. The columns the server derives (box.text, box.code,
 * box_ref, diagram.labels) are computed again from the docs and diagrams, never taken
 * from the file. A refusal or a failure leaves the database and
 * the assets folder as they were.
 */

import { createHash } from 'node:crypto';
import {
  closeSync,
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { ulid } from 'ulid';
import { z, type ZodError } from 'zod';
import {
  ASSET_MIMES,
  BACKUP_MAX_BYTES,
  DIAGRAM_MAX_BYTES,
  DOC_MAX_BYTES,
  FLUENT_COLOR_KEYS,
  IMAGE_MAX_BYTES,
  SettingsPatchSchema,
  validateDoc,
  type BackupEntry,
  type DocJSON,
} from '@daedalus/shared';
import { SCHEMA_VERSION, tx, type DatabaseSync } from '../db/db.ts';
import { NotFoundError } from '../repo/rows.ts';
import * as assetsRepo from '../repo/assets.ts';
import * as boxesRepo from '../repo/boxes.ts';
import * as diagramsRepo from '../repo/diagrams.ts';
import * as searchRepo from '../repo/search.ts';
import { ZipFormatError, ZipReader, ZipWriter, type ZipEntry } from './zip.ts';

/** The tables a backup carries, each with its sort order, parents before children. */
const TABLES = [
  ['notebook', 'id'],
  ['section', 'id'],
  ['page', 'id'],
  ['box', 'id'],
  ['box_ref', 'box_id, kind, ref_id'],
  ['diagram', 'id'],
  ['asset', 'id'],
  ['setting', 'key'],
] as const;
type Table = (typeof TABLES)[number][0];

/**
 * The tables a backup leaves out: the secrets (a restore keeps the passcode),
 * the search index and its rowid map (rebuilt), the scheduler's last runs and
 * the migration log (both server state).
 */
export const NOT_BACKED_UP = ['secret', 'search', 'search_row', 'job_run', 'schema_migrations'] as const;

/** The only names the API accepts as a backup; checked before any filesystem access. */
export const BACKUP_NAME = /^daedalus-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})\.zip$/;

export const backupDirFor = (dataDir: string) => join(dataDir, 'backups');

/** Where uploads and restores stage files: beside the assets, so a rename moves them in. */
export const tmpDirFor = (dataDir: string) => join(dataDir, 'tmp');

export type BackupErrorCode = 'invalid_name' | 'invalid_backup' | 'newer_backup' | 'safety_backup_failed';

/** A refused backup operation; the HTTP layer answers `{ error: code, message, issues? }`. */
export class BackupError extends Error {
  public readonly code: BackupErrorCode;
  public readonly statusCode: number;
  /** The schema's findings, when data.json failed validation. */
  public readonly issues?: ZodError['issues'];

  constructor(
    code: BackupErrorCode,
    message: string,
    { statusCode = 400, issues, cause }: { statusCode?: number; issues?: ZodError['issues']; cause?: unknown } = {}
  ) {
    super(message, { cause });
    this.name = 'BackupError';
    this.code = code;
    this.statusCode = statusCode;
    this.issues = issues;
  }
}

const invalid = (message: string, issues?: ZodError['issues']) => new BackupError('invalid_backup', message, { issues });

// ---- Archive contents -------------------------------------------------------

export interface Manifest {
  app: 'daedalus';
  schemaVersion: number;
  createdAt: string;
  counts: Record<'notebooks' | 'sections' | 'pages' | 'boxes' | 'diagrams' | 'assets', number>;
}

const iso = z.string().datetime();
const id = z.string().min(1).max(200);
const int = z.number().int();
const owner = z.string().min(1);
const flag = z.union([z.literal(0), z.literal(1)]);
const maxBytes = (max: number) => z.string().refine((s) => Buffer.byteLength(s, 'utf8') <= max, 'Too large');

/** Rows as the tables store them (column names and values), one schema per table. */
const ROWS = {
  notebook: z
    .object({
      id,
      owner,
      name: z.string(),
      color: z.enum(FLUENT_COLOR_KEYS),
      position: z.string().min(1),
      created_at: iso,
      updated_at: iso,
      deleted_at: iso.nullable(),
      deleted_root: flag,
      version: int,
    })
    .strict(),
  section: z
    .object({
      id,
      owner,
      notebook_id: id,
      name: z.string(),
      color: z.enum(FLUENT_COLOR_KEYS),
      position: z.string().min(1),
      created_at: iso,
      updated_at: iso,
      deleted_at: iso.nullable(),
      deleted_root: flag,
      version: int,
    })
    .strict(),
  page: z
    .object({
      id,
      owner,
      section_id: id,
      parent_page_id: id.nullable(),
      title: z.string(),
      page_date: iso,
      position: z.string().min(1),
      created_at: iso,
      updated_at: iso,
      deleted_at: iso.nullable(),
      deleted_root: flag,
      version: int,
    })
    .strict(),
  box: z
    .object({
      id,
      owner,
      page_id: id,
      x: int,
      y: int,
      width: z.number().positive().nullable(),
      z: int,
      geom_version: int,
      doc: maxBytes(DOC_MAX_BYTES).superRefine((doc, ctx) => {
        try {
          validateDoc(JSON.parse(doc));
        } catch (error) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Not a valid document: ${(error as Error).message}` });
        }
      }),
      // Derived from doc: computed again on restore, so it may be left out
      text: z.string().optional(),
      code: z.string().optional(),
      doc_version: int,
      conflict_of: id.nullable(),
      created_at: iso,
      updated_at: iso,
    })
    .strict(),
  box_ref: z.object({ box_id: id, kind: z.enum(['diagram', 'asset']), ref_id: id }).strict(),
  diagram: z
    .object({
      id,
      owner,
      xml: maxBytes(DIAGRAM_MAX_BYTES),
      svg: maxBytes(DIAGRAM_MAX_BYTES),
      draft_xml: maxBytes(DIAGRAM_MAX_BYTES).nullable(),
      draft_base_version: int.positive().nullable(),
      // Derived from xml: computed again on restore, so it may be left out
      labels: z.string().optional(),
      version: int,
      created_at: iso,
      updated_at: iso,
    })
    .strict()
    // As the server writes them: a draft has a base version, at most the saved one, and no draft has none
    .superRefine((row, ctx) => {
      if ((row.draft_xml === null) !== (row.draft_base_version === null)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['draft_base_version'],
          message: 'A draft and its base version come together',
        });
      } else if (row.draft_base_version !== null && row.draft_base_version > row.version) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['draft_base_version'], message: 'Above the diagram version' });
      }
    }),
  asset: z
    .object({
      id,
      owner,
      // Names the file under assets/: never anything but a hash
      sha256: z.string().regex(/^[0-9a-f]{64}$/),
      mime: z.enum(ASSET_MIMES),
      size: int.nonnegative(),
      filename: z.string(),
      created_at: iso,
    })
    .strict(),
  setting: z
    .object({ key: z.string().min(1), value: z.string() })
    .strict()
    .superRefine((row, ctx) => {
      if (row.key !== 'settings') return;
      let ok = false;
      try {
        ok = SettingsPatchSchema.safeParse(JSON.parse(row.value)).success;
      } catch {
        // not JSON
      }
      if (!ok) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Not valid settings', path: ['value'] });
    }),
} satisfies Record<Table, z.ZodTypeAny>;

const DataSchema = z
  .object(Object.fromEntries(TABLES.map(([table]) => [table, z.array(ROWS[table])])) as {
    [T in Table]: z.ZodArray<(typeof ROWS)[T]>;
  })
  .strict();
type Data = z.infer<typeof DataSchema>;

/** data.json as a restore reads it: box_ref, derived from the docs, may be left out. */
const DataFileSchema = DataSchema.extend({ box_ref: DataSchema.shape.box_ref.optional() });
type DataFile = z.infer<typeof DataFileSchema>;

const ManifestSchema = z.object({
  app: z.literal('daedalus'),
  schemaVersion: int.positive(),
  createdAt: iso,
  counts: z.record(int.nonnegative()),
});

const MANIFEST_MAX_BYTES = 1024 * 1024;
/** JSON.parse needs data.json as one string, and V8 strings stop short of 512 MiB. */
const DATA_MAX_BYTES = 500 * 1024 * 1024;
/**
 * All entries together, uncompressed. Images are stored as they are, so a real
 * backup under the upload limit unpacks to at most that plus data.json; a zip
 * bomb unpacks to far more.
 */
const TOTAL_MAX_BYTES = BACKUP_MAX_BYTES + DATA_MAX_BYTES;

/**
 * upgraders[v] turns schema-v data.json into schema v + 1. Each runs before
 * the data is validated. Schema 1 is the first, so there are none yet.
 */
export const upgraders: Record<number, (data: unknown) => unknown> = {};

// ---- Export -----------------------------------------------------------------

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

function readTables(db: DatabaseSync): Data {
  return Object.fromEntries(
    TABLES.map(([table, order]) => [table, db.prepare(`SELECT * FROM ${table} ORDER BY ${order}`).all()])
  ) as unknown as Data;
}

function countsOf(data: Data): Manifest['counts'] {
  return {
    notebooks: data.notebook.length,
    sections: data.section.length,
    pages: data.page.length,
    boxes: data.box.length,
    diagrams: data.diagram.length,
    assets: data.asset.length,
  };
}

/** `daedalus-YYYYMMDD-HHMMSS.zip` for the instant `ms` (UTC). */
function nameAt(ms: number): string {
  const stamp = new Date(ms).toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');
  return `daedalus-${stamp}.zip`;
}

/**
 * Writes a backup of the current data and returns its name. Never replaces a
 * file: a second backup in the same second takes the next free second. The
 * zip is written and synced under a temporary name, then renamed, so a crash
 * can't leave a partial file under a backup name. The rows are read in one go,
 * so the export is a consistent snapshot. An image file that is missing or no
 * longer matches its hash is left out (with a warning), so the backup still restores.
 */
export function exportZip(db: DatabaseSync, dataDir: string, now: number): string {
  const dir = backupDirFor(dataDir);
  mkdirSync(dir, { recursive: true });
  const data = readTables(db);
  const manifest: Manifest = {
    app: 'daedalus',
    schemaVersion: SCHEMA_VERSION,
    createdAt: new Date(now).toISOString(),
    counts: countsOf(data),
  };

  let at = Math.floor(now / 1000) * 1000;
  while (existsSync(join(dir, nameAt(at)))) at += 1000;
  const name = nameAt(at);
  const temp = join(dir, `.${name}.${ulid()}.part`);
  const skipped: string[] = [];
  try {
    const fd = openSync(temp, 'wx', 0o600);
    try {
      const zip = new ZipWriter(fd, now);
      zip.add('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2)), true);
      zip.add('data.json', Buffer.from(JSON.stringify(data)), true);
      // Rows of different owners can share one file
      for (const sha of new Set(data.asset.map((a) => a.sha256))) {
        let bytes: Buffer;
        try {
          bytes = readFileSync(assetsRepo.path(dataDir, sha));
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
          skipped.push(sha);
          continue;
        }
        if (sha256(bytes) !== sha) {
          skipped.push(sha);
          continue;
        }
        // Images are compressed already: stored as they are
        zip.add(`assets/${sha}`, bytes);
      }
      zip.finish();
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temp, join(dir, name));
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
  if (skipped.length) {
    console.warn(`Backup ${name}: left out ${skipped.length} image file(s) that are missing or damaged: ${skipped.join(', ')}`);
  }
  return name;
}

// ---- Files ------------------------------------------------------------------

const isMissing = (error: unknown) => (error as NodeJS.ErrnoException | null)?.code === 'ENOENT';

/** The export time a backup's name records. */
function stampOf(name: string): string {
  const [, y, mo, d, h, mi, s] = BACKUP_NAME.exec(name)!;
  return new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +s)).toISOString();
}

/** The backups in `dir`, newest first; [] when it doesn't exist yet. Other files are ignored. */
export function listBackups(dir: string): BackupEntry[] {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch (error) {
    if (isMissing(error)) return [];
    throw error;
  }
  const entries: BackupEntry[] = [];
  for (const name of names) {
    if (!BACKUP_NAME.test(name)) continue;
    const stat = lstatSync(join(dir, name));
    if (stat.isFile()) entries.push({ name, size: stat.size, createdAt: stampOf(name) });
  }
  // The stamp sorts as the name does
  return entries.sort((a, b) => (a.name < b.name ? 1 : a.name > b.name ? -1 : 0));
}

/** Deletes all but the newest `keep` backups (always keeping one); returns the deleted names. */
export function pruneBackups(dir: string, keep: number): string[] {
  if (!Number.isFinite(keep)) return [];
  const doomed = listBackups(dir).slice(Math.max(1, Math.floor(keep)));
  for (const { name } of doomed) unlinkSync(join(dir, name));
  return doomed.map((b) => b.name);
}

/** The path of backup `name` in `dir`. A name that isn't exactly a backup name is invalid_name. */
export function backupPath(dir: string, name: string): string {
  if (!BACKUP_NAME.test(name)) throw new BackupError('invalid_name', 'Not a backup file name');
  return join(dir, name);
}

/** The path of an existing backup file; a name that is missing, or not a plain file, is not found. */
export function existingBackup(dir: string, name: string): string {
  const path = backupPath(dir, name);
  let isFile: boolean;
  try {
    isFile = lstatSync(path).isFile();
  } catch (error) {
    if (isMissing(error)) throw new NotFoundError('Backup', name);
    throw error;
  }
  if (!isFile) throw new NotFoundError('Backup', name);
  return path;
}

export function deleteBackup(dir: string, name: string): void {
  unlinkSync(existingBackup(dir, name));
}

// ---- Restore ----------------------------------------------------------------

const ASSET_ENTRY = /^assets\/([0-9a-f]{64})$/;

/** A name a careless or hostile archive might use to write outside its folder. */
const unsafeName = (name: string) =>
  name.startsWith('/') || name.includes('\\') || /^[A-Za-z]:/.test(name) || name.split('/').includes('..');

interface Layout {
  manifest: ZipEntry;
  data: ZipEntry;
  assets: Map<string, ZipEntry>;
}

/** The entries by role. Anything outside the layout, or larger than it may be, is refused. */
function layout(entries: ZipEntry[]): Layout {
  let manifest: ZipEntry | undefined;
  let data: ZipEntry | undefined;
  const assets = new Map<string, ZipEntry>();
  let total = 0;
  for (const entry of entries) {
    const { name } = entry;
    const label = JSON.stringify(name);
    if (unsafeName(name)) throw invalid(`The backup has an entry with an unsafe name: ${label}`);
    total += entry.size;
    if (name === 'manifest.json' || name === 'data.json') {
      if ((name === 'manifest.json' ? manifest : data) !== undefined) throw invalid(`The backup has ${label} twice`);
      if (entry.size > (name === 'manifest.json' ? MANIFEST_MAX_BYTES : DATA_MAX_BYTES)) throw invalid(`${label} is too large`);
      if (name === 'manifest.json') manifest = entry;
      else data = entry;
      continue;
    }
    if (name === 'assets/' && entry.size === 0) continue; // a folder entry, as zip tools add
    const asset = ASSET_ENTRY.exec(name);
    if (!asset) throw invalid(`The backup has an unexpected entry: ${label}`);
    if (assets.has(asset[1])) throw invalid(`The backup has ${label} twice`);
    if (entry.size > IMAGE_MAX_BYTES) throw invalid(`${label} is larger than an image may be`);
    assets.set(asset[1], entry);
  }
  if (!manifest) throw invalid('The backup has no manifest.json');
  if (!data) throw invalid('The backup has no data.json');
  if (total > TOTAL_MAX_BYTES) throw invalid('The backup unpacks to more than a backup can hold');
  return { manifest, data, assets };
}

function readEntry(zip: ZipReader, entry: ZipEntry, max: number): Buffer {
  try {
    return zip.read(entry, max);
  } catch (error) {
    if (error instanceof ZipFormatError) throw invalid(error.message);
    throw error;
  }
}

function parseJson(zip: ZipReader, entry: ZipEntry, max: number): unknown {
  try {
    return JSON.parse(readEntry(zip, entry, max).toString('utf8'));
  } catch (error) {
    if (error instanceof BackupError) throw error;
    throw invalid(`${entry.name} is not valid JSON`);
  }
}

/** A ZodError as invalid_backup, its first finding in the message. */
function fromZod(file: string, error: ZodError): BackupError {
  const [first] = error.issues;
  const where = first?.path.length ? `${first.path.join('.')}: ` : '';
  return invalid(`${file} is not valid (${where}${first?.message})`, error.issues);
}

/** The manifest, checked: a Daedalus backup no newer than this server. */
function readManifest(zip: ZipReader, entry: ZipEntry): Manifest {
  const raw = parseJson(zip, entry, MANIFEST_MAX_BYTES) as { app?: unknown; schemaVersion?: unknown } | null;
  if (raw === null || typeof raw !== 'object' || raw.app !== 'daedalus') throw invalid('This is not a Daedalus backup');
  const { schemaVersion } = raw;
  if (typeof schemaVersion === 'number' && Number.isInteger(schemaVersion) && schemaVersion > SCHEMA_VERSION) {
    throw new BackupError(
      'newer_backup',
      `This backup is from a newer version of Daedalus (schema ${schemaVersion}; this server reads up to ${SCHEMA_VERSION})`
    );
  }
  const parsed = ManifestSchema.safeParse(raw);
  if (!parsed.success) throw fromZod('manifest.json', parsed.error);
  return parsed.data as Manifest;
}

/**
 * data.json, upgraded to the current schema and validated row by row, with
 * the derived columns computed again (see withDerived).
 */
function readData(zip: ZipReader, entry: ZipEntry, schemaVersion: number): Data {
  let data = parseJson(zip, entry, DATA_MAX_BYTES);
  for (let v = schemaVersion; v < SCHEMA_VERSION; v++) {
    const upgrade = upgraders[v];
    if (!upgrade) throw invalid(`Backups with schema version ${v} can't be upgraded`);
    data = upgrade(data);
  }
  const parsed = DataFileSchema.safeParse(data);
  if (!parsed.success) throw fromZod('data.json', parsed.error);
  return withDerived(parsed.data);
}

/**
 * The columns the server derives on every write, computed with the same code:
 * box.text, box.code and box_ref from each box's doc, diagram.labels from each diagram's
 * XML. The file's values are ignored, so a backup that was edited, merged or
 * written by another exporter restores with the references its docs show: the
 * cleanup never takes a diagram or image a box still shows, a page gets the
 * metadata of its diagrams, and search finds what the docs and diagrams say.
 */
function withDerived(data: DataFile): Data {
  const refs: Data['box_ref'] = [];
  const box = data.box.map((row) => {
    // The doc passed validateDoc while the rows were checked
    const { text, code, refs: shown } = boxesRepo.docDerived(JSON.parse(row.doc) as DocJSON);
    for (const { kind, refId } of shown) refs.push({ box_id: row.id, kind, ref_id: refId });
    return { ...row, text, code };
  });
  const diagram = data.diagram.map((row) => ({ ...row, labels: diagramsRepo.labelText(row.xml) }));
  return { ...data, box, box_ref: refs, diagram };
}

/** SQLITE_CONSTRAINT, the primary code of every constraint failure. */
const SQLITE_CONSTRAINT = 19;

const isConstraintError = (error: unknown) =>
  (error as { code?: unknown }).code === 'ERR_SQLITE_ERROR' &&
  (((error as { errcode?: number }).errcode ?? 0) & 0xff) === SQLITE_CONSTRAINT;

/** Inserts rows by the table's own column list, so only known columns are ever named. */
function insertRows(db: DatabaseSync, table: Table, rows: readonly object[]): void {
  const columns = (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((c) => c.name);
  const stmt = db.prepare(
    `INSERT INTO ${table} (${columns.map((c) => `"${c}"`).join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`
  );
  for (const row of rows) {
    const values = row as Record<string, unknown>;
    stmt.run(...(columns.map((c) => values[c] ?? null) as never[]));
  }
}

/** Runs inside the restore's transaction. */
function replaceAll(db: DatabaseSync, data: Data): void {
  for (const [table] of [...TABLES].reverse()) db.exec(`DELETE FROM ${table}`);
  for (const [table] of TABLES) insertRows(db, table, data[table]);
  searchRepo.rebuild(db);
}

/**
 * Replaces all data with the backup in `zip`: its bytes, or the path of a file
 * holding them. Checks everything first, so a refusal (BackupError, 400)
 * changes nothing. Then it writes a safety backup of the current data
 * (safety_backup_failed, 500, if it can't), moves the images that aren't
 * stored yet into the assets folder, and replaces every table and the search
 * index in one transaction, with the derived columns computed from the docs
 * and diagrams rather than read from the file. If that fails, the moved images and the safety
 * backup are removed again. The secrets and the scheduler's state stay as they
 * are; images no row names any more are left for the daily cleanup. The caller
 * emits `reset`.
 */
export function restoreZip(
  db: DatabaseSync,
  dataDir: string,
  zip: Uint8Array | string,
  now: number
): { safetyBackup: string } {
  let reader: ZipReader;
  try {
    reader = ZipReader.open(zip);
  } catch (error) {
    if (error instanceof ZipFormatError) throw invalid(error.message);
    throw error;
  }
  const staging = join(tmpDirFor(dataDir), `restore-${ulid()}`);
  try {
    const parts = layout(reader.entries);
    const manifest = readManifest(reader, parts.manifest);
    const data = readData(reader, parts.data, manifest.schemaVersion);
    const named = new Set(data.asset.map((a) => a.sha256));
    for (const sha of parts.assets.keys()) {
      if (!named.has(sha)) throw invalid(`assets/${sha} belongs to no image in data.json`);
    }

    // Every image is checked, even one already stored; new ones are staged
    mkdirSync(staging, { recursive: true });
    const staged: string[] = [];
    for (const [sha, entry] of parts.assets) {
      const bytes = readEntry(reader, entry, IMAGE_MAX_BYTES);
      if (sha256(bytes) !== sha) throw invalid(`assets/${sha} doesn't match its hash`);
      if (existsSync(assetsRepo.path(dataDir, sha))) continue;
      writeFileSync(join(staging, sha), bytes);
      staged.push(sha);
    }

    let safetyBackup: string;
    try {
      safetyBackup = exportZip(db, dataDir, now);
    } catch (error) {
      throw new BackupError('safety_backup_failed', 'Could not write the safety backup, so nothing was restored', {
        statusCode: 500,
        cause: error,
      });
    }

    const moved: string[] = [];
    try {
      mkdirSync(join(dataDir, 'assets'), { recursive: true });
      for (const sha of staged) {
        const target = assetsRepo.path(dataDir, sha);
        if (existsSync(target)) continue;
        renameSync(join(staging, sha), target);
        moved.push(target);
      }
      tx(db, () => replaceAll(db, data));
    } catch (error) {
      for (const file of moved) rmSync(file, { force: true });
      // The data is as it was, so the safety backup would only count against retention
      rmSync(join(backupDirFor(dataDir), safetyBackup), { force: true });
      // A constraint the schema can't see, such as a box whose page isn't in the file.
      // Anything else (a full disk, an I/O error) is the server's problem: a 500.
      if (isConstraintError(error)) {
        throw invalid(`The backup doesn't fit the database: ${(error as Error).message}`);
      }
      throw error;
    }
    return { safetyBackup };
  } finally {
    reader.close();
    rmSync(staging, { recursive: true, force: true });
  }
}
