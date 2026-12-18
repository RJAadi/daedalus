/**
 * Where a menu opens, and type-ahead inside it.
 */

export interface Rect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/**
 * - `anchor`: under a control, right-aligned to it (above it when there is no room below);
 * - `point`: at a point such as the pointer, flipping left and up at the window edges;
 * - `sub`: beside the menu item that opened it, on the other side when there is no room.
 */
export type MenuPlace = { kind: 'anchor'; rect: Rect } | { kind: 'point'; x: number; y: number } | { kind: 'sub'; rect: Rect };

export interface MenuPosition {
  left: number;
  top: number;
  /** The corner the menu grows from, for its opening scale. */
  origin: string;
}

const EDGE = 8;

export function placeMenu(place: MenuPlace, size: { w: number; h: number }, view: { w: number; h: number }): MenuPosition {
  const { w, h } = size;
  if (place.kind === 'anchor') {
    const r = place.rect;
    const left = Math.max(EDGE, Math.min(r.right - w, view.w - w - EDGE));
    const below = r.bottom + 4;
    const above = below + h > view.h - EDGE && r.top - h - 4 > EDGE;
    return { left, top: above ? r.top - h - 4 : below, origin: above ? 'bottom right' : 'top right' };
  }

  const sub = place.kind === 'sub';
  let x = sub ? place.rect.right + 4 : place.x;
  let y = sub ? place.rect.top - 6 : place.y;
  let ox = 'left';
  let oy = 'top';
  if (x + w > view.w - EDGE) {
    x = sub ? place.rect.left - 4 - w : x - w;
    ox = 'right';
  }
  if (y + h > view.h - EDGE) {
    if (!sub && y - h >= EDGE) {
      y -= h;
      oy = 'bottom';
    } else {
      y = view.h - EDGE - h;
    }
  }
  return {
    left: Math.max(EDGE, Math.min(x, view.w - w - EDGE)),
    top: Math.max(EDGE, y),
    origin: `${oy} ${ox}`,
  };
}

/**
 * The item type-ahead lands on: the next label starting with what was typed,
 * after the current one for a single letter (so pressing it again, however
 * fast, cycles through the matches), or from the current one for longer input
 * (so it stays while it still matches). -1 when nothing matches.
 */
export function typeaheadIndex(labels: string[], from: number, typed: string): number {
  const lower = typed.toLowerCase();
  // "ppp" is the same letter pressed again, not a prefix
  const q = [...lower].every((c) => c === lower[0]) ? lower.slice(0, 1) : lower;
  const n = labels.length;
  const start = q.length === 1 ? from + 1 : Math.max(from, 0);
  for (let k = 0; k < n; k++) {
    const i = (((start + k) % n) + n) % n;
    if (labels[i].toLowerCase().startsWith(q)) return i;
  }
  return -1;
}
