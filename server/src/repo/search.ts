/**
 * The search index: an FTS5 table with one row per page title (box_id NULL,
 * body '') and one row per box (title '', body = the box's text plus the
 * labels of the diagrams it references). The repositories keep it current.
 *
 * Trashed items keep their rows (a box on a trashed page can still be edited
 * and stays indexed); queries leave them out by reading through LIVE_FROM.
 * Purge deletes the rows.
 */
import { tx, type DatabaseSync } from '../db/db.ts';
import type { Id } from '@daedalus/shared';

/**
 * The FROM clause for search queries: index rows of live pages only, joined to
 * their page (`p`), section (`s`) and notebook (`n`) for paths and scope. A page
 * is live when `deleted_at IS NULL`; trashing a notebook or section stamps every
 * page under it, and restore never leaves a live page under a trashed parent.
 */
export const LIVE_FROM = `search
  JOIN page p ON p.id = search.page_id AND p.deleted_at IS NULL
  JOIN section s ON s.id = p.section_id
  JOIN notebook n ON n.id = s.notebook_id`;

/** Write (or rewrite) the title row of a page. */
export function indexPage(db: DatabaseSync, pageId: Id): void {
  db.prepare('DELETE FROM search WHERE page_id = ? AND box_id IS NULL').run(pageId);
  db.prepare("INSERT INTO search (title, body, page_id, box_id) SELECT title, '', id, NULL FROM page WHERE id = ?").run(
    pageId
  );
}

/**
 * Write (or rewrite) the row of a box from its stored text and box_ref. Diagram
 * labels come from `diagram.labels`, computed when the diagram was written.
 */
export function indexBox(db: DatabaseSync, boxId: Id): void {
  unindexBox(db, boxId);
  insertBoxRow(db, boxId);
}

function insertBoxRow(db: DatabaseSync, boxId: Id): void {
  const box = db.prepare('SELECT page_id, text FROM box WHERE id = ?').get(boxId) as
    | { page_id: Id; text: string }
    | undefined;
  if (!box) return;
  const diagrams = db
    .prepare(
      "SELECT d.labels FROM box_ref r JOIN diagram d ON d.id = r.ref_id WHERE r.box_id = ? AND r.kind = 'diagram' ORDER BY r.ref_id"
    )
    .all(boxId) as Array<{ labels: string }>;
  const body = [box.text, ...diagrams.map((d) => d.labels)].filter(Boolean).join('\n');
  db.prepare("INSERT INTO search (title, body, page_id, box_id) VALUES ('', ?, ?, ?)").run(body, box.page_id, boxId);
}

export function unindexBox(db: DatabaseSync, boxId: Id): void {
  db.prepare('DELETE FROM search WHERE box_id = ?').run(boxId);
}

/** Remove every row (title and boxes) of these pages. */
export function unindexPages(db: DatabaseSync, pageIds: Id[]): void {
  db.prepare('DELETE FROM search WHERE page_id IN (SELECT value FROM json_each(?))').run(JSON.stringify(pageIds));
}

/** Reindex the boxes that reference a diagram, after its labels may have changed. */
export function reindexDiagram(db: DatabaseSync, diagramId: Id): void {
  const rows = db.prepare("SELECT box_id FROM box_ref WHERE kind = 'diagram' AND ref_id = ?").all(diagramId) as Array<{
    box_id: Id;
  }>;
  for (const { box_id } of rows) indexBox(db, box_id);
}

/** Rebuild the whole index from the tables (after a backup restore). */
export function rebuild(db: DatabaseSync): void {
  tx(db, () => {
    db.exec('DELETE FROM search');
    db.exec("INSERT INTO search (title, body, page_id, box_id) SELECT title, '', id, NULL FROM page");
    const rows = db.prepare('SELECT id FROM box').all() as Array<{ id: Id }>;
    for (const { id } of rows) insertBoxRow(db, id);
  });
}
