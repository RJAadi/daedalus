/**
 * Trash. Deleting a notebook, section or page stamps it and its
 * live descendants with one `deleted_at`; `deleted_root = 1` marks the item the
 * user deleted. That set is a batch: restore and purge act on exactly one batch,
 * found by walking down from its root through items with the same `deleted_at`
 * that aren't roots themselves (an item deleted earlier on its own stays in
 * Trash as its own entry).
 *
 * Restore puts the batch back where it was. If that parent is gone (purged) or
 * itself in Trash, a section goes to the notebook "Restored" and a page to the
 * section "Restored" of the first notebook, each created if missing. A subpage
 * whose parent page is gone goes to the top level of its section. So a live
 * item never sits under a trashed one, which search relies on (search.ts).
 */
import { tx, type DatabaseSync } from '../db/db.ts';
import type { FluentColorKey, Id, ISO, Notebook, Page, Section, TrashEntry, TrashKind } from '@daedalus/shared';
import * as notebooks from './notebooks.ts';
import * as sections from './sections.ts';
import * as pages from './pages.ts';
import { unindexPages } from './search.ts';
import { endPosition, NotFoundError } from './rows.ts';

/** The items a delete or restore changed, for upsert events. */
export type TreeItems = { notebooks: Notebook[]; sections: Section[]; pages: Page[] };
/** The ids a purge removed, for delete events. */
export type Purged = { notebooks: Id[]; sections: Id[]; pages: Id[]; boxes: Id[] };

export const RESTORED = 'Restored';
const RESTORED_COLOR: FluentColorKey = 'anchor';

type Batch = { notebooks: Id[]; sections: Id[]; pages: Id[] };

const ENTITY: Record<TrashKind, string> = { notebook: 'Notebook', section: 'Section', page: 'Page' };

const json = (ids: Id[]) => JSON.stringify(ids);

function ids(db: DatabaseSync, sql: string, ...params: unknown[]): Id[] {
  return (db.prepare(sql).all(...(params as never[])) as Array<{ id: Id }>).map((r) => r.id);
}

function getItem(db: DatabaseSync, kind: TrashKind, id: Id): Notebook | Section | Page {
  return kind === 'notebook' ? notebooks.get(db, id) : kind === 'section' ? sections.get(db, id) : pages.get(db, id);
}

function items(db: DatabaseSync, b: Batch): TreeItems {
  return {
    notebooks: b.notebooks.map((id) => notebooks.get(db, id)),
    sections: b.sections.map((id) => sections.get(db, id)),
    pages: b.pages.map((id) => pages.get(db, id)),
  };
}

/** Set `deleted_at` on a batch, `deleted_root` on `rootId` only (null clears it everywhere). */
function stamp(db: DatabaseSync, b: Batch, deletedAt: ISO | null, rootId: Id | null, now: ISO): void {
  for (const [table, list] of [
    ['notebook', b.notebooks],
    ['section', b.sections],
    ['page', b.pages],
  ] as const) {
    db.prepare(
      `UPDATE ${table} SET deleted_at = ?, deleted_root = (id IS ?), version = version + 1, updated_at = ?
       WHERE id IN (SELECT value FROM json_each(?))`
    ).run(deletedAt, rootId, now, json(list));
  }
}

/** Send a live item and everything live under it to Trash. Already in Trash: nothing changes. */
export function softDelete(db: DatabaseSync, kind: TrashKind, id: Id, now: ISO): TreeItems {
  return tx(db, () => {
    const item = getItem(db, kind, id);
    const b: Batch = { notebooks: [], sections: [], pages: [] };
    if (item.deletedAt !== null) {
      b[`${kind}s`].push(id);
      return items(db, b);
    }
    if (kind === 'notebook') {
      b.notebooks = [id];
      b.sections = ids(db, 'SELECT id FROM section WHERE notebook_id = ? AND deleted_at IS NULL', id);
    }
    if (kind === 'section') b.sections = [id];
    b.pages =
      kind === 'page'
        ? pages.subtree(db, id).filter((p) => p.deletedAt === null).map((p) => p.id)
        : ids(db, 'SELECT id FROM page WHERE section_id IN (SELECT value FROM json_each(?)) AND deleted_at IS NULL', json(b.sections));
    stamp(db, b, now, id, now);
    return items(db, b);
  });
}

/** The root row of a Trash entry; anything else is not found. */
function root(db: DatabaseSync, kind: TrashKind, id: Id): { deletedAt: ISO } {
  const row = db.prepare(`SELECT deleted_at AS deletedAt FROM ${kind} WHERE id = ? AND deleted_root = 1`).get(id) as
    | { deletedAt: ISO }
    | undefined;
  if (!row) throw new NotFoundError(`${ENTITY[kind]} in Trash`, id);
  return row;
}

/** The batch whose root is `kind`/`id`, deleted at `deletedAt`. */
function batch(db: DatabaseSync, kind: TrashKind, id: Id, deletedAt: ISO): Batch {
  const b: Batch = { notebooks: [], sections: [], pages: [] };
  if (kind === 'notebook') {
    b.notebooks = [id];
    b.sections = ids(db, 'SELECT id FROM section WHERE notebook_id = ? AND deleted_at = ? AND deleted_root = 0', id, deletedAt);
  }
  if (kind === 'section') b.sections = [id];
  const start =
    kind === 'page'
      ? [id]
      : ids(
          db,
          `SELECT id FROM page WHERE section_id IN (SELECT value FROM json_each(?)) AND parent_page_id IS NULL
           AND deleted_at = ? AND deleted_root = 0`,
          json(b.sections),
          deletedAt
        );
  b.pages = ids(
    db,
    `WITH RECURSIVE down(id) AS (
       SELECT value FROM json_each(?)
       UNION
       SELECT p.id FROM page p JOIN down ON p.parent_page_id = down.id WHERE p.deleted_at = ? AND p.deleted_root = 0
     )
     SELECT id FROM down`,
    json(start),
    deletedAt
  );
  return b;
}

function isLive(db: DatabaseSync, table: 'notebook' | 'section' | 'page', id: Id | null): boolean {
  if (id === null) return false;
  return db.prepare(`SELECT 1 FROM ${table} WHERE id = ? AND deleted_at IS NULL`).get(id) !== undefined;
}

function restoredNotebook(db: DatabaseSync, now: ISO, created: TreeItems): Id {
  const found = ids(db, 'SELECT id FROM notebook WHERE name = ? AND deleted_at IS NULL ORDER BY position, id LIMIT 1', RESTORED);
  if (found.length) return found[0];
  const nb = notebooks.create(db, { name: RESTORED, color: RESTORED_COLOR }, now);
  created.notebooks.push(nb);
  return nb.id;
}

function restoredSection(db: DatabaseSync, now: ISO, created: TreeItems): Id {
  const first = ids(db, 'SELECT id FROM notebook WHERE deleted_at IS NULL ORDER BY position, id LIMIT 1');
  const notebookId = first.length ? first[0] : restoredNotebook(db, now, created);
  const found = ids(
    db,
    'SELECT id FROM section WHERE notebook_id = ? AND name = ? AND deleted_at IS NULL ORDER BY position, id LIMIT 1',
    notebookId,
    RESTORED
  );
  if (found.length) return found[0];
  const s = sections.create(db, { notebookId, name: RESTORED, color: RESTORED_COLOR }, now);
  created.sections.push(s);
  return s.id;
}

/** Where a restored page batch goes: its old place when that is live and deep enough, else a fallback. */
function placePage(db: DatabaseSync, page: Page, batchPages: Id[], now: ISO, created: TreeItems): void {
  const inBatch = new Set(batchPages);
  const height = Math.max(...pages.subtree(db, page.id).filter((p) => inBatch.has(p.id)).map((p) => p.d));

  let sectionId = page.sectionId;
  let parentPageId = page.parentPageId;
  if (parentPageId !== null) {
    const parent = isLive(db, 'page', parentPageId) ? pages.get(db, parentPageId) : null;
    if (parent && pages.depth(db, parent.id) + 1 + height <= pages.MAX_DEPTH) {
      if (parent.sectionId === sectionId) return; // back where it was
      sectionId = parent.sectionId;
    } else {
      if (parent) sectionId = parent.sectionId;
      parentPageId = null;
    }
  } else if (isLive(db, 'section', sectionId)) {
    return; // back where it was
  }
  if (!isLive(db, 'section', sectionId)) {
    sectionId = restoredSection(db, now, created);
    parentPageId = null;
  }

  const position = endPosition(db, 'page', 'section_id = ? AND parent_page_id IS ?', sectionId, parentPageId);
  db.prepare('UPDATE page SET parent_page_id = ?, position = ? WHERE id = ?').run(parentPageId, position, page.id);
  db.prepare('UPDATE page SET section_id = ? WHERE id IN (SELECT value FROM json_each(?))').run(sectionId, json(batchPages));
}

/** Bring back exactly one batch. Returns the restored items and any "Restored" container created for them. */
export function restore(db: DatabaseSync, kind: TrashKind, id: Id, now: ISO): TreeItems {
  return tx(db, () => {
    const { deletedAt } = root(db, kind, id);
    const b = batch(db, kind, id, deletedAt);
    const created: TreeItems = { notebooks: [], sections: [], pages: [] };

    if (kind === 'section') {
      const s = sections.get(db, id);
      if (!isLive(db, 'notebook', s.notebookId)) {
        const notebookId = restoredNotebook(db, now, created);
        const position = endPosition(db, 'section', 'notebook_id = ?', notebookId);
        db.prepare('UPDATE section SET notebook_id = ?, position = ? WHERE id = ?').run(notebookId, position, id);
      }
    }
    if (kind === 'page') placePage(db, pages.get(db, id), b.pages, now, created);

    stamp(db, b, null, null, now);
    const restored = items(db, b);
    return {
      notebooks: [...created.notebooks, ...restored.notebooks],
      sections: [...created.sections, ...restored.sections],
      pages: restored.pages,
    };
  });
}

/** Delete one batch for good: its rows, their boxes, box_ref and search rows. Files are the cleanup's job. */
export function purge(db: DatabaseSync, kind: TrashKind, id: Id): Purged {
  return tx(db, () => {
    const { deletedAt } = root(db, kind, id);
    const b = batch(db, kind, id, deletedAt);
    const boxes = ids(db, 'SELECT id FROM box WHERE page_id IN (SELECT value FROM json_each(?)) ORDER BY id', json(b.pages));
    unindexPages(db, b.pages);
    db.prepare('DELETE FROM page WHERE id IN (SELECT value FROM json_each(?))').run(json(b.pages)); // boxes cascade
    db.prepare('DELETE FROM section WHERE id IN (SELECT value FROM json_each(?))').run(json(b.sections));
    db.prepare('DELETE FROM notebook WHERE id IN (SELECT value FROM json_each(?))').run(json(b.notebooks));
    return { ...b, boxes };
  });
}

/** Purge every Trash entry deleted before `cutoff` (the daily cleanup's retention). */
export function purgeOlderThan(db: DatabaseSync, cutoff: ISO): Purged {
  return purgeRoots(db, (e) => e.deletedAt < cutoff);
}

/** Purge every Trash entry, whenever it was deleted (Empty Trash). */
export function purgeAll(db: DatabaseSync): Purged {
  return purgeRoots(db, () => true);
}

function purgeRoots(db: DatabaseSync, which: (entry: Root) => boolean): Purged {
  return tx(db, () => {
    const all: Purged = { notebooks: [], sections: [], pages: [], boxes: [] };
    for (const entry of roots(db).filter(which)) {
      const p = purge(db, entry.kind, entry.id);
      all.notebooks.push(...p.notebooks);
      all.sections.push(...p.sections);
      all.pages.push(...p.pages);
      all.boxes.push(...p.boxes);
    }
    return all;
  });
}

function nameOf(db: DatabaseSync, table: 'notebook' | 'section', id: Id): string[] {
  const row = db.prepare(`SELECT name FROM ${table} WHERE id = ?`).get(id) as { name: string } | undefined;
  return row ? [row.name] : [];
}

/** Where a Trash entry was: notebook, section, then parent pages, leaving out any that no longer exist. */
function pathOf(db: DatabaseSync, kind: TrashKind, id: Id): string[] {
  if (kind === 'notebook') return [];
  if (kind === 'section') return nameOf(db, 'notebook', sections.get(db, id).notebookId);
  const page = pages.get(db, id);
  const section = db.prepare('SELECT name, notebook_id FROM section WHERE id = ?').get(page.sectionId) as
    | { name: string; notebook_id: Id }
    | undefined;
  const above: string[] = [];
  let parentId = page.parentPageId;
  while (parentId !== null && above.length < pages.MAX_DEPTH + 1) {
    const parent = db.prepare('SELECT title, parent_page_id FROM page WHERE id = ?').get(parentId) as
      | { title: string; parent_page_id: Id | null }
      | undefined;
    if (!parent) break;
    above.unshift(parent.title);
    parentId = parent.parent_page_id;
  }
  return [...(section ? [...nameOf(db, 'notebook', section.notebook_id), section.name] : []), ...above];
}

type Root = { kind: TrashKind; id: Id; name: string; deletedAt: ISO; color: FluentColorKey | null };

function roots(db: DatabaseSync): Root[] {
  return db
    .prepare(
      `SELECT 'notebook' AS kind, id, name, deleted_at AS deletedAt, color FROM notebook WHERE deleted_root = 1
       UNION ALL SELECT 'section', id, name, deleted_at, color FROM section WHERE deleted_root = 1
       UNION ALL SELECT 'page', id, title, deleted_at, NULL FROM page WHERE deleted_root = 1
       ORDER BY deletedAt DESC, kind, id`
    )
    .all() as Root[];
}

/**
 * Trash entries (the items the user deleted, not what went with them), newest
 * first. A notebook or section also has its colour, and counts what went with
 * it: a notebook its sections and all their pages, a section its pages.
 */
export function list(db: DatabaseSync): TrashEntry[] {
  return roots(db).map((r) => {
    const entry: TrashEntry = { kind: r.kind, id: r.id, name: r.name, path: pathOf(db, r.kind, r.id), deletedAt: r.deletedAt };
    if (r.kind === 'page') return entry;
    const b = batch(db, r.kind, r.id, r.deletedAt);
    if (r.color) entry.color = r.color;
    entry.counts = r.kind === 'notebook' ? { sections: b.sections.length, pages: b.pages.length } : { pages: b.pages.length };
    return entry;
  });
}
