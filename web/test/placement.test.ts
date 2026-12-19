import { describe, expect, it } from 'vitest';
import { CONFLICT_GAP, COORD_MAX, type Box } from '@daedalus/shared';
import { centrePlacement, conflictPlacement } from '../src/page/placement.ts';

const T = '2026-12-18T09:41:00.000Z';

function box(at: Partial<Box>): Box {
  return {
    id: '01JA',
    owner: 'me',
    createdAt: T,
    updatedAt: T,
    pageId: 'p',
    x: 0,
    y: 0,
    width: null,
    z: 0,
    geomVersion: 0,
    doc: { type: 'doc', content: [] },
    docVersion: 0,
    conflictOf: null,
    ...at,
  };
}

describe('conflictPlacement', () => {
  it('conflict copy sits 24 px right and is clamped at COORD_MAX', () => {
    expect(CONFLICT_GAP).toBe(24);
    // Right of the original's right edge as measured, on the same line
    expect(conflictPlacement(box({ x: 40, y: 96 }), 320)).toEqual({ x: 40 + 320 + 24, y: 96 });
    // Whole pixels: a measured width can be fractional
    expect(conflictPlacement(box({ x: 40, y: 96 }), 320.4)).toEqual({ x: 384, y: 96 });
    // Never past the page's edge
    expect(conflictPlacement(box({ x: COORD_MAX - 100, y: 8 }), 400)).toEqual({ x: COORD_MAX, y: 8 });
    expect(conflictPlacement(box({ x: 0, y: COORD_MAX }), 120)).toEqual({ x: 144, y: COORD_MAX });
  });
});

describe('centrePlacement', () => {
  it('a new box from the insert bar starts in the middle of what is in view, on the grid', () => {
    // Scrolled 100 px right and 300 px down, a 1000 × 700 view whose canvas starts 112 px down
    expect(centrePlacement({ left: 100, top: 300 }, { w: 1000, h: 700 }, 112, true)).toEqual({ x: 600 - 160, y: 536 });
    // Nothing above the canvas's own top
    expect(centrePlacement({ left: 0, top: 0 }, { w: 200, h: 100 }, 112, true)).toEqual({ x: 0, y: 0 });
  });

  it('with the Ruled background, its text sits on the rules', () => {
    // 536 on the grid alone; on the rules the text starts at 552 (23 lines down), the box 16 px above it
    expect(centrePlacement({ left: 100, top: 300 }, { w: 1000, h: 700 }, 112, true, true)).toEqual({ x: 600 - 160, y: 536 });
    expect(centrePlacement({ left: 100, top: 330 }, { w: 1000, h: 700 }, 112, true, true).y).toBe(560);
    expect(centrePlacement({ left: 0, top: 0 }, { w: 200, h: 100 }, 112, true, true)).toEqual({ x: 0, y: 8 });
    // Snapping off: free, rules or not
    expect(centrePlacement({ left: 100, top: 310 }, { w: 1000, h: 700 }, 112, false, true).y).toBe(548);
  });
});
