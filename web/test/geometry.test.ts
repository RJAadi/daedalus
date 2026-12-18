import { describe, expect, it } from 'vitest';
import { COORD_MAX, MIN_WIDTH, TEXT_AUTO_MAX, WIDE_AUTO_MAX, type DocJSON } from '@daedalus/shared';
import { autoMaxWidth, canvasExtent, fromGeometry, movedTo, nudged, pointToBox, resizedTo, stackOrder, zToBack, zToFront } from '../src/page/geometry.ts';

describe('canvasExtent', () => {
  it('canvasExtent adds 400 px margin and never shrinks below the viewport', () => {
    const viewport = { w: 800, h: 600 };
    // No boxes: the viewport
    expect(canvasExtent([], viewport)).toEqual({ w: 800, h: 600 });
    // Boxes well inside: still the viewport
    expect(canvasExtent([{ x: 16, y: 16, w: 200, h: 100 }], viewport)).toEqual({ w: 800, h: 600 });
    // A box past the right edge: its right edge plus 400; the height stays the viewport's
    expect(canvasExtent([{ x: 700, y: 0, w: 300, h: 50 }], viewport)).toEqual({ w: 1400, h: 600 });
    // The furthest right and the furthest bottom can be different boxes
    expect(
      canvasExtent(
        [
          { x: 1000, y: 0, w: 120, h: 40 },
          { x: 0, y: 900, w: 200, h: 300 },
        ],
        viewport
      )
    ).toEqual({ w: 1520, h: 1600 });
  });
});

describe('box geometry', () => {
  it('a press on the page puts the caret there: the box starts 8 px left and 28 px above, on the grid', () => {
    expect(pointToBox({ x: 205, y: 133 }, true)).toEqual({ x: 200, y: 104 });
    // Free (Alt, or snapping off): whole pixels, never off the page
    expect(pointToBox({ x: 205.6, y: 133.2 }, false)).toEqual({ x: 198, y: 105 });
    expect(pointToBox({ x: 3, y: 4 }, true)).toEqual({ x: 0, y: 0 });
  });

  it('moves snap to 8 px, or round to whole pixels when free, and stay within 0…COORD_MAX', () => {
    expect(movedTo({ x: 16, y: 16 }, 13, 5, true)).toEqual({ x: 32, y: 24 });
    expect(movedTo({ x: 16, y: 16 }, 13.4, 5.6, false)).toEqual({ x: 29, y: 22 });
    expect(movedTo({ x: 16, y: 16 }, -100, -100, true)).toEqual({ x: 0, y: 0 });
    expect(movedTo({ x: COORD_MAX - 8, y: 0 }, 500, 0, false)).toEqual({ x: COORD_MAX, y: 0 });
  });

  it('a nudge is one grid step, clamped', () => {
    expect(nudged({ x: 16, y: 16 }, 1, 0)).toEqual({ x: 24, y: 16 });
    expect(nudged({ x: 4, y: 16 }, -1, 0)).toEqual({ x: 0, y: 16 });
    expect(nudged({ x: 16, y: 16 }, 0, -1)).toEqual({ x: 16, y: 8 });
  });

  it('resizes snap or round, never below the 120 px minimum', () => {
    expect(resizedTo(301, true)).toBe(304);
    expect(resizedTo(301.4, false)).toBe(301);
    expect(resizedTo(40, true)).toBe(MIN_WIDTH);
    expect(resizedTo(40, false)).toBe(MIN_WIDTH);
    expect(resizedTo(COORD_MAX * 2, false)).toBe(COORD_MAX);
  });

  it('geometry to send is whole pixels within the server’s ranges', () => {
    expect(fromGeometry({ x: 10.6, y: -3, width: 99.2, z: 2.4 })).toEqual({ x: 11, y: 0, width: MIN_WIDTH, z: 2 });
    expect(fromGeometry({ x: 0, y: 0, width: null, z: -1 })).toEqual({ x: 0, y: 0, width: null, z: -1 });
  });

  it('a box with a code block or a diagram may grow to 1000 px, text to 640 px', () => {
    const text: DocJSON = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'hi' }] }] };
    const code: DocJSON = { type: 'doc', content: [{ type: 'paragraph' }, { type: 'code_block', content: [{ type: 'text', text: 'ls' }] }] };
    const diagram: DocJSON = { type: 'doc', content: [{ type: 'diagram', attrs: { diagramId: 'd' } }] };
    expect(autoMaxWidth(text)).toBe(TEXT_AUTO_MAX);
    expect(autoMaxWidth(code)).toBe(WIDE_AUTO_MAX);
    expect(autoMaxWidth(diagram)).toBe(WIDE_AUTO_MAX);
  });

  it('front and back go past every other box; the stack follows z, then id', () => {
    const boxes = [
      { id: 'a', z: 3 },
      { id: 'b', z: -2 },
      { id: 'c', z: 3 },
    ];
    expect(zToFront(boxes, 'b')).toBe(4);
    expect(zToBack(boxes, 'a')).toBe(-3);
    // Already alone at the front (or back): stays
    expect(zToFront([{ id: 'a', z: 5 }, { id: 'b', z: 1 }], 'a')).toBe(5);
    expect(zToBack([{ id: 'a', z: 5 }, { id: 'b', z: 1 }], 'b')).toBe(1);
    expect(stackOrder(boxes)).toEqual(['b', 'a', 'c']);
  });
});
