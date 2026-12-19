/**
 * Where boxes sit on the page, as numbers: the canvas's size, where a press
 * puts a new box, moves and resizes on the 8 px grid (or free, in whole
 * pixels), nudges, and the stacking order. With the Ruled background on
 * (`ruled`, while snapping is on too), a box's top goes where its text sits
 * on the rules, on create and move; a box placed before keeps its place
 * until it is moved.
 *
 * The server keeps whole pixels: x and y in 0…100000, a width of null
 * (automatic) or 120…100000, and an integer z. Everything here hands back
 * values it accepts, so a free (Alt) drag never answers 400.
 */

import { clampCoord, COORD_MAX, MIN_WIDTH, SNAP, snap, TEXT_AUTO_MAX, WIDE_AUTO_MAX, type DocJSON, type Geometry, type Id } from '@daedalus/shared';
import type { Rect, Size } from '../types.ts';

/** Room left past the furthest box, right and down. */
export const CANVAS_MARGIN = 400;

/** A box's padding: text starts 8 px in from its left edge and 16 px below its top (the grip strip). */
export const BOX_PAD = 8;
export const BOX_PAD_TOP = 16;
/** Half a line of body text (16/24): a press lands in the middle of the caret's line. */
const HALF_LINE = 12;
/** The Ruled background's pitch: the body text's line height, so each line of a box's text sits between two rules. */
export const RULE_PITCH = 24;

/** Whole pixels within the page. */
const coord = (n: number) => Math.round(clampCoord(n));

/** The canvas: the furthest right and bottom edges plus the margin, never smaller than the view. */
export function canvasExtent(boxes: Rect[], viewport: Size): Size {
  let right = 0;
  let bottom = 0;
  for (const b of boxes) {
    right = Math.max(right, b.x + b.w);
    bottom = Math.max(bottom, b.y + b.h);
  }
  return {
    w: Math.max(viewport.w, right ? Math.ceil(right + CANVAS_MARGIN) : 0),
    h: Math.max(viewport.h, bottom ? Math.ceil(bottom + CANVAS_MARGIN) : 0),
  };
}

/**
 * The box top nearest `y` that puts its text on the Ruled background's rules:
 * its first line (16 px below the top, a pitch tall) ends on a rule, so every
 * line after it does too. Never above the first rule. Also on the 8 px grid.
 */
export function ruledTop(y: number): number {
  const line = Math.max(1, Math.round((y + BOX_PAD_TOP) / RULE_PITCH));
  return coord(line * RULE_PITCH - BOX_PAD_TOP);
}

/** A box's top: on the rules (`ruled`), on the grid, or free. */
function topOf(y: number, snapOn: boolean, ruled: boolean): number {
  return snapOn && ruled ? ruledTop(y) : coord(snap(y, snapOn));
}

/** Where a new box goes so its caret is at the press (canvas pixels). */
export function pointToBox(point: { x: number; y: number }, snapOn: boolean, ruled = false): { x: number; y: number } {
  return {
    x: coord(snap(point.x - BOX_PAD, snapOn)),
    y: topOf(point.y - BOX_PAD_TOP - HALF_LINE, snapOn, ruled),
  };
}

/** A box moved by (dx, dy) from where the drag started. */
export function movedTo(start: { x: number; y: number }, dx: number, dy: number, snapOn: boolean, ruled = false): { x: number; y: number } {
  return { x: coord(snap(start.x + dx, snapOn)), y: topOf(start.y + dy, snapOn, ruled) };
}

/**
 * One grid step in a direction (dx, dy are -1, 0 or 1). On the rules
 * (`ruled`), up and down go to the next line's place in that direction.
 */
export function nudged(at: { x: number; y: number }, dx: number, dy: number, ruled = false): { x: number; y: number } {
  const x = coord(at.x + dx * SNAP);
  if (!ruled || !dy) return { x, y: coord(at.y + dy * SNAP) };
  const line = (at.y + BOX_PAD_TOP) / RULE_PITCH;
  const next = dy > 0 ? Math.floor(line) + 1 : Math.ceil(line) - 1;
  return { x, y: next >= 1 ? coord(next * RULE_PITCH - BOX_PAD_TOP) : coord(at.y) };
}

/** A width set by dragging the right edge: on the grid or whole pixels, 120 px at least. */
export function resizedTo(width: number, snapOn: boolean): number {
  return Math.min(COORD_MAX, Math.max(MIN_WIDTH, Math.round(snap(width, snapOn))));
}

/**
 * A width set from the keyboard (Shift+Left and Shift+Right on a selected
 * box): one grid step narrower or wider, onto the grid, with snapping on;
 * a pixel with it off. 120 px at least.
 */
export function widened(width: number, dir: 1 | -1, snapOn: boolean): number {
  const next = snapOn ? (dir > 0 ? Math.floor(width / SNAP) + 1 : Math.ceil(width / SNAP) - 1) * SNAP : Math.round(width) + dir;
  return Math.min(COORD_MAX, Math.max(MIN_WIDTH, next));
}

/** Geometry as the server takes it. */
export function fromGeometry(g: Geometry): Geometry {
  return {
    x: coord(g.x),
    y: coord(g.y),
    width: g.width === null ? null : Math.min(COORD_MAX, Math.max(MIN_WIDTH, Math.round(g.width))),
    z: Math.round(g.z),
  };
}

const WIDE_NODES = new Set(['code_block', 'diagram']);

function holdsWide(nodes: unknown[] | undefined): boolean {
  for (const node of nodes ?? []) {
    const n = node as { type?: string; content?: unknown[] };
    if (WIDE_NODES.has(n.type ?? '') || holdsWide(n.content)) return true;
  }
  return false;
}

/** How wide a box without a set width may grow: 1000 px with a code block or diagram in it, else 640 px. */
export function autoMaxWidth(doc: DocJSON): number {
  return holdsWide(doc.content) ? WIDE_AUTO_MAX : TEXT_AUTO_MAX;
}

type Stacked = { id: Id; z: number };

/** The z that puts a box above every other one (its own when it is already alone on top). */
export function zToFront(boxes: Stacked[], id: Id): number {
  const own = boxes.find((b) => b.id === id)?.z ?? 0;
  const others = boxes.filter((b) => b.id !== id).map((b) => b.z);
  if (!others.length) return own;
  const top = Math.max(...others);
  return own > top ? own : top + 1;
}

/** The z that puts a box below every other one. */
export function zToBack(boxes: Stacked[], id: Id): number {
  const own = boxes.find((b) => b.id === id)?.z ?? 0;
  const others = boxes.filter((b) => b.id !== id).map((b) => b.z);
  if (!others.length) return own;
  const bottom = Math.min(...others);
  return own < bottom ? own : bottom - 1;
}

/** Ids from the bottom of the stack to the top: by z, then id (later boxes over earlier ones). */
export function stackOrder(boxes: Stacked[]): Id[] {
  return [...boxes].sort((a, b) => a.z - b.z || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).map((b) => b.id);
}
