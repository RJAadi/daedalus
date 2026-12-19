/**
 * The search index: an FTS5 table with one row per page title (box_id NULL,
 * the other columns '') and one row per box (title ''; `text` and `code`, the
 * box's text and its code blocks' text; `labels`, the labels of the diagrams
 * it references). The parts are apart so a hit says which one matched. The
 * repositories keep it current.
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
import type { Id, SearchHit, SearchHitKind } from '@daedalus/shared';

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

/** What an index row holds: a page title, or a box's parts. */
interface RowText {
  title: string;
  text: string;
  code: string;
  labels: string;
}

/** Add an index row and its map entry. */
function addRow(db: DatabaseSync, row: RowText, pageId: Id, boxId: Id | null): void {
  const { lastInsertRowid } = db
    .prepare('INSERT INTO search (title, text, code, labels, page_id, box_id) VALUES (?, ?, ?, ?, ?, ?)')
    .run(row.title, row.text, row.code, row.labels, pageId, boxId);
  db.prepare('INSERT INTO search_row (rowid, page_id, box_id) VALUES (?, ?, ?)').run(lastInsertRowid, pageId, boxId);
}

/** Write (or rewrite) the title row of a page. */
export function indexPage(db: DatabaseSync, pageId: Id): void {
  tx(db, () => {
    dropRows(db, rowidsOf(db.prepare('SELECT rowid FROM search_row WHERE page_id = ? AND box_id IS NULL').all(pageId)));
    const page = db.prepare('SELECT title FROM page WHERE id = ?').get(pageId) as { title: string } | undefined;
    if (page) addRow(db, { title: page.title, text: '', code: '', labels: '' }, pageId, null);
  });
}

/**
 * Write (or rewrite) the row of a box from its stored text and code and its
 * box_ref. Diagram labels come from `diagram.labels`, computed when the
 * diagram was written.
 */
export function indexBox(db: DatabaseSync, boxId: Id): void {
  tx(db, () => {
    unindexBox(db, boxId);
    insertBoxRow(db, boxId);
  });
}

function insertBoxRow(db: DatabaseSync, boxId: Id): void {
  const box = db.prepare('SELECT page_id, text, code FROM box WHERE id = ?').get(boxId) as
    | { page_id: Id; text: string; code: string }
    | undefined;
  if (!box) return;
  const diagrams = db
    .prepare(
      "SELECT d.labels FROM box_ref r JOIN diagram d ON d.id = r.ref_id WHERE r.box_id = ? AND r.kind = 'diagram' ORDER BY r.ref_id"
    )
    .all(boxId) as Array<{ labels: string }>;
  const labels = diagrams
    .map((d) => d.labels)
    .filter(Boolean)
    .join('\n');
  addRow(db, { title: '', text: box.text, code: box.code, labels }, box.page_id, boxId);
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
    db.exec("INSERT INTO search (title, text, code, labels, page_id, box_id) SELECT title, '', '', '', id, NULL FROM page");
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
 * A box row's parts, in the order a tie goes: each its column in the index,
 * the kind of hit it makes and its snippet's length in tokens. Code gets a
 * longer one: a command line is many short tokens, and the view shows the
 * line that matched, whole where it can.
 */
const BOX_PARTS: Array<{ column: number; kind: SearchHitKind; snippet: 'text' | 'code' | 'labels'; tokens: number }> = [
  { column: 1, kind: 'text', snippet: 'text', tokens: 12 },
  { column: 2, kind: 'code', snippet: 'code', tokens: 32 },
  { column: 3, kind: 'diagram', snippet: 'labels', tokens: 12 },
];

const marksIn = (snippet: string) => snippet.split(MARK_START).length - 1;

/**
 * Live page titles and boxes matching `q`, best first (bm25), at most
 * SEARCH_LIMIT. A title hit's snippet comes from the title. A box hit's comes
 * from the part (text, code or diagram labels) that shows the most matches,
 * and its kind says which. Matches are wrapped in MARK_START…MARK_END.
 */
export function searchNotes(db: DatabaseSync, q: string, scope: SearchScope = {}): SearchHit[] {
  const match = ftsQuery(q);
  if (match === null) return [];
  const notebookId = scope.notebookId ?? null;
  const sectionId = scope.sectionId ?? null;
  const rows = db
    .prepare(
      `SELECT search.page_id AS pageId, search.box_id AS boxId, p.title AS title, n.name AS notebook, s.name AS section,
         CASE WHEN search.box_id IS NULL THEN snippet(search, 0, $start, $end, '…', 12) END AS title_snippet,
         ${BOX_PARTS.map(
           (part) =>
             `CASE WHEN search.box_id IS NOT NULL THEN snippet(search, ${part.column}, $start, $end, '…', ${part.tokens}) END AS ${part.snippet}`
         ).join(',\n         ')}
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
    title_snippet: string | null;
    text: string | null;
    code: string | null;
    labels: string | null;
  }>;
  return rows.map((r) => {
    let kind: SearchHitKind = 'title';
    let snippet = r.title_snippet ?? '';
    if (r.boxId !== null) {
      // The part with the most matches (a query can match words across parts); the first part on a tie
      let best = -1;
      for (const part of BOX_PARTS) {
        const text = r[part.snippet] ?? '';
        const marks = marksIn(text);
        if (marks > best) {
          best = marks;
          kind = part.kind;
          snippet = text;
        }
      }
    }
    return { pageId: r.pageId, boxId: r.boxId, kind, title: r.title, path: [r.notebook, r.section], snippet };
  });
}
