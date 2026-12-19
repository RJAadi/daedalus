import { describe, test, expect, beforeEach } from 'vitest';
import { ulid } from 'ulid';
import { createTestDb, at, textDoc, findLive, findAny } from './helpers.ts';
import type { DatabaseSync } from '../src/db/db.ts';
import * as notebooks from '../src/repo/notebooks.ts';
import * as sections from '../src/repo/sections.ts';
import * as pages from '../src/repo/pages.ts';
import * as boxes from '../src/repo/boxes.ts';
import * as trash from '../src/repo/trash.ts';
import { NotFoundError } from '../src/repo/rows.ts';

let db: DatabaseSync;
beforeEach(() => {
  db = createTestDb();
});

/** Work › Infra › [Alpha › Alpha 1, Beta], each page with one box. */
function fixture() {
  const nb = notebooks.create(db, { name: 'Work', color: 'blue' }, at(0));
  const s = sections.create(db, { notebookId: nb.id, name: 'Infra', color: 'teal' }, at(0));
  const alpha = pages.create(db, { sectionId: s.id, title: 'Alpha' }, at(0));
  const alpha1 = pages.create(db, { sectionId: s.id, title: 'Alpha 1', parentPageId: alpha.id }, at(0));
  const beta = pages.create(db, { sectionId: s.id, title: 'Beta' }, at(0));
  for (const [page, text] of [
    [alpha, 'kubectl rollout'],
    [alpha1, 'helm upgrade'],
    [beta, 'terraform plan'],
  ] as const) {
    boxes.create(db, { id: ulid(), pageId: page.id, x: 0, y: 0, width: null, z: 0, doc: textDoc(text) }, at(0));
  }
  return { nb, s, alpha, alpha1, beta };
}

const flags = (table: 'notebook' | 'section' | 'page', ids: string[]) =>
  Object.fromEntries(
    ids.map((id) => [
      id,
      db.prepare(`SELECT deleted_at AS deletedAt, deleted_root AS root FROM ${table} WHERE id = ?`).get(id),
    ])
  );

describe('trash', () => {
  test('deleting a section trashes its pages with one deletedAt and deleted_root only on the section', () => {
    const { nb, s, alpha, alpha1, beta } = fixture();
    const changed = trash.softDelete(db, 'section', s.id, at(5));

    expect(changed.sections.map((x) => x.id)).toEqual([s.id]);
    expect(changed.pages.map((p) => p.id).sort()).toEqual([alpha.id, alpha1.id, beta.id].sort());
    expect(changed.pages.every((p) => p.deletedAt === at(5))).toBe(true);
    expect(flags('section', [s.id])).toEqual({ [s.id]: { deletedAt: at(5), root: 1 } });
    expect(flags('page', [alpha.id, alpha1.id, beta.id])).toEqual({
      [alpha.id]: { deletedAt: at(5), root: 0 },
      [alpha1.id]: { deletedAt: at(5), root: 0 },
      [beta.id]: { deletedAt: at(5), root: 0 },
    });
    expect(notebooks.get(db, nb.id).deletedAt).toBeNull();
    expect(sections.list(db)).toEqual([]);
    expect(pages.list(db)).toEqual([]);
    // Trashed pages still open (their content stays readable) but leave search
    expect(pages.get(db, alpha.id).deletedAt).toBe(at(5));
    expect(findLive(db, 'kubectl')).toEqual([]);
    expect(findAny(db, 'kubectl')).toHaveLength(1);
  });

  test('list shows roots only', () => {
    const { nb, s, alpha, alpha1 } = fixture();
    trash.softDelete(db, 'page', alpha1.id, at(1));
    trash.softDelete(db, 'section', s.id, at(2));
    const other = notebooks.create(db, { name: 'Old', color: 'red' }, at(3));
    trash.softDelete(db, 'notebook', other.id, at(4));

    // With what Trash shows beside each: a notebook's or section's colour, and how much went with it (the
    // section took Alpha and Beta; Alpha 1 was in Trash on its own already)
    expect(trash.list(db)).toEqual([
      { kind: 'notebook', id: other.id, name: 'Old', path: [], deletedAt: at(4), color: 'red', counts: { sections: 0, pages: 0 } },
      { kind: 'section', id: s.id, name: 'Infra', path: ['Work'], deletedAt: at(2), color: 'teal', counts: { pages: 2 } },
      { kind: 'page', id: alpha1.id, name: 'Alpha 1', path: ['Work', 'Infra', 'Alpha'], deletedAt: at(1) },
    ]);
    expect(trash.list(db).some((e) => e.id === alpha.id || e.id === nb.id)).toBe(false);
  });

  test('a notebook in Trash counts the sections and pages that went with it', () => {
    const { nb } = fixture();
    trash.softDelete(db, 'notebook', nb.id, at(1));
    expect(trash.list(db)).toEqual([
      { kind: 'notebook', id: nb.id, name: 'Work', path: [], deletedAt: at(1), color: 'blue', counts: { sections: 1, pages: 3 } },
    ]);
  });

  test('restore brings back exactly that batch', () => {
    const { s, alpha, alpha1, beta } = fixture();
    // Gamma goes to Trash at the same instant as its section, but as its own batch
    const extra = pages.create(db, { sectionId: s.id, title: 'Gamma' }, at(0));
    trash.softDelete(db, 'page', beta.id, at(1));
    trash.softDelete(db, 'page', extra.id, at(2));
    trash.softDelete(db, 'section', s.id, at(2));

    const restored = trash.restore(db, 'section', s.id, at(3));
    expect(restored.sections.map((x) => x.id)).toEqual([s.id]);
    expect(restored.pages.map((p) => p.id).sort()).toEqual([alpha.id, alpha1.id].sort());

    expect(sections.get(db, s.id)).toMatchObject({ deletedAt: null, notebookId: s.notebookId, position: s.position });
    expect(pages.get(db, alpha.id)).toMatchObject({ deletedAt: null, sectionId: s.id, position: alpha.position });
    expect(pages.get(db, alpha1.id)).toMatchObject({ deletedAt: null, parentPageId: alpha.id });
    expect(pages.get(db, beta.id).deletedAt).toBe(at(1));
    expect(pages.get(db, extra.id).deletedAt).toBe(at(2));
    expect(trash.list(db).map((e) => e.id).sort()).toEqual([beta.id, extra.id].sort());
    expect(flags('page', [alpha.id])).toEqual({ [alpha.id]: { deletedAt: null, root: 0 } });
    expect(findLive(db, 'kubectl')).toHaveLength(1);
    expect(findLive(db, 'terraform')).toEqual([]);

    // Restoring Beta now puts it back in its section
    trash.restore(db, 'page', beta.id, at(4));
    expect(pages.get(db, beta.id)).toMatchObject({ deletedAt: null, sectionId: s.id, parentPageId: null });
    expect(() => trash.restore(db, 'page', alpha.id, at(5))).toThrow(NotFoundError);
  });

  test('restore of a page whose section was purged lands in section "Restored" of the first notebook (created if missing)', () => {
    const { nb, s, alpha, alpha1, beta } = fixture();
    // "First" is by position: Archive is moved before Work
    const archive = notebooks.create(db, { name: 'Archive', color: 'silver' }, at(0));
    notebooks.patch(db, archive.id, { position: 'Zz' }, archive.version, at(0));
    expect(notebooks.list(db).map((n) => n.name)).toEqual(['Archive', 'Work']);

    trash.softDelete(db, 'page', alpha.id, at(1));
    trash.softDelete(db, 'page', beta.id, at(2));
    trash.softDelete(db, 'section', s.id, at(3));
    const purged = trash.purge(db, 'section', s.id);
    expect(purged).toEqual({ notebooks: [], sections: [s.id], pages: [], boxes: [] });

    const restored = trash.restore(db, 'page', alpha.id, at(4));
    const target = sections.list(db).find((x) => x.name === 'Restored')!;
    expect(target.notebookId).toBe(archive.id);
    expect(restored.sections).toEqual([target]);
    expect(restored.pages.map((p) => p.id).sort()).toEqual([alpha.id, alpha1.id].sort());
    expect(pages.get(db, alpha.id)).toMatchObject({ sectionId: target.id, parentPageId: null, deletedAt: null });
    expect(pages.get(db, alpha1.id)).toMatchObject({ sectionId: target.id, parentPageId: alpha.id, deletedAt: null });
    expect(findLive(db, 'helm')).toHaveLength(1);

    // A second restore reuses the section
    const again = trash.restore(db, 'page', beta.id, at(5));
    expect(again.sections).toEqual([]);
    expect(sections.list(db).filter((x) => x.name === 'Restored')).toHaveLength(1);
    expect(pages.list(db).filter((p) => p.sectionId === target.id && !p.parentPageId).map((p) => p.title)).toEqual([
      'Alpha',
      'Beta',
    ]);
    expect(notebooks.get(db, nb.id).deletedAt).toBeNull();
  });

  test('restore of a section whose notebook was purged lands in notebook "Restored"', () => {
    const { nb, s, alpha } = fixture();
    const keep = sections.create(db, { notebookId: nb.id, name: 'Kept', color: 'red' }, at(0));
    trash.softDelete(db, 'section', s.id, at(1));
    trash.softDelete(db, 'notebook', nb.id, at(2));
    const purged = trash.purge(db, 'notebook', nb.id);
    expect(purged).toEqual({ notebooks: [nb.id], sections: [keep.id], pages: [], boxes: [] });
    expect(trash.list(db).map((e) => e.id)).toEqual([s.id]);
    expect(trash.list(db)[0].path).toEqual([]);

    const restored = trash.restore(db, 'section', s.id, at(3));
    const target = notebooks.list(db).find((n) => n.name === 'Restored')!;
    expect(target).toBeDefined();
    expect(restored.notebooks).toEqual([target]);
    expect(sections.get(db, s.id)).toMatchObject({ notebookId: target.id, deletedAt: null });
    expect(pages.get(db, alpha.id).deletedAt).toBeNull();
    expect(trash.list(db)).toEqual([]);
  });

  test('purge removes the batch with its boxes, refs and index rows', () => {
    const { s, alpha, alpha1, beta } = fixture();
    const box = boxes.listByPage(db, alpha.id)[0];
    boxes.setDoc(db, box.id, { type: 'doc', content: [{ type: 'image', attrs: { assetId: ulid() } }] }, 1, at(1));
    const boxIds = [alpha, alpha1, beta].flatMap((p) => boxes.listByPage(db, p.id).map((b) => b.id));

    trash.softDelete(db, 'section', s.id, at(2));
    const purged = trash.purge(db, 'section', s.id);
    expect(purged.sections).toEqual([s.id]);
    expect(purged.pages.sort()).toEqual([alpha.id, alpha1.id, beta.id].sort());
    expect(purged.boxes.sort()).toEqual(boxIds.sort());

    expect(() => sections.get(db, s.id)).toThrow(NotFoundError);
    expect(db.prepare('SELECT COUNT(*) AS n FROM box').get()).toEqual({ n: 0 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM box_ref').get()).toEqual({ n: 0 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM search').get()).toEqual({ n: 0 });
    expect(() => trash.purge(db, 'section', s.id)).toThrow(NotFoundError);
  });

  test('purgeOlderThan purges roots deleted before the cutoff', () => {
    const { s, alpha, alpha1, beta } = fixture();
    trash.softDelete(db, 'page', alpha.id, at(1));
    trash.softDelete(db, 'page', beta.id, at(10));
    const purged = trash.purgeOlderThan(db, at(5));
    // Alpha 1 went to Trash with Alpha, so it goes with it
    expect(purged.pages.sort()).toEqual([alpha.id, alpha1.id].sort());
    expect(purged.boxes).toHaveLength(2);
    expect(trash.list(db).map((e) => e.id)).toEqual([beta.id]);
    expect(sections.get(db, s.id).deletedAt).toBeNull();
  });

  test('purgeAll purges every root whenever it was deleted, even past 9999-12-31', () => {
    const { nb, s, alpha, beta } = fixture();
    trash.softDelete(db, 'page', alpha.id, at(1));
    trash.softDelete(db, 'page', beta.id, '9999-12-31T23:59:59.999Z'); // a clock far off

    // A fixed cutoff (what Empty Trash used before) misses the far-off one
    expect(trash.purgeOlderThan(db, new Date('9999-12-31').toISOString()).pages).toHaveLength(2);
    expect(trash.list(db).map((e) => e.id)).toEqual([beta.id]);

    const purged = trash.purgeAll(db);
    expect(purged.pages).toEqual([beta.id]);
    expect(trash.list(db)).toEqual([]);
    expect(notebooks.get(db, nb.id).deletedAt).toBeNull();
    expect(sections.get(db, s.id).deletedAt).toBeNull();
  });
});
