import { ulid } from 'ulid';
import { tx, type DatabaseSync } from '../db/db.ts';
import type { FluentColorKey, Id, ISO, Section } from '@daedalus/shared';
import * as notebooks from './notebooks.ts';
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

const TABLE = 'section';

export type SectionInput = { notebookId: Id; name: string; color: FluentColorKey };
export type SectionPatch = { name?: string; color?: FluentColorKey; position?: string };

/** Live sections of every notebook, in list order. */
export function list(db: DatabaseSync): Section[] {
  const rows = db.prepare('SELECT * FROM section WHERE deleted_at IS NULL ORDER BY position, id').all() as Row[];
  return rows.map((row) => rowToObject<Section>(TABLE, row));
}

/** A section, live or in Trash. */
export function get(db: DatabaseSync, id: Id): Section {
  const row = db.prepare('SELECT * FROM section WHERE id = ?').get(id) as Row | undefined;
  if (!row) throw new NotFoundError('Section', id);
  return rowToObject<Section>(TABLE, row);
}

/** A new section at the end of a live notebook. */
export function create(db: DatabaseSync, input: SectionInput, now: ISO): Section {
  if (notebooks.get(db, input.notebookId).deletedAt !== null) throw new NotFoundError('Notebook', input.notebookId);
  const id = ulid();
  insertRow(db, TABLE, {
    id,
    notebookId: input.notebookId,
    name: input.name,
    color: input.color,
    position: endPosition(db, TABLE, 'notebook_id = ?', input.notebookId),
    version: 0,
    createdAt: now,
    updatedAt: now,
  });
  return get(db, id);
}

export function patch(db: DatabaseSync, id: Id, fields: SectionPatch, version: number, now: ISO): Section {
  const current = get(db, id);
  if (current.version !== version) throw new VersionConflictError(current);
  updateRow(db, TABLE, id, { ...defined(fields), updatedAt: now, version: version + 1 });
  return get(db, id);
}

/** Put a live section right after the live section `after` of the same notebook (null: first). It stays in its notebook. */
export function move(db: DatabaseSync, id: Id, after: Id | null, now: ISO): Section {
  return tx(db, () => {
    const current = get(db, id);
    if (current.deletedAt !== null) throw new NotFoundError('Section', id);
    const siblings = db
      .prepare('SELECT id, position FROM section WHERE notebook_id = ? AND id != ? AND deleted_at IS NULL ORDER BY position, id')
      .all(current.notebookId, id) as Array<{ id: Id; position: string }>;
    if (after !== null && !siblings.some((s) => s.id === after)) throw new NotASiblingError('Section', after);
    updateRow(db, TABLE, id, { position: positionAfter(siblings, after, 'Section'), updatedAt: now, version: current.version + 1 });
    return get(db, id);
  });
}
