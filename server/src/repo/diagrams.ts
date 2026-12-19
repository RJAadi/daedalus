import { tx, type DatabaseSync } from '../db/db.ts';
import type { DiagramFull, DiagramMeta, Id, ISO } from '@daedalus/shared';
import { labelsFromXml } from '../diagrams/labels.ts';
import { reindexDiagram } from './search.ts';
import { BaseVersionError, NotFoundError, VersionConflictError, type Row } from './rows.ts';

const META_COLUMNS = 'id, version, draft_xml IS NOT NULL AS has_draft, created_at, updated_at';

function toMeta(row: Row): DiagramMeta {
  return {
    id: row.id as Id,
    version: row.version as number,
    hasDraft: row.has_draft === 1,
    createdAt: row.created_at as ISO,
    updatedAt: row.updated_at as ISO,
  };
}

function meta(db: DatabaseSync, id: Id): DiagramMeta {
  const row = db.prepare(`SELECT ${META_COLUMNS} FROM diagram WHERE id = ?`).get(id) as Row | undefined;
  if (!row) throw new NotFoundError('Diagram', id);
  return toMeta(row);
}

/**
 * The search text of a diagram: its labels, one per line. Parsing a large
 * diagram takes a while (hundreds of ms at 10 MB), so it runs when the XML is
 * written and is stored in `diagram.labels`; box reindexing reads that column.
 * A restore computes it the same way.
 */
export function labelText(xml: string): string {
  return labelsFromXml(xml).join('\n');
}

/**
 * Create a diagram with the client's id. Idempotent: if the id exists, its
 * stored metadata comes back unchanged. Boxes that already reference the id
 * are reindexed with its labels.
 */
export function create(db: DatabaseSync, input: { id: Id; xml: string; svg: string }, now: ISO): DiagramMeta {
  return tx(db, () => {
    const exists = db.prepare('SELECT 1 FROM diagram WHERE id = ?').get(input.id);
    if (!exists) {
      db.prepare('INSERT INTO diagram (id, xml, svg, labels, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(
        input.id,
        input.xml,
        input.svg,
        labelText(input.xml),
        now,
        now
      );
      reindexDiagram(db, input.id);
    }
    return meta(db, input.id);
  });
}

export function get(db: DatabaseSync, id: Id): DiagramFull {
  const row = db.prepare(`SELECT ${META_COLUMNS}, xml, draft_xml, draft_base_version FROM diagram WHERE id = ?`).get(id) as
    | Row
    | undefined;
  if (!row) throw new NotFoundError('Diagram', id);
  return {
    ...toMeta(row),
    xml: row.xml as string,
    draftXml: row.draft_xml as string | null,
    draftBaseVersion: row.draft_base_version as number | null,
  };
}

/** Save the editor's XML and SVG preview: checks and bumps the version, clears the draft, reindexes referencing boxes. */
export function save(db: DatabaseSync, id: Id, xml: string, svg: string, version: number, now: ISO): DiagramMeta {
  return tx(db, () => {
    const current = meta(db, id);
    if (current.version !== version) throw new VersionConflictError(current);
    db.prepare(
      'UPDATE diagram SET xml = ?, svg = ?, labels = ?, draft_xml = NULL, draft_base_version = NULL, version = version + 1, updated_at = ? WHERE id = ?'
    ).run(xml, svg, labelText(xml), now, id);
    reindexDiagram(db, id);
    return meta(db, id);
  });
}

/**
 * Store the open editor's autosave with the version its content is built on.
 * The saved diagram, its version and updatedAt stay as they are. A save can
 * land elsewhere after that editor opened, so the base may be older than the
 * current version, but never newer.
 */
export function setDraft(db: DatabaseSync, id: Id, xml: string, baseVersion: number): DiagramMeta {
  return tx(db, () => {
    const current = meta(db, id);
    if (baseVersion > current.version) throw new BaseVersionError(current.version);
    db.prepare('UPDATE diagram SET draft_xml = ?, draft_base_version = ? WHERE id = ?').run(xml, baseVersion, id);
    return meta(db, id);
  });
}

export function clearDraft(db: DatabaseSync, id: Id): DiagramMeta {
  meta(db, id);
  db.prepare('UPDATE diagram SET draft_xml = NULL, draft_base_version = NULL WHERE id = ?').run(id);
  return meta(db, id);
}

/** The SVG preview, with the version and updatedAt for its ETag. */
export function preview(db: DatabaseSync, id: Id): { svg: string; version: number; updatedAt: ISO } {
  const row = db.prepare('SELECT svg, version, updated_at FROM diagram WHERE id = ?').get(id) as
    | { svg: string; version: number; updated_at: ISO }
    | undefined;
  if (!row) throw new NotFoundError('Diagram', id);
  return { svg: row.svg, version: row.version, updatedAt: row.updated_at };
}

/** Metadata of the diagrams the boxes of a page reference (for PageContent). */
export function listByPage(db: DatabaseSync, pageId: Id): DiagramMeta[] {
  const rows = db
    .prepare(
      `SELECT ${META_COLUMNS} FROM diagram WHERE id IN (
         SELECT r.ref_id FROM box_ref r JOIN box b ON b.id = r.box_id WHERE b.page_id = ? AND r.kind = 'diagram'
       ) ORDER BY id`
    )
    .all(pageId) as Row[];
  return rows.map(toMeta);
}
