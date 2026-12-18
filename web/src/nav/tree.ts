/**
 * A section's pages as a tree, and where a page goes when it is dragged,
 * nested or un-nested.
 *
 * Subpages go two levels below a top-level page (depth 0, 1, 2), as the
 * server enforces (`400 too_deep`). A page carries its subpages wherever it
 * goes, so a move is refused when the page's own depth plus the levels under
 * it would pass 2.
 *
 * A move is told to the server as `{ parentPageId, after }`: the page goes
 * under `parentPageId` (null: the top level) right after its sibling `after`
 * (null: first). Positions are the server's to work out.
 */

import type { Id, Page } from '@daedalus/shared';
import type { TreeNode } from '../types.ts';

/** The deepest level a subpage may sit at below a top-level page. */
export const MAX_DEPTH = 2;

export type Depth = 0 | 1 | 2;

/** A row of the pages list: the page, its depth, and how many subpages it has (shown or not). */
export interface FlatRow {
  page: Page;
  depth: Depth;
  children: number;
}

/** Where a page is to go. */
export interface Placement {
  parentPageId: Id | null;
  after: Id | null;
  /** The page's depth there. */
  depth: number;
}

/** A move that may be refused because it goes too deep; `depth` is where the page itself would land. */
export type MaybePlacement = { ok: true; place: Placement } | { ok: false; depth: number };

function byPosition(a: Page, b: Page): number {
  if (a.position !== b.position) return a.position < b.position ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** Whether a page may sit at this depth. */
export function canNest(depthAfter: number): boolean {
  return depthAfter <= MAX_DEPTH;
}

/** A section's pages as a tree, in order. A page whose parent isn't among them sits at the top level. */
export function buildTree(pages: Page[]): TreeNode[] {
  const ids = new Set(pages.map((p) => p.id));
  const kids = new Map<Id | null, Page[]>();
  for (const p of pages) {
    const parent = p.parentPageId && ids.has(p.parentPageId) && p.parentPageId !== p.id ? p.parentPageId : null;
    const list = kids.get(parent);
    if (list) list.push(p);
    else kids.set(parent, [p]);
  }
  const seen = new Set<Id>();
  const grow = (parent: Id | null): TreeNode[] =>
    (kids.get(parent) ?? [])
      .sort(byPosition)
      .filter((p) => !seen.has(p.id) && seen.add(p.id))
      .map((page) => ({ page, children: grow(page.id) }));
  return grow(null);
}

/** The tree as the list shows it: depth first, without the subpages of a collapsed page. */
export function flatten(tree: TreeNode[], collapsed: Set<Id>): FlatRow[] {
  const rows: FlatRow[] = [];
  const walk = (nodes: TreeNode[], depth: number) => {
    for (const node of nodes) {
      rows.push({ page: node.page, depth: Math.min(depth, MAX_DEPTH) as Depth, children: node.children.length });
      if (!collapsed.has(node.page.id)) walk(node.children, depth + 1);
    }
  };
  walk(tree, 0);
  return rows;
}

/** The subpages of a page (or the top-level pages), in order. */
export function childrenOf(pages: Page[], parentPageId: Id | null): Page[] {
  return pages.filter((p) => p.parentPageId === parentPageId).sort(byPosition);
}

/** A page and every page under it, the page first, then depth first in order. */
export function subtreeIds(pages: Page[], id: Id): Id[] {
  const out: Id[] = [];
  const walk = (pageId: Id) => {
    if (out.includes(pageId)) return;
    out.push(pageId);
    for (const child of childrenOf(pages, pageId)) walk(child.id);
  };
  if (pages.some((p) => p.id === id)) walk(id);
  return out;
}

/** How many levels of subpages are under a page: 0 for none. */
export function heightBelow(pages: Page[], id: Id): number {
  const kids = childrenOf(pages, id);
  return kids.length ? 1 + Math.max(...kids.map((k) => heightBelow(pages, k.id))) : 0;
}

/** How many pages are above this one: 0 at the top level. */
export function depthOf(pages: Page[], id: Id): number {
  const byId = new Map(pages.map((p) => [p.id, p]));
  let depth = 0;
  for (let p = byId.get(id); p?.parentPageId && byId.has(p.parentPageId) && depth <= MAX_DEPTH + 1; p = byId.get(p.parentPageId)) depth++;
  return depth;
}

const fits = (pages: Page[], id: Id, depth: number) => canNest(depth + heightBelow(pages, id));

/**
 * Where a dragged page lands. `rows` is the list as shown; the page (and its
 * subpages) are left out of it, and `after` is the row just above the gap it
 * was dropped in (null: the top). `depthDelta` is the step sideways: the page
 * keeps its own depth, a step right or left from it, as far as the gap allows
 * (no deeper than one below the row above; no shallower than the row below,
 * so the drop lands where it was shown).
 */
export function placeDrop(rows: FlatRow[], pages: Page[], id: Id, after: Id | null, depthDelta: -1 | 0 | 1): MaybePlacement {
  const moving = new Set(subtreeIds(pages, id));
  const list = rows.filter((r) => !moving.has(r.page.id));
  const i = after === null ? -1 : list.findIndex((r) => r.page.id === after);
  const above = i >= 0 ? list[i] : undefined;
  const below = list[i + 1];
  const max = above ? above.depth + 1 : 0;
  const min = below ? below.depth : 0;
  const depth = Math.max(min, Math.min(max, depthOf(pages, id) + depthDelta));
  if (!fits(pages, id, depth)) return { ok: false, depth };

  let parent: FlatRow | undefined;
  let sibling: Id | null = null;
  for (let j = i; j >= 0; j--) {
    if (list[j].depth === depth && !sibling) sibling = list[j].page.id;
    if (list[j].depth < depth) {
      parent = list[j];
      break;
    }
  }
  if (depth === 0) parent = undefined;
  // Right under a page whose subpages aren't shown (collapsed): after the last of them
  if (parent && parent === above && below?.page.parentPageId !== parent.page.id) {
    const kids = childrenOf(pages, parent.page.id).filter((p) => !moving.has(p.id));
    sibling = kids.at(-1)?.id ?? null;
  }
  return { ok: true, place: { parentPageId: parent?.page.id ?? null, after: sibling, depth } };
}

/** Nest a page one level (Ctrl+Alt+]): the last subpage of the page above it at its level. Null when there is none. */
export function nestTarget(pages: Page[], id: Id): MaybePlacement | null {
  const page = pages.find((p) => p.id === id);
  if (!page) return null;
  const siblings = childrenOf(pages, page.parentPageId);
  const prev = siblings[siblings.findIndex((p) => p.id === id) - 1];
  if (!prev) return null;
  const depth = depthOf(pages, id) + 1;
  if (!fits(pages, id, depth)) return { ok: false, depth };
  return { ok: true, place: { parentPageId: prev.id, after: childrenOf(pages, prev.id).at(-1)?.id ?? null, depth } };
}

/** Un-nest a page one level (Ctrl+Alt+[): right after the page it was under. Null at the top level. */
export function outdentTarget(pages: Page[], id: Id): Placement | null {
  const page = pages.find((p) => p.id === id);
  const parent = page?.parentPageId ? pages.find((p) => p.id === page.parentPageId) : undefined;
  if (!parent) return null;
  return { parentPageId: parent.parentPageId, after: parent.id, depth: depthOf(pages, parent.id) };
}

/** One place up (-1) or down (+1) among its siblings. Null at the end it is already at. */
export function siblingMove(pages: Page[], id: Id, step: -1 | 1): Placement | null {
  const page = pages.find((p) => p.id === id);
  if (!page) return null;
  const siblings = childrenOf(pages, page.parentPageId);
  const i = siblings.findIndex((p) => p.id === id);
  const to = i + step;
  if (to < 0 || to >= siblings.length) return null;
  const rest = siblings.filter((p) => p.id !== id);
  return { parentPageId: page.parentPageId, after: to === 0 ? null : rest[to - 1].id, depth: depthOf(pages, id) };
}

/** Whether a placement is where the page already is. */
export function isSamePlace(pages: Page[], id: Id, place: Placement): boolean {
  const page = pages.find((p) => p.id === id);
  if (!page || page.parentPageId !== place.parentPageId) return false;
  const siblings = childrenOf(pages, page.parentPageId);
  const i = siblings.findIndex((p) => p.id === id);
  return (siblings[i - 1]?.id ?? null) === place.after;
}

// ---- Flat lists: notebooks, and a notebook's sections ----

/** The `after` that moves `id` one place up or down its list; undefined when it is at that end. */
export function stepAfter(list: Array<{ id: Id }>, id: Id, step: -1 | 1): Id | null | undefined {
  const i = list.findIndex((r) => r.id === id);
  if (i < 0) return undefined;
  if (step < 0) return i > 0 ? (list[i - 2]?.id ?? null) : undefined;
  return i < list.length - 1 ? list[i + 1].id : undefined;
}

/** Whether `after` (null: the top) is where `id` already is. */
export function isSameSpot(list: Array<{ id: Id }>, id: Id, after: Id | null): boolean {
  const i = list.findIndex((r) => r.id === id);
  return i >= 0 && (list[i - 1]?.id ?? null) === after;
}
