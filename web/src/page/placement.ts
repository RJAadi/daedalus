/**
 * Where new boxes go when they are not placed by a press: a conflict copy
 * beside its original, and a box made from the insert bar in the middle of
 * what is in view.
 */

import { clampCoord, CONFLICT_GAP, snap, type Box } from '@daedalus/shared';
import type { Size } from '../types.ts';
import { ruledTop } from './geometry.ts';

/** Whole pixels within the page. */
const coord = (n: number) => Math.round(clampCoord(n));

/** A conflict copy: 24 px right of the original's right edge (as measured on screen), on the same line. */
export function conflictPlacement(original: Pick<Box, 'x' | 'y'>, measuredWidth: number): { x: number; y: number } {
  return { x: coord(original.x + measuredWidth + CONFLICT_GAP), y: coord(original.y) };
}

/** Half a box's likely width: the new box's middle sits near the middle of the view. */
const HALF_BOX = 160;

/**
 * A box from the insert bar with no box to put it in: in the middle of the
 * visible part of the page. `scroll` is the page's scroll offset, `view` the
 * size of what shows, and `head` how far down the canvas starts (the page head).
 * With the Ruled background (`ruled`, snapping on), its text sits on the rules.
 */
export function centrePlacement(scroll: { left: number; top: number }, view: Size, head: number, snapOn: boolean, ruled = false): { x: number; y: number } {
  const y = scroll.top + view.h / 2 - head;
  return {
    x: coord(snap(scroll.left + view.w / 2 - HALF_BOX, snapOn)),
    y: snapOn && ruled ? ruledTop(y) : coord(snap(y, snapOn)),
  };
}
