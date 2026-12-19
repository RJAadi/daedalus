import { tx, type DatabaseSync } from '../db/db.ts';
import { docRefs, docSearchText, validateDoc, type Box, type DocJSON, type Geometry, type Id, type ISO } from '@daedalus/shared';
import * as pages from './pages.ts';
import { indexBox, unindexBox } from './search.ts';
import { IdInUseError, insertRow, NotFoundError, rowToObject, updateRow, VersionConflictError, type Row } from './rows.ts';

const TABLE = 'box';

export type BoxInput = Geometry & { id: Id; pageId: Id; doc: DocJSON; conflictOf?: Id | null };

/** The boxes of a page (live or in Trash), bottom to top. */
export function listByPage(db: DatabaseSync, pageId: Id): Box[] {
  const rows = db.prepare('SELECT * FROM box WHERE page_id = ? ORDER BY z, id').all(pageId) as Row[];
  return rows.map((row) => rowToObject<Box>(TABLE, row));
}

export function get(db: DatabaseSync, id: Id): Box {
  const row = db.prepare('SELECT * FROM box WHERE id = ?').get(id) as Row | undefined;
  if (!row) throw new NotFoundError('Box', id);
  return rowToObject<Box>(TABLE, row);
}

export interface DocDerived {
  /** `box.text` and `box.code`: the document's search text, all but code and the code. */
  text: string;
  code: string;
  /** The `box_ref` rows: the diagrams and images the document shows. */
  refs: Array<{ kind: 'diagram' | 'asset'; refId: Id }>;
}

/** What the server stores beside a document. A restore computes it the same way. */
export function docDerived(doc: DocJSON): DocDerived {
  const { diagramIds, assetIds } = docRefs(doc);
  return {
    ...docSearchText(doc),
    refs: [
      ...diagramIds.map((refId) => ({ kind: 'diagram' as const, refId })),
      ...assetIds.map((refId) => ({ kind: 'asset' as const, refId })),
    ],
  };
}

/** Store the document's text and references, and reindex the box. */
function writeDocDerived(db: DatabaseSync, id: Id, doc: DocJSON): void {
  const { text, code, refs } = docDerived(doc);
  db.prepare('UPDATE box SET text = ?, code = ? WHERE id = ?').run(text, code, id);
  db.prepare('DELETE FROM box_ref WHERE box_id = ?').run(id);
  const ref = db.prepare('INSERT INTO box_ref (box_id, kind, ref_id) VALUES (?, ?, ?)');
  for (const { kind, refId } of refs) ref.run(id, kind, refId);
  indexBox(db, id);
}

/**
 * Create a box with the client's id. Idempotent: if the id exists on the same
 * page, the stored box comes back unchanged; on another page it throws
 * IdInUseError (returning that box would put it on the wrong page). The page
 * may be in Trash. Throws DocError for an invalid document.
 */
export function create(db: DatabaseSync, input: BoxInput, now: ISO): Box {
  return tx(db, () => {
    const existing = db.prepare('SELECT * FROM box WHERE id = ?').get(input.id) as Row | undefined;
    if (existing) {
      if (existing.page_id !== input.pageId) throw new IdInUseError('Box', input.id);
      return rowToObject<Box>(TABLE, existing);
    }
    const doc = validateDoc(input.doc);
    pages.get(db, input.pageId);
    insertRow(db, TABLE, {
      id: input.id,
      pageId: input.pageId,
      x: input.x,
      y: input.y,
      width: input.width,
      z: input.z,
      doc,
      conflictOf: input.conflictOf ?? null,
      createdAt: now,
      updatedAt: now,
    });
    writeDocDerived(db, input.id, doc);
    return get(db, input.id);
  });
}

/** Move or resize. Checks and bumps geomVersion only. */
export function setGeometry(db: DatabaseSync, id: Id, g: Geometry, geomVersion: number, now: ISO): Box {
  const current = get(db, id);
  if (current.geomVersion !== geomVersion) throw new VersionConflictError(current);
  updateRow(db, TABLE, id, { x: g.x, y: g.y, width: g.width, z: g.z, geomVersion: geomVersion + 1, updatedAt: now });
  return get(db, id);
}

/**
 * Replace the document. Checks and bumps docVersion only; rewrites the text,
 * box_ref and the search row. Throws DocError for an invalid document.
 */
export function setDoc(db: DatabaseSync, id: Id, doc: DocJSON, docVersion: number, now: ISO): Box {
  return tx(db, () => {
    const current = get(db, id);
    if (current.docVersion !== docVersion) throw new VersionConflictError(current);
    const valid = validateDoc(doc);
    updateRow(db, TABLE, id, { doc: valid, docVersion: docVersion + 1, updatedAt: now });
    writeDocDerived(db, id, valid);
    return get(db, id);
  });
}

/** Keep a conflict copy: clear its conflictOf. Neither version changes. */
export function keep(db: DatabaseSync, id: Id, now: ISO): Box {
  get(db, id);
  updateRow(db, TABLE, id, { conflictOf: null, updatedAt: now });
  return get(db, id);
}

/** Delete a box with its references and search row. */
export function remove(db: DatabaseSync, id: Id): void {
  tx(db, () => {
    get(db, id);
    db.prepare('DELETE FROM box WHERE id = ?').run(id);
    unindexBox(db, id);
  });
}
