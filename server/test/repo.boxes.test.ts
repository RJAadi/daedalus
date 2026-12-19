import { describe, test, expect, beforeEach } from 'vitest';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ulid } from 'ulid';
import { createTestDb, at, textDoc, codeDoc, findLive } from './helpers.ts';
import type { DatabaseSync } from '../src/db/db.ts';
import * as notebooks from '../src/repo/notebooks.ts';
import * as sections from '../src/repo/sections.ts';
import * as pages from '../src/repo/pages.ts';
import * as boxes from '../src/repo/boxes.ts';
import * as diagrams from '../src/repo/diagrams.ts';
import * as assets from '../src/repo/assets.ts';
import * as search from '../src/repo/search.ts';
import { IdInUseError, VersionConflictError } from '../src/repo/rows.ts';
import { DocError, type Box, type DocJSON } from '@daedalus/shared';

const PLAIN_DRAWIO = readFileSync(new URL('./fixtures/plain.drawio', import.meta.url), 'utf8');
const SVG = '<svg xmlns="http://www.w3.org/2000/svg"/>';

let db: DatabaseSync;
let pageId: string;
beforeEach(() => {
  db = createTestDb();
  const nb = notebooks.create(db, { name: 'Work', color: 'blue' }, at(0));
  const s = sections.create(db, { notebookId: nb.id, name: 'Infra', color: 'teal' }, at(0));
  pageId = pages.create(db, { sectionId: s.id, title: 'Runbook' }, at(0)).id;
});

function newBox(doc: DocJSON = textDoc('hello'), extra: Partial<Parameters<typeof boxes.create>[1]> = {}): Box {
  return boxes.create(db, { id: ulid(), pageId, x: 16, y: 24, width: null, z: 0, doc, ...extra }, at(1));
}

const refs = (boxId: string) =>
  db.prepare('SELECT kind, ref_id AS refId FROM box_ref WHERE box_id = ? ORDER BY kind, ref_id').all(boxId);

describe('boxes', () => {
  test('create is idempotent on id', () => {
    const id = ulid();
    const first = boxes.create(db, { id, pageId, x: 8, y: 8, width: null, z: 1, doc: textDoc('first') }, at(1));
    expect(first).toMatchObject({ id, pageId, x: 8, y: 8, width: null, z: 1, geomVersion: 1, docVersion: 1 });
    expect(first.doc).toEqual(textDoc('first'));
    expect(first.conflictOf).toBeNull();

    const again = boxes.create(db, { id, pageId, x: 99, y: 99, width: 300, z: 5, doc: textDoc('second') }, at(2));
    expect(again).toEqual(first);
    expect(boxes.listByPage(db, pageId)).toEqual([first]);
    expect(findLive(db, 'first')).toEqual([{ pageId, boxId: id }]);
  });

  test('create with an id already used on another page throws IdInUseError and writes nothing', () => {
    const box = newBox(textDoc('original'));
    const otherPage = pages.create(db, { sectionId: pages.get(db, pageId).sectionId, title: 'Other' }, at(1)).id;
    expect(() =>
      boxes.create(db, { id: box.id, pageId: otherPage, x: 0, y: 0, width: null, z: 0, doc: textDoc('moved') }, at(2))
    ).toThrow(IdInUseError);
    expect(boxes.get(db, box.id)).toEqual(box);
    expect(boxes.listByPage(db, otherPage)).toEqual([]);
  });

  test('setGeometry and setDoc version independently (a geometry write never makes a doc write stale)', () => {
    const box = newBox();

    const moved = boxes.setGeometry(db, box.id, { x: 200, y: 40, width: 320, z: 2 }, box.geomVersion, at(2));
    expect(moved).toMatchObject({ x: 200, y: 40, width: 320, z: 2, geomVersion: 2, docVersion: 1 });

    // The doc write still carries docVersion 1 and succeeds after the move
    const edited = boxes.setDoc(db, box.id, textDoc('edited'), box.docVersion, at(3));
    expect(edited).toMatchObject({ geomVersion: 2, docVersion: 2, x: 200 });
    expect(edited.doc).toEqual(textDoc('edited'));

    // And a geometry write with geomVersion 2 is not stale after the doc write
    boxes.setGeometry(db, box.id, { x: 208, y: 40, width: 320, z: 2 }, 2, at(4));

    // Stale writes of either kind throw with the current box and write nothing
    let error: unknown;
    try {
      boxes.setDoc(db, box.id, textDoc('stale'), 1, at(5));
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(VersionConflictError);
    const current = boxes.get(db, box.id);
    expect((error as VersionConflictError<Box>).current).toEqual(current);
    expect(current).toMatchObject({ x: 208, geomVersion: 3, docVersion: 2 });
    expect(() => boxes.setGeometry(db, box.id, { x: 0, y: 0, width: null, z: 0 }, 2, at(5))).toThrow(
      VersionConflictError
    );
    expect(boxes.get(db, box.id)).toEqual(current);
  });

  test('setDoc indexes code text so search finds "aiplatform"', () => {
    const box = newBox(textDoc('Prediction endpoint'));
    expect(findLive(db, 'aiplatform')).toEqual([]);

    const code =
      'curl -X POST \\\n  -H "Authorization: Bearer $(gcloud auth print-access-token)" \\\n' +
      '  https://europe-west4-aiplatform.googleapis.com/v1/projects/demo/locations/europe-west4/endpoints';
    const doc: DocJSON = { type: 'doc', content: [...textDoc('Prediction endpoint').content!, ...codeDoc(code).content!] };
    boxes.setDoc(db, box.id, doc, 1, at(2));

    expect(findLive(db, 'aiplatform')).toEqual([{ pageId, boxId: box.id }]);
    expect(findLive(db, '"print-access-token"')).toEqual([{ pageId, boxId: box.id }]);
    // The text and the code are kept apart, so a hit can say which matched
    expect(db.prepare('SELECT text, code FROM box WHERE id = ?').get(box.id)).toEqual({
      text: 'Prediction endpoint',
      code,
    });

    // One row per box: the old text is gone from the index
    boxes.setDoc(db, box.id, codeDoc('kubectl get pods'), 2, at(3));
    expect(findLive(db, 'aiplatform')).toEqual([]);
    expect(findLive(db, 'kubectl')).toEqual([{ pageId, boxId: box.id }]);
  });

  test('setDoc rewrites box_ref', () => {
    const d1 = ulid();
    const d2 = ulid();
    const a1 = ulid();
    const doc = (...nodes: unknown[]): DocJSON => ({ type: 'doc', content: nodes });
    const diagram = (diagramId: string) => ({ type: 'diagram', attrs: { diagramId } });
    const image = (assetId: string) => ({ type: 'image', attrs: { assetId } });

    const box = newBox(doc(diagram(d1), image(a1), diagram(d1)));
    expect(refs(box.id)).toEqual([
      { kind: 'asset', refId: a1 },
      { kind: 'diagram', refId: d1 },
    ]);

    boxes.setDoc(db, box.id, doc(diagram(d2)), 1, at(2));
    expect(refs(box.id)).toEqual([{ kind: 'diagram', refId: d2 }]);

    boxes.setDoc(db, box.id, textDoc('no refs'), 2, at(3));
    expect(refs(box.id)).toEqual([]);
  });

  test('an invalid document is refused and nothing is written', () => {
    const box = newBox();
    const bad = { type: 'doc', content: [{ type: 'script', text: 'x' }] } as unknown as DocJSON;
    expect(() => boxes.setDoc(db, box.id, bad, 1, at(2))).toThrow(DocError);
    expect(() => newBox(bad)).toThrow(DocError);
    expect(boxes.get(db, box.id)).toEqual(box);
    expect(boxes.listByPage(db, pageId)).toHaveLength(1);
  });

  test('keep clears conflictOf; remove drops the box, its refs and its index row', () => {
    const original = newBox(textDoc('server text'));
    const copy = newBox(
      { type: 'doc', content: [{ type: 'diagram', attrs: { diagramId: ulid() } }, ...textDoc('local text').content!] },
      { conflictOf: original.id, x: 40 }
    );
    expect(copy.conflictOf).toBe(original.id);

    const kept = boxes.keep(db, copy.id, at(3));
    expect(kept).toMatchObject({ conflictOf: null, docVersion: 1, geomVersion: 1, updatedAt: at(3) });

    boxes.remove(db, copy.id);
    expect(boxes.listByPage(db, pageId).map((b) => b.id)).toEqual([original.id]);
    expect(refs(copy.id)).toEqual([]);
    expect(findLive(db, 'local')).toEqual([]);
  });
});

describe('diagrams', () => {
  test('a box is findable by the labels of the diagrams it references, and a diagram save reindexes it', () => {
    const id = ulid();
    // The box can be saved before the diagram it references exists
    const box = newBox({ type: 'doc', content: [{ type: 'diagram', attrs: { diagramId: id } }] });
    expect(findLive(db, 'balancer')).toEqual([]);

    const meta = diagrams.create(db, { id, xml: PLAIN_DRAWIO, svg: SVG }, at(2));
    expect(meta).toEqual({ id, version: 1, hasDraft: false, createdAt: at(2), updatedAt: at(2) });
    expect(findLive(db, 'balancer')).toEqual([{ pageId, boxId: box.id }]);
    expect(findLive(db, 'aiplatform')).toEqual([{ pageId, boxId: box.id }]);

    const relabelled = PLAIN_DRAWIO.replace('Load balancer', 'Ingress gateway');
    diagrams.save(db, id, relabelled, SVG, 1, at(3));
    expect(findLive(db, 'balancer')).toEqual([]);
    expect(findLive(db, 'ingress')).toEqual([{ pageId, boxId: box.id }]);
  });

  test('rebuild recreates the index from the tables', () => {
    const id = ulid();
    diagrams.create(db, { id, xml: PLAIN_DRAWIO, svg: SVG }, at(1));
    const box = newBox({ type: 'doc', content: [...codeDoc('terraform apply').content!, { type: 'diagram', attrs: { diagramId: id } }] });
    const rows = () => db.prepare('SELECT title, text, code, labels, page_id, box_id FROM search ORDER BY box_id NULLS FIRST').all();
    const before = rows();
    expect(before).toHaveLength(2);

    db.exec('DELETE FROM search');
    search.rebuild(db);
    expect(rows()).toEqual(before);
    expect(findLive(db, 'terraform AND balancer')).toEqual([{ pageId, boxId: box.id }]);
    expect(findLive(db, 'runbook')).toEqual([{ pageId, boxId: null }]);
  });

  test('save checks the version and clears the draft; drafts leave the version alone', () => {
    const id = ulid();
    diagrams.create(db, { id, xml: '<mxfile/>', svg: SVG }, at(1));
    // create is idempotent on id
    expect(diagrams.create(db, { id, xml: '<other/>', svg: SVG }, at(2)).version).toBe(1);

    expect(diagrams.setDraft(db, id, '<mxfile draft="1"/>', 1)).toMatchObject({ hasDraft: true, version: 1 });
    expect(diagrams.get(db, id)).toMatchObject({
      xml: '<mxfile/>',
      draftXml: '<mxfile draft="1"/>',
      draftBaseVersion: 1,
      hasDraft: true,
    });
    expect(diagrams.clearDraft(db, id)).toMatchObject({ hasDraft: false });
    expect(diagrams.get(db, id)).toMatchObject({ draftXml: null, draftBaseVersion: null });
    diagrams.setDraft(db, id, '<mxfile draft="2"/>', 1);

    const saved = diagrams.save(db, id, '<mxfile v="2"/>', '<svg v="2"/>', 1, at(3));
    expect(saved).toEqual({ id, version: 2, hasDraft: false, createdAt: at(1), updatedAt: at(3) });
    expect(diagrams.get(db, id)).toMatchObject({ draftXml: null, draftBaseVersion: null });
    expect(diagrams.preview(db, id)).toEqual({ svg: '<svg v="2"/>', version: 2, updatedAt: at(3) });

    let error: unknown;
    try {
      diagrams.save(db, id, '<stale/>', SVG, 1, at(4));
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(VersionConflictError);
    expect((error as VersionConflictError<unknown>).current).toEqual(saved);
    expect(diagrams.get(db, id).xml).toBe('<mxfile v="2"/>');
  });

  test('listByPage gives the metadata of diagrams the page references', () => {
    const id = ulid();
    diagrams.create(db, { id, xml: '<mxfile/>', svg: SVG }, at(1));
    diagrams.create(db, { id: ulid(), xml: '<mxfile/>', svg: SVG }, at(1));
    newBox({ type: 'doc', content: [{ type: 'diagram', attrs: { diagramId: id } }] });
    newBox({ type: 'doc', content: [{ type: 'diagram', attrs: { diagramId: id } }, { type: 'diagram', attrs: { diagramId: ulid() } }] });
    // Referenced twice, listed once; a reference to a missing diagram lists nothing
    expect(diagrams.listByPage(db, pageId)).toEqual([
      { id, version: 1, hasDraft: false, createdAt: at(1), updatedAt: at(1) },
    ]);
  });
});

describe('assets', () => {
  test('put stores bytes once by sha256', () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'daedalus-assets-'));
    try {
      const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
      const first = assets.put(db, dataDir, bytes, 'image/png', 'shot.png', at(1));
      expect(first).toMatchObject({ mime: 'image/png', size: 7, filename: 'shot.png', createdAt: at(1) });
      expect(first.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(first).not.toHaveProperty('owner');

      const again = assets.put(db, dataDir, bytes, 'image/png', 'copy.png', at(2));
      expect(again).toEqual(first);
      expect(assets.get(db, first.id)).toEqual(first);

      const file = assets.path(dataDir, first.sha256);
      expect(file).toBe(join(dataDir, 'assets', first.sha256));
      expect(new Uint8Array(readFileSync(file))).toEqual(bytes);
      expect(readdirSync(join(dataDir, 'assets'))).toEqual([first.sha256]);
    } finally {
      rmSync(dataDir, { recursive: true, force: true });
    }
  });
});
