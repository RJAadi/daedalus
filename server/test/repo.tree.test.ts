import { describe, test, expect, beforeEach } from 'vitest';
import { generateKeyBetween } from 'fractional-indexing';
import { createTestDb, at, findLive } from './helpers.ts';
import type { DatabaseSync } from '../src/db/db.ts';
import * as notebooks from '../src/repo/notebooks.ts';
import * as sections from '../src/repo/sections.ts';
import * as pages from '../src/repo/pages.ts';
import * as trash from '../src/repo/trash.ts';
import { DepthError, NotASiblingError, NotFoundError, VersionConflictError } from '../src/repo/rows.ts';
import type { Page } from '@daedalus/shared';

let db: DatabaseSync;
beforeEach(() => {
  db = createTestDb();
});

function tree() {
  const nb = notebooks.create(db, { name: 'Work', color: 'blue' }, at(0));
  const s = sections.create(db, { notebookId: nb.id, name: 'Infra', color: 'teal' }, at(0));
  return { nb, s };
}

const titles = (list: Page[]) => list.map((p) => p.title);

describe('notebooks, sections and pages', () => {
  test('positions from fractional-indexing order lists', () => {
    const a = notebooks.create(db, { name: 'A', color: 'blue' }, at(0));
    const b = notebooks.create(db, { name: 'B', color: 'red' }, at(1));
    const c = notebooks.create(db, { name: 'C', color: 'teal' }, at(2));
    expect(notebooks.list(db).map((n) => n.name)).toEqual(['A', 'B', 'C']);
    expect(a.position < b.position && b.position < c.position).toBe(true);

    // The client reorders by sending a key between two neighbours
    notebooks.patch(db, c.id, { position: generateKeyBetween(a.position, b.position) }, c.version, at(3));
    expect(notebooks.list(db).map((n) => n.name)).toEqual(['A', 'C', 'B']);

    const s1 = sections.create(db, { notebookId: a.id, name: 'One', color: 'blue' }, at(4));
    const s2 = sections.create(db, { notebookId: a.id, name: 'Two', color: 'blue' }, at(5));
    sections.patch(db, s2.id, { position: generateKeyBetween(null, s1.position) }, s2.version, at(6));
    expect(sections.list(db).map((s) => s.name)).toEqual(['Two', 'One']);

    const p1 = pages.create(db, { sectionId: s1.id, title: 'First' }, at(7));
    const p2 = pages.create(db, { sectionId: s1.id, title: 'Second' }, at(8));
    const p3 = pages.create(db, { sectionId: s1.id, title: 'Third' }, at(9));
    expect(titles(pages.list(db))).toEqual(['First', 'Second', 'Third']);

    // move places a page after a sibling (null = first)
    pages.move(db, p3.id, { sectionId: s1.id, parentPageId: null, after: p1.id }, at(10));
    expect(titles(pages.list(db))).toEqual(['First', 'Third', 'Second']);
    pages.move(db, p2.id, { sectionId: s1.id, parentPageId: null, after: null }, at(11));
    expect(titles(pages.list(db))).toEqual(['Second', 'First', 'Third']);
    expect(pages.get(db, p2.id).version).toBe(p2.version + 1);
  });

  test('subpage depth 3 throws DepthError', () => {
    const { s } = tree();
    const top = pages.create(db, { sectionId: s.id, title: 'Top' }, at(0));
    const sub = pages.create(db, { sectionId: s.id, title: 'Sub', parentPageId: top.id }, at(1));
    const subsub = pages.create(db, { sectionId: s.id, title: 'Subsub', parentPageId: sub.id }, at(2));
    expect(subsub.parentPageId).toBe(sub.id);

    expect(() => pages.create(db, { sectionId: s.id, title: 'Too deep', parentPageId: subsub.id }, at(3))).toThrow(
      DepthError
    );

    // Moving a page that has a subpage under a subpage would put the child at depth 3
    const other = pages.create(db, { sectionId: s.id, title: 'Other' }, at(4));
    pages.create(db, { sectionId: s.id, title: 'Other child', parentPageId: other.id }, at(5));
    expect(() => pages.move(db, other.id, { sectionId: s.id, parentPageId: sub.id, after: null }, at(6))).toThrow(
      DepthError
    );
    // A page can't go under itself or its own subpages
    expect(() => pages.move(db, top.id, { sectionId: s.id, parentPageId: top.id, after: null }, at(7))).toThrow(
      DepthError
    );
    expect(() => pages.move(db, top.id, { sectionId: s.id, parentPageId: sub.id, after: null }, at(7))).toThrow(
      DepthError
    );
    expect(pages.get(db, other.id).parentPageId).toBeNull();
    expect(pages.get(db, top.id).parentPageId).toBeNull();
  });

  test('move carries subpages to the new section', () => {
    const { s } = tree();
    const nb2 = notebooks.create(db, { name: 'Home', color: 'green' }, at(0));
    const s2 = sections.create(db, { notebookId: nb2.id, name: 'Garden', color: 'green' }, at(0));
    const existing = pages.create(db, { sectionId: s2.id, title: 'Existing' }, at(1));

    const top = pages.create(db, { sectionId: s.id, title: 'Runbook' }, at(2));
    const sub = pages.create(db, { sectionId: s.id, title: 'Step 1', parentPageId: top.id }, at(3));
    const subsub = pages.create(db, { sectionId: s.id, title: 'Detail', parentPageId: sub.id }, at(4));

    const moved = pages.move(db, top.id, { sectionId: s2.id, parentPageId: null, after: existing.id }, at(5));
    expect(moved.map((p) => p.id).sort()).toEqual([top.id, sub.id, subsub.id].sort());

    expect(pages.get(db, top.id)).toMatchObject({ sectionId: s2.id, parentPageId: null, updatedAt: at(5) });
    expect(pages.get(db, sub.id)).toMatchObject({ sectionId: s2.id, parentPageId: top.id });
    expect(pages.get(db, subsub.id)).toMatchObject({ sectionId: s2.id, parentPageId: sub.id });
    const inS2 = pages.list(db).filter((p) => p.sectionId === s2.id && p.parentPageId === null);
    expect(titles(inS2)).toEqual(['Existing', 'Runbook']);

    // A subpage can also become a top-level page of another section
    pages.move(db, sub.id, { sectionId: s.id, parentPageId: null, after: null }, at(6));
    expect(pages.get(db, sub.id)).toMatchObject({ sectionId: s.id, parentPageId: null });
    expect(pages.get(db, subsub.id)).toMatchObject({ sectionId: s.id, parentPageId: sub.id });

    expect(() => pages.move(db, top.id, { sectionId: 'missing', parentPageId: null, after: null }, at(7))).toThrow(
      NotFoundError
    );
  });

  test('stale page patch throws VersionConflictError with current', () => {
    const { s } = tree();
    const page = pages.create(db, { sectionId: s.id, title: 'Draft' }, at(0));
    expect(page.version).toBe(0);
    expect(page.pageDate).toBe(at(0));

    const renamed = pages.patch(db, page.id, { title: 'Final' }, page.version, at(1));
    expect(renamed).toMatchObject({ title: 'Final', version: 1, updatedAt: at(1) });

    let error: unknown;
    try {
      pages.patch(db, page.id, { title: 'Stale' }, page.version, at(2));
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(VersionConflictError);
    expect((error as VersionConflictError<Page>).current).toEqual(renamed);
    expect(pages.get(db, page.id)).toEqual(renamed);

    // Notebook and section patches check versions the same way
    const nb = notebooks.list(db)[0];
    notebooks.patch(db, nb.id, { name: 'Renamed' }, nb.version, at(3));
    expect(() => notebooks.patch(db, nb.id, { name: 'Stale' }, nb.version, at(4))).toThrow(VersionConflictError);
    expect(() => sections.patch(db, s.id, { name: 'Stale' }, s.version + 1, at(4))).toThrow(VersionConflictError);
    expect(sections.get(db, s.id).name).toBe('Infra');
  });

  test('notebooks and sections reorder among their siblings, right after one (null = first)', () => {
    const a = notebooks.create(db, { name: 'A', color: 'blue' }, at(0));
    const b = notebooks.create(db, { name: 'B', color: 'red' }, at(1));
    const c = notebooks.create(db, { name: 'C', color: 'teal' }, at(2));
    const names = () => notebooks.list(db).map((n) => n.name);

    const moved = notebooks.move(db, c.id, null, at(3));
    expect(names()).toEqual(['C', 'A', 'B']);
    expect(moved).toMatchObject({ id: c.id, version: c.version + 1, updatedAt: at(3) });
    notebooks.move(db, c.id, a.id, at(4));
    expect(names()).toEqual(['A', 'C', 'B']);
    notebooks.move(db, a.id, b.id, at(5));
    expect(names()).toEqual(['C', 'B', 'A']);

    const s1 = sections.create(db, { notebookId: a.id, name: 'S1', color: 'teal' }, at(6));
    const s2 = sections.create(db, { notebookId: a.id, name: 'S2', color: 'teal' }, at(6));
    const s3 = sections.create(db, { notebookId: a.id, name: 'S3', color: 'teal' }, at(6));
    sections.create(db, { notebookId: b.id, name: 'Elsewhere', color: 'teal' }, at(6));
    const inA = () => sections.list(db).filter((s) => s.notebookId === a.id).map((s) => s.name);

    expect(sections.move(db, s3.id, null, at(7))).toMatchObject({ id: s3.id, notebookId: a.id, version: s3.version + 1 });
    expect(inA()).toEqual(['S3', 'S1', 'S2']);
    sections.move(db, s3.id, s1.id, at(8));
    expect(inA()).toEqual(['S1', 'S3', 'S2']);
    sections.move(db, s1.id, s2.id, at(9));
    expect(inA()).toEqual(['S3', 'S2', 'S1']);
  });

  test('a reorder goes after a live sibling only, and moves only a live item', () => {
    const a = notebooks.create(db, { name: 'A', color: 'blue' }, at(0));
    const b = notebooks.create(db, { name: 'B', color: 'red' }, at(1));
    const gone = notebooks.create(db, { name: 'Gone', color: 'teal' }, at(2));
    trash.softDelete(db, 'notebook', gone.id, at(3));

    expect(() => notebooks.move(db, a.id, a.id, at(4))).toThrow(NotASiblingError);
    expect(() => notebooks.move(db, a.id, gone.id, at(4))).toThrow(NotASiblingError);
    expect(() => notebooks.move(db, a.id, '01ARZ3NDEKTSV4RRFFQ69G5FAV', at(4))).toThrow(NotASiblingError);
    expect(() => notebooks.move(db, gone.id, null, at(4))).toThrow(NotFoundError);
    expect(() => notebooks.move(db, 'missing', null, at(4))).toThrow(NotFoundError);

    const s1 = sections.create(db, { notebookId: a.id, name: 'S1', color: 'teal' }, at(5));
    const s2 = sections.create(db, { notebookId: a.id, name: 'S2', color: 'teal' }, at(5));
    const other = sections.create(db, { notebookId: b.id, name: 'Other', color: 'teal' }, at(5));
    trash.softDelete(db, 'section', s2.id, at(6));

    // A section stays in its notebook
    expect(() => sections.move(db, s1.id, other.id, at(7))).toThrow(NotASiblingError);
    expect(() => sections.move(db, s1.id, s2.id, at(7))).toThrow(NotASiblingError);
    expect(() => sections.move(db, s2.id, null, at(7))).toThrow(NotFoundError);
    expect(() => sections.move(db, 'missing', null, at(7))).toThrow(NotFoundError);
    expect(sections.get(db, s1.id)).toMatchObject({ notebookId: a.id, version: s1.version, position: s1.position });
    expect(notebooks.get(db, a.id)).toMatchObject({ version: a.version, position: a.position });
  });

  test('page titles are indexed on create and rename', () => {
    const { s } = tree();
    const page = pages.create(db, { sectionId: s.id, title: 'Kubernetes upgrade' }, at(0));
    expect(findLive(db, 'kubernetes')).toEqual([{ pageId: page.id, boxId: null }]);
    pages.patch(db, page.id, { title: 'Cluster upgrade' }, page.version, at(1));
    expect(findLive(db, 'kubernetes')).toEqual([]);
    expect(findLive(db, 'cluster')).toEqual([{ pageId: page.id, boxId: null }]);
  });

  test('every user item is owned by local', () => {
    const { nb, s } = tree();
    const page = pages.create(db, { sectionId: s.id, title: 'Owned' }, at(0));
    expect([nb.owner, s.owner, page.owner]).toEqual(['local', 'local', 'local']);
    expect(nb).not.toHaveProperty('deletedRoot');
  });
});
