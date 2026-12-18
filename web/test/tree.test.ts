import { describe, expect, it } from 'vitest';
import type { Page } from '@daedalus/shared';
import { buildTree, canNest, flatten, heightBelow, isSameSpot, nestTarget, outdentTarget, placeDrop, siblingMove, stepAfter, subtreeIds } from '../src/nav/tree.ts';
import { page } from './fixtures/tree.ts';

/**
 * A section's pages:
 *
 *   A
 *     B
 *       C
 *     D
 *   E
 *   F
 */
function section(): Page[] {
  return [
    page('A', 's', { position: 'a0' }),
    page('B', 's', { parentPageId: 'A', position: 'a0' }),
    page('C', 's', { parentPageId: 'B', position: 'a0' }),
    page('D', 's', { parentPageId: 'A', position: 'a1' }),
    page('E', 's', { position: 'a1' }),
    page('F', 's', { position: 'a2' }),
  ];
}

const ids = (rows: { page: Page }[]) => rows.map((r) => r.page.id);

it('flatten respects collapsed', () => {
  const tree = buildTree(section());
  const all = flatten(tree, new Set());
  expect(ids(all)).toEqual(['A', 'B', 'C', 'D', 'E', 'F']);
  expect(all.map((r) => r.depth)).toEqual([0, 1, 2, 1, 0, 0]);

  // A collapsed subpage hides its own subpages only
  expect(ids(flatten(tree, new Set(['B'])))).toEqual(['A', 'B', 'D', 'E', 'F']);
  // A collapsed page hides everything under it, whatever is collapsed below
  expect(ids(flatten(tree, new Set(['A', 'B'])))).toEqual(['A', 'E', 'F']);
  // Collapsing a page without subpages changes nothing
  expect(ids(flatten(tree, new Set(['F'])))).toEqual(['A', 'B', 'C', 'D', 'E', 'F']);
});

it('canNest(3) is false', () => {
  expect(canNest(0)).toBe(true);
  expect(canNest(1)).toBe(true);
  expect(canNest(2)).toBe(true);
  expect(canNest(3)).toBe(false);
});

it('subtreeIds includes grandchildren', () => {
  const pages = section();
  expect(subtreeIds(pages, 'A')).toEqual(['A', 'B', 'C', 'D']);
  expect(subtreeIds(pages, 'B')).toEqual(['B', 'C']);
  expect(subtreeIds(pages, 'F')).toEqual(['F']);
  expect(heightBelow(pages, 'A')).toBe(2);
  expect(heightBelow(pages, 'B')).toBe(1);
  expect(heightBelow(pages, 'E')).toBe(0);
});

describe('buildTree', () => {
  it('orders by position, then id, and keeps a page whose parent is missing at the top level', () => {
    const pages = [
      page('Z', 's', { position: 'a1' }),
      page('Y', 's', { position: 'a1' }),
      page('X', 's', { position: 'a0' }),
      page('W', 's', { parentPageId: 'gone', position: 'a3' }),
    ];
    expect(buildTree(pages).map((n) => n.page.id)).toEqual(['X', 'Y', 'Z', 'W']);
  });
});

describe('placeDrop', () => {
  const rows = () => flatten(buildTree(section()), new Set());

  it('reorders among siblings at the same depth', () => {
    // F dropped between A's subtree and E: a top-level page right after A
    expect(placeDrop(rows(), section(), 'F', 'D', 0)).toEqual({ ok: true, place: { parentPageId: null, after: 'A', depth: 0 } });
    // F dropped at the very top
    expect(placeDrop(rows(), section(), 'F', null, 0)).toEqual({ ok: true, place: { parentPageId: null, after: null, depth: 0 } });
  });

  it('nests under the page above with a step right, and un-nests with a step left', () => {
    // F dropped in its own place, a step right: the last subpage of E
    expect(placeDrop(rows(), section(), 'F', 'E', 1)).toEqual({ ok: true, place: { parentPageId: 'E', after: null, depth: 1 } });
    // D a step left, in its own place: a top-level page after A
    expect(placeDrop(rows(), section(), 'D', 'C', -1)).toEqual({ ok: true, place: { parentPageId: null, after: 'A', depth: 0 } });
  });

  it('dropped among subpages, a page becomes one of them', () => {
    // E dropped between B's subtree and D: a subpage of A after B
    expect(placeDrop(rows(), section(), 'E', 'C', 0)).toEqual({ ok: true, place: { parentPageId: 'A', after: 'B', depth: 1 } });
  });

  it('a step right under a collapsed page makes its last subpage', () => {
    const collapsed = flatten(buildTree(section()), new Set(['A']));
    expect(placeDrop(collapsed, section(), 'E', 'A', 1)).toEqual({ ok: true, place: { parentPageId: 'A', after: 'D', depth: 1 } });
  });

  it('refuses a drop that would put a page, with its subpages, more than two levels deep', () => {
    // B (with C under it) a step right under D: B at depth 2, C at 3
    const r = placeDrop(rows(), section(), 'B', 'D', 1);
    expect(r).toEqual({ ok: false, depth: 2 });
    // C a step right under D's... C sits at depth 2 already: under B's sibling D it stays at 2, which is fine
    expect(placeDrop(rows(), section(), 'C', 'D', 1)).toEqual({ ok: true, place: { parentPageId: 'D', after: null, depth: 2 } });
  });
});

describe('keyboard moves', () => {
  it('nest: the last subpage of the page above at the same level; refused past two levels', () => {
    expect(nestTarget(section(), 'E')).toEqual({ ok: true, place: { parentPageId: 'A', after: 'D', depth: 1 } });
    expect(nestTarget(section(), 'D')).toEqual({ ok: true, place: { parentPageId: 'B', after: 'C', depth: 2 } });
    // The first page has no page above it to go under
    expect(nestTarget(section(), 'A')).toBeNull();
    // A page at depth 2 can't go deeper
    const deeper = [...section(), page('C2', 's', { parentPageId: 'B', position: 'a1' })];
    expect(nestTarget(deeper, 'C2')).toEqual({ ok: false, depth: 3 });
  });

  it('un-nest: right after its parent, one level up', () => {
    expect(outdentTarget(section(), 'C')).toEqual({ parentPageId: 'A', after: 'B', depth: 1 });
    expect(outdentTarget(section(), 'D')).toEqual({ parentPageId: null, after: 'A', depth: 0 });
    expect(outdentTarget(section(), 'E')).toBeNull();
  });

  it('up and down among siblings', () => {
    expect(siblingMove(section(), 'F', -1)).toEqual({ parentPageId: null, after: 'A', depth: 0 });
    expect(siblingMove(section(), 'E', -1)).toEqual({ parentPageId: null, after: null, depth: 0 });
    expect(siblingMove(section(), 'A', 1)).toEqual({ parentPageId: null, after: 'E', depth: 0 });
    expect(siblingMove(section(), 'A', -1)).toBeNull();
    expect(siblingMove(section(), 'F', 1)).toBeNull();
  });
});

describe('flat lists (notebooks, sections)', () => {
  const list = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];

  it('a step up or down is the after that puts the row one place over; none at the ends', () => {
    expect(stepAfter(list, 'c', -1)).toBe('a');
    expect(stepAfter(list, 'b', -1)).toBeNull();
    expect(stepAfter(list, 'a', 1)).toBe('b');
    expect(stepAfter(list, 'a', -1)).toBeUndefined();
    expect(stepAfter(list, 'c', 1)).toBeUndefined();
    expect(stepAfter(list, 'x', 1)).toBeUndefined();
  });

  it('a drop right after the row above, or at the top for the first, leaves it where it is', () => {
    expect(isSameSpot(list, 'a', null)).toBe(true);
    expect(isSameSpot(list, 'c', 'b')).toBe(true);
    expect(isSameSpot(list, 'c', 'a')).toBe(false);
    expect(isSameSpot(list, 'b', null)).toBe(false);
  });
});
