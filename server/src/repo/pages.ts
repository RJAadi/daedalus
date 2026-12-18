import { ulid } from 'ulid';
import { tx, type DatabaseSync } from '../db/db.ts';
import type { Id, ISO, Page } from '@daedalus/shared';
import * as sections from './sections.ts';
import { indexPage } from './search.ts';
import {
  defined,
  DepthError,
  endPosition,
  insertRow,
  NotFoundError,
  positionAfter,
  rowToObject,
  updateRow,
  VersionConflictError,
  type Row,
} from './rows.ts';

const TABLE = 'page';

/** Subpage levels allowed below a top-level page. */
export const MAX_DEPTH = 2;

export type PageInput = { sectionId: Id; title: string; parentPageId?: Id | null; pageDate?: ISO };
export type PagePatch = { title?: string; pageDate?: ISO; position?: string };
export type PageMove = { sectionId: Id; parentPageId: Id | null; after: Id | null };

/** Live pages of every section, in list order. */
export function list(db: DatabaseSync): Page[] {
  const rows = db.prepare('SELECT * FROM page WHERE deleted_at IS NULL ORDER BY position, id').all() as Row[];
  return rows.map((row) => rowToObject<Page>(TABLE, row));
}

/** A page, live or in Trash. */
export function get(db: DatabaseSync, id: Id): Page {
  const row = db.prepare('SELECT * FROM page WHERE id = ?').get(id) as Row | undefined;
  if (!row) throw new NotFoundError('Page', id);
  return rowToObject<Page>(TABLE, row);
}

/** How many pages are above `id`: 0 for a top-level page. Ancestors no longer stored end the walk. */
export function depth(db: DatabaseSync, id: Id): number {
  const row = db
    .prepare(
      `WITH RECURSIVE up(id, parent, d) AS (
         SELECT id, parent_page_id, 0 FROM page WHERE id = ?
         UNION ALL
         SELECT p.id, p.parent_page_id, up.d + 1 FROM page p JOIN up ON p.id = up.parent WHERE up.d < 16
       )
       SELECT MAX(d) AS d FROM up`
    )
    .get(id) as { d: number | null };
  return row.d ?? 0;
}

/** `id` and every page below it, trashed ones included, with their depth relative to `id`. */
export function subtree(db: DatabaseSync, id: Id): Array<{ id: Id; d: number; deletedAt: ISO | null }> {
  return db
    .prepare(
      `WITH RECURSIVE down(id, d) AS (
         SELECT id, 0 FROM page WHERE id = ?
         UNION ALL
         SELECT p.id, down.d + 1 FROM page p JOIN down ON p.parent_page_id = down.id WHERE down.d < 16
       )
       SELECT down.id, down.d, page.deleted_at AS deletedAt FROM down JOIN page ON page.id = down.id`
    )
    .all(id) as Array<{ id: Id; d: number; deletedAt: ISO | null }>;
}

function liveSection(db: DatabaseSync, sectionId: Id): void {
  if (sections.get(db, sectionId).deletedAt !== null) throw new NotFoundError('Section', sectionId);
}

/** A live page of `sectionId` that can hold subpages; `null` stays top level. */
function liveParent(db: DatabaseSync, sectionId: Id, parentPageId: Id | null): Page | null {
  if (parentPageId === null) return null;
  const parent = get(db, parentPageId);
  if (parent.deletedAt !== null || parent.sectionId !== sectionId) throw new NotFoundError('Page', parentPageId);
  return parent;
}

/** A new page at the end of its section, or of its parent's subpages. */
export function create(db: DatabaseSync, input: PageInput, now: ISO): Page {
  return tx(db, () => {
    liveSection(db, input.sectionId);
    const parent = liveParent(db, input.sectionId, input.parentPageId ?? null);
    if (parent && depth(db, parent.id) + 1 > MAX_DEPTH) throw new DepthError();

    const id = ulid();
    insertRow(db, TABLE, {
      id,
      sectionId: input.sectionId,
      parentPageId: parent?.id ?? null,
      title: input.title,
      pageDate: input.pageDate ?? now,
      position: endPosition(db, TABLE, 'section_id = ? AND parent_page_id IS ?', input.sectionId, parent?.id ?? null),
      version: 0,
      createdAt: now,
      updatedAt: now,
    });
    indexPage(db, id);
    return get(db, id);
  });
}

export function patch(db: DatabaseSync, id: Id, fields: PagePatch, version: number, now: ISO): Page {
  return tx(db, () => {
    const current = get(db, id);
    if (current.version !== version) throw new VersionConflictError(current);
    updateRow(db, TABLE, id, { ...defined(fields), updatedAt: now, version: version + 1 });
    if (fields.title !== undefined) indexPage(db, id);
    return get(db, id);
  });
}

/**
 * Move a live page, with its subpages, to `parentPageId` (null = top level) in
 * `sectionId`, right after the sibling `after` (null = first). Returns every
 * page whose row changed, the moved page first.
 */
export function move(db: DatabaseSync, id: Id, to: PageMove, now: ISO): Page[] {
  return tx(db, () => {
    const page = get(db, id);
    if (page.deletedAt !== null) throw new NotFoundError('Page', id);
    liveSection(db, to.sectionId);
    const parent = liveParent(db, to.sectionId, to.parentPageId);

    const below = subtree(db, id);
    if (parent && below.some((p) => p.id === parent.id)) {
      throw new DepthError('A page can’t move under itself or its own subpages');
    }
    const height = Math.max(...below.filter((p) => p.deletedAt === null).map((p) => p.d));
    if ((parent ? depth(db, parent.id) + 1 : 0) + height > MAX_DEPTH) throw new DepthError();

    const siblings = db
      .prepare(
        'SELECT id, position FROM page WHERE section_id = ? AND parent_page_id IS ? AND id != ? AND deleted_at IS NULL ORDER BY position, id'
      )
      .all(to.sectionId, to.parentPageId, id) as Array<{ id: Id; position: string }>;
    const position = positionAfter(siblings, to.after, 'Page');

    updateRow(db, TABLE, id, {
      sectionId: to.sectionId,
      parentPageId: to.parentPageId,
      position,
      updatedAt: now,
      version: page.version + 1,
    });
    const changed = [id];
    if (to.sectionId !== page.sectionId) {
      const descendants = below.filter((p) => p.id !== id).map((p) => p.id);
      db.prepare(
        'UPDATE page SET section_id = ?, updated_at = ?, version = version + 1 WHERE id IN (SELECT value FROM json_each(?))'
      ).run(to.sectionId, now, JSON.stringify(descendants));
      changed.push(...descendants);
    }
    return changed.map((pageId) => get(db, pageId));
  });
}
