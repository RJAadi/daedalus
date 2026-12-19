import { generateKeyBetween } from 'fractional-indexing';
import type { DatabaseSync } from '../db/db.ts';
import type { Id, ISO } from '@daedalus/shared';

/** A write carried a stale version. `current` is the row as it is now, for the 409 body. */
export class VersionConflictError<T = unknown> extends Error {
  public readonly current: T;

  constructor(current: T) {
    super('Version conflict: the item changed since this version');
    this.name = 'VersionConflictError';
    this.current = current;
  }
}

export class NotFoundError extends Error {
  constructor(entity: string, id: Id) {
    super(`${entity} not found: ${id}`);
    this.name = 'NotFoundError';
  }
}

/** A client-chosen id is already taken by a different item (a box id reused on another page). */
export class IdInUseError extends Error {
  constructor(entity: string, id: Id) {
    super(`${entity} id already in use: ${id}`);
    this.name = 'IdInUseError';
  }
}

/** A reorder's `after` is not a live sibling of the item moved (itself, trashed, unknown, or under another parent). */
export class NotASiblingError extends Error {
  constructor(entity: string, after: Id) {
    super(`after must be a live sibling: ${entity} ${after} is not one`);
    this.name = 'NotASiblingError';
  }
}

/** A page would nest deeper than two levels below a top-level page, or under itself. */
export class DepthError extends Error {
  constructor(message = 'Pages nest at most two levels below a top-level page') {
    super(message);
    this.name = 'DepthError';
  }
}

/** A diagram draft claims a base version the diagram has not reached. */
export class BaseVersionError extends Error {
  constructor(public readonly current: number) {
    super(`baseVersion is above the current version (${current})`);
    this.name = 'BaseVersionError';
  }
}

export type Row = Record<string, unknown>;

// JSON column definitions per table
const JSON_COLUMNS: Record<string, Set<string>> = {
  box: new Set(['doc']),
};

// Columns kept out of the API objects
const HIDDEN_COLUMNS: Record<string, Set<string>> = {
  notebook: new Set(['deleted_root']),
  section: new Set(['deleted_root']),
  page: new Set(['deleted_root']),
  box: new Set(['text', 'code']),
  asset: new Set(['owner']),
};

/**
 * Convert snake_case to camelCase
 */
function snakeToCamel(str: string): string {
  return str.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase());
}

/**
 * Convert camelCase to snake_case
 */
function camelToSnake(str: string): string {
  return str.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
}

/**
 * Convert a database row to a camelCase object with parsed JSON columns
 */
export function rowToObject<T>(tableName: string, row: Row): T {
  const jsonCols = JSON_COLUMNS[tableName] || new Set();
  const hidden = HIDDEN_COLUMNS[tableName] || new Set();
  const result: Row = {};

  for (const [key, value] of Object.entries(row)) {
    if (hidden.has(key)) continue;
    const camelKey = snakeToCamel(key);
    result[camelKey] = jsonCols.has(key) && value !== null ? JSON.parse(value as string) : value;
  }

  return result as T;
}

/**
 * Convert a camelCase object to a database row with stringified JSON columns
 */
export function objectToRow(tableName: string, obj: Row): Row {
  const jsonCols = JSON_COLUMNS[tableName] || new Set();
  const result: Row = {};

  for (const [key, value] of Object.entries(obj)) {
    const snakeKey = camelToSnake(key);
    result[snakeKey] = jsonCols.has(snakeKey) && value !== null ? JSON.stringify(value) : value;
  }

  return result;
}

/**
 * Build a SET clause for UPDATE statements from a patch object
 */
export function buildSetClause(tableName: string, patch: Row): {
  setClause: string;
  values: unknown[];
} {
  const row = objectToRow(tableName, patch);
  const keys = Object.keys(row);

  if (keys.length === 0) {
    throw new Error('Cannot update with empty patch');
  }

  const setClause = keys.map((key) => `"${key}" = ?`).join(', ');
  const values = keys.map((key) => row[key]);

  return { setClause, values };
}

/** Insert a camelCase object (columns as given) into `tableName`. */
export function insertRow(db: DatabaseSync, tableName: string, obj: Row): void {
  const row = objectToRow(tableName, obj);
  const columns = Object.keys(row);
  const placeholders = columns.map(() => '?').join(', ');
  db.prepare(`INSERT INTO ${tableName} (${columns.map((c) => `"${c}"`).join(', ')}) VALUES (${placeholders})`).run(
    ...(columns.map((c) => row[c]) as never[])
  );
}

/** Update the columns in `patch` (camelCase) of the row `id`. */
export function updateRow(db: DatabaseSync, tableName: string, id: Id, patch: Row): void {
  const { setClause, values } = buildSetClause(tableName, patch);
  db.prepare(`UPDATE ${tableName} SET ${setClause} WHERE id = ?`).run(...(values as never[]), id);
}

/**
 * A position key after every row of `tableName` matching `where`. Trashed rows
 * count, so an item restored to its old position never collides with a newer one.
 */
export function endPosition(db: DatabaseSync, tableName: string, where: string, ...params: unknown[]): string {
  const row = db.prepare(`SELECT MAX(position) AS last FROM ${tableName} WHERE ${where}`).get(...(params as never[])) as {
    last: string | null;
  };
  return generateKeyBetween(row.last, null);
}

/**
 * A position key right after the sibling `after` (null = before the first).
 * `siblings` are in list order. The key is strictly below the next larger key,
 * so siblings that share a key (one restored from Trash) still get a valid key.
 */
export function positionAfter(siblings: Array<{ id: Id; position: string }>, after: Id | null, entity: string): string {
  if (after === null) return generateKeyBetween(null, siblings[0]?.position ?? null);
  const anchor = siblings.find((s) => s.id === after);
  if (!anchor) throw new NotFoundError(entity, after);
  const next = siblings.find((s) => s.position > anchor.position);
  return generateKeyBetween(anchor.position, next?.position ?? null);
}

/**
 * Move the live row `id` of `table` right after its live sibling `after`
 * (null: first), and bump its version. Its siblings are the live rows `where`
 * picks (with `params`), the row itself left out; the position is worked out
 * from theirs. A missing or trashed row throws NotFoundError; an `after` that
 * isn't one of its siblings, NotASiblingError.
 */
export function moveAmong(
  db: DatabaseSync,
  table: string,
  entity: string,
  id: Id,
  after: Id | null,
  now: ISO,
  where: string,
  ...params: unknown[]
): void {
  const row = db.prepare(`SELECT version, deleted_at FROM ${table} WHERE id = ?`).get(id) as
    | { version: number; deleted_at: string | null }
    | undefined;
  if (!row || row.deleted_at !== null) throw new NotFoundError(entity, id);
  const siblings = db
    .prepare(`SELECT id, position FROM ${table} WHERE ${where} AND id != ? AND deleted_at IS NULL ORDER BY position, id`)
    .all(...(params as never[]), id) as Array<{ id: Id; position: string }>;
  if (after !== null && !siblings.some((s) => s.id === after)) throw new NotASiblingError(entity, after);
  updateRow(db, table, id, { position: positionAfter(siblings, after, entity), updatedAt: now, version: row.version + 1 });
}

/** Drop undefined values, so a patch writes only the keys it was given. */
export function defined<T extends object>(obj: T): Partial<T> {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as Partial<T>;
}
