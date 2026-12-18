import { ulid } from 'ulid';
import { tx, type DatabaseSync } from '../db/db.ts';
import type { FluentColorKey, Id, ISO, Notebook } from '@daedalus/shared';
import {
  defined,
  endPosition,
  insertRow,
  NotASiblingError,
  NotFoundError,
  positionAfter,
  rowToObject,
  updateRow,
  VersionConflictError,
  type Row,
} from './rows.ts';

const TABLE = 'notebook';

export type NotebookInput = { name: string; color: FluentColorKey };
export type NotebookPatch = { name?: string; color?: FluentColorKey; position?: string };

/** Live notebooks, in list order. */
export function list(db: DatabaseSync): Notebook[] {
  const rows = db.prepare('SELECT * FROM notebook WHERE deleted_at IS NULL ORDER BY position, id').all() as Row[];
  return rows.map((row) => rowToObject<Notebook>(TABLE, row));
}

/** A notebook, live or in Trash. */
export function get(db: DatabaseSync, id: Id): Notebook {
  const row = db.prepare('SELECT * FROM notebook WHERE id = ?').get(id) as Row | undefined;
  if (!row) throw new NotFoundError('Notebook', id);
  return rowToObject<Notebook>(TABLE, row);
}

/** A new notebook at the end of the list. */
export function create(db: DatabaseSync, input: NotebookInput, now: ISO): Notebook {
  const id = ulid();
  insertRow(db, TABLE, {
    id,
    name: input.name,
    color: input.color,
    position: endPosition(db, TABLE, '1 = 1'),
    version: 0,
    createdAt: now,
    updatedAt: now,
  });
  return get(db, id);
}

export function patch(db: DatabaseSync, id: Id, fields: NotebookPatch, version: number, now: ISO): Notebook {
  const current = get(db, id);
  if (current.version !== version) throw new VersionConflictError(current);
  updateRow(db, TABLE, id, { ...defined(fields), updatedAt: now, version: version + 1 });
  return get(db, id);
}

/** Put a live notebook right after the live notebook `after` (null: first). The position is worked out here. */
export function move(db: DatabaseSync, id: Id, after: Id | null, now: ISO): Notebook {
  return tx(db, () => {
    const current = get(db, id);
    if (current.deletedAt !== null) throw new NotFoundError('Notebook', id);
    const siblings = db
      .prepare('SELECT id, position FROM notebook WHERE id != ? AND deleted_at IS NULL ORDER BY position, id')
      .all(id) as Array<{ id: Id; position: string }>;
    if (after !== null && !siblings.some((s) => s.id === after)) throw new NotASiblingError('Notebook', after);
    updateRow(db, TABLE, id, { position: positionAfter(siblings, after, 'Notebook'), updatedAt: now, version: current.version + 1 });
    return get(db, id);
  });
}
