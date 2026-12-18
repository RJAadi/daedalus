/**
 * The search index: an FTS5 table with one row per page title (box_id NULL,
 * body '') and one row per box (title '', body = the box's text plus the
 * labels of the diagrams it references). The repositories keep it current.
 *
 * `search_row` maps each page title and box to the rowid of its row, so a
 * reindex or delete goes straight to that row: FTS5 looks rows up only by
 * rowid or MATCH, and a condition on an UNINDEXED column scans the table.
 *
 * Trashed items keep their rows (a box on a trashed page can still be edited
 * and stays indexed); queries leave them out by reading through LIVE_FROM.
 * Purge deletes the rows.
 */
import { tx, type DatabaseSync } from '../db/db.ts';
import type { Id, SearchHit } from '@daedalus/shared';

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

/** Delete the index rows `rowids` and their map entries. */
function dropRows(db: DatabaseSync, rowids: number[]): void {
  const fts = db.prepare('DELETE FROM search WHERE rowid = ?');
  const map = db.prepare('DELETE FROM search_row WHERE rowid = ?');
  for (const rowid of rowids) {
    fts.run(rowid);
    map.run(rowid);
  }
}

const rowidsOf = (rows: unknown[]) => (rows as Array<{ rowid: number }>).map((r) => r.rowid);

/** Add an index row and its map entry. */
function addRow(db: DatabaseSync, title: string, body: string, pageId: Id, boxId: Id | null): void {
  const { lastInsertRowid } = db
    .prepare('INSERT INTO search (title, body, page_id, box_id) VALUES (?, ?, ?, ?)')
    .run(title, body, pageId, boxId);
  db.prepare('INSERT INTO search_row (rowid, page_id, box_id) VALUES (?, ?, ?)').run(lastInsertRowid, pageId, boxId);
}

/** Write (or rewrite) the title row of a page. */
export function indexPage(db: DatabaseSync, pageId: Id): void {
  tx(db, () => {
    dropRows(db, rowidsOf(db.prepare('SELECT rowid FROM search_row WHERE page_id = ? AND box_id IS NULL').all(pageId)));
    const page = db.prepare('SELECT title FROM page WHERE id = ?').get(pageId) as { title: string } | undefined;
    if (page) addRow(db, page.title, '', pageId, null);
  });
}

/**
 * Write (or rewrite) the row of a box from its stored text and box_ref. Diagram
 * labels come from `diagram.labels`, computed when the diagram was written.
 */
export function indexBox(db: DatabaseSync, boxId: Id): void {
  tx(db, () => {
    unindexBox(db, boxId);
    insertBoxRow(db, boxId);
  });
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
  addRow(db, '', body, box.page_id, boxId);
}

export function unindexBox(db: DatabaseSync, boxId: Id): void {
  dropRows(db, rowidsOf(db.prepare('SELECT rowid FROM search_row WHERE box_id = ?').all(boxId)));
}

/** Remove every row (title and boxes) of these pages. */
export function unindexPages(db: DatabaseSync, pageIds: Id[]): void {
  dropRows(
    db,
    rowidsOf(
      db.prepare('SELECT rowid FROM search_row WHERE page_id IN (SELECT value FROM json_each(?))').all(JSON.stringify(pageIds))
    )
  );
}

/** Reindex the boxes that reference a diagram, after its labels may have changed. */
export function reindexDiagram(db: DatabaseSync, diagramId: Id): void {
  const rows = db.prepare("SELECT box_id FROM box_ref WHERE kind = 'diagram' AND ref_id = ?").all(diagramId) as Array<{
    box_id: Id;
  }>;
  for (const { box_id } of rows) indexBox(db, box_id);
}

/** Rebuild the whole index, and its rowid map, from the tables (after a backup restore). */
export function rebuild(db: DatabaseSync): void {
  tx(db, () => {
    db.exec('DELETE FROM search');
    db.exec('DELETE FROM search_row');
    db.exec("INSERT INTO search (title, body, page_id, box_id) SELECT title, '', id, NULL FROM page");
    db.exec('INSERT INTO search_row (rowid, page_id, box_id) SELECT rowid, page_id, NULL FROM search');
    const rows = db.prepare('SELECT id FROM box').all() as Array<{ id: Id }>;
    for (const { id } of rows) insertBoxRow(db, id);
  });
}

// ---- Queries ----------------------------------------------------------------

/** The most results a search returns. */
export const SEARCH_LIMIT = 50;

/** Snippet marks around each match (SearchHit.snippet). */
export const MARK_START = '\u0002';
export const MARK_END = '\u0003';

/**
 * The FTS5 query for what the user typed: each whitespace-separated token as
 * a quoted string (inner quotes doubled), all of them required, the last one
 * as a prefix so results follow typing. Quoting makes every character literal,
 * so `--output`, `a*b`, `NOT` or `(` are searched for, never parsed as query
 * syntax; the tokenizer then splits them as it split the text. NUL separates
 * tokens too (inside a query string it would end it). Null when there is
 * nothing to search for.
 */
export function ftsQuery(input: string): string | null {
  const tokens = input.split(/[\s\u0000]+/).filter(Boolean);
  if (tokens.length === 0) return null;
  return tokens.map((t, i) => `"${t.replaceAll('"', '""')}"${i === tokens.length - 1 ? '*' : ''}`).join(' ');
}

export interface SearchScope {
  notebookId?: Id;
  sectionId?: Id;
}

/**
 * Live page titles and boxes matching `q`, best first (bm25), at most
 * SEARCH_LIMIT. A box hit's snippet comes from its text; a title hit's from
 * the title. Matches are wrapped in MARK_START…MARK_END.
 */
export function searchNotes(db: DatabaseSync, q: string, scope: SearchScope = {}): SearchHit[] {
  const match = ftsQuery(q);
  if (match === null) return [];
  const notebookId = scope.notebookId ?? null;
  const sectionId = scope.sectionId ?? null;
  const rows = db
    .prepare(
      `SELECT search.page_id AS pageId, search.box_id AS boxId, p.title AS title, n.name AS notebook, s.name AS section,
         CASE WHEN search.box_id IS NULL THEN snippet(search, 0, $start, $end, '…', 12)
              ELSE snippet(search, 1, $start, $end, '…', 12) END AS snippet
       FROM ${LIVE_FROM}
       WHERE search MATCH $match
         AND ($notebookId IS NULL OR n.id = $notebookId)
         AND ($sectionId IS NULL OR s.id = $sectionId)
       ORDER BY bm25(search), search.rowid
       LIMIT $limit`
    )
    .all({ start: MARK_START, end: MARK_END, match, notebookId, sectionId, limit: SEARCH_LIMIT }) as Array<{
    pageId: Id;
    boxId: Id | null;
    title: string;
    notebook: string;
    section: string;
    snippet: string;
  }>;
  return rows.map((r) => ({
    pageId: r.pageId,
    boxId: r.boxId,
    title: r.title,
    path: [r.notebook, r.section],
    snippet: r.snippet,
  }));
}
