import { describe, expect, it } from 'vitest';
import { COORD_MAX, MIN_WIDTH, TEXT_AUTO_MAX, WIDE_AUTO_MAX, type DocJSON } from '@daedalus/shared';
import { autoMaxWidth, BOX_PAD_TOP, canvasExtent, fromGeometry, movedTo, nudged, pointToBox, resizedTo, RULE_PITCH, stackOrder, zToBack, zToFront } from '../src/page/geometry.ts';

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

  describe('with the Ruled background (and snapping on), box text sits on the rules', () => {
    // A box's first line starts 16 px below its top and is 24 px tall, like every line: it ends on a rule when
    // the text's top is a multiple of the pitch
    const onRules = (y: number) => (y + BOX_PAD_TOP) % RULE_PITCH === 0;

    it('the pitch is the body text’s line height', () => {
      expect(RULE_PITCH).toBe(24);
    });

    it('a press puts the box where the caret’s line sits between two rules', () => {
      // 140 is in the line from 120 to 144: the text starts at 120, the box 16 px above (the 8 px grid alone: 112)
      expect(pointToBox({ x: 205, y: 140 }, true)).toEqual({ x: 200, y: 112 });
      expect(pointToBox({ x: 205, y: 140 }, true, true)).toEqual({ x: 200, y: 104 });
      expect(pointToBox({ x: 205, y: 50 }, true, true).y).toBe(32);
      // Never above the first rule
      expect(pointToBox({ x: 3, y: 4 }, true, true)).toEqual({ x: 0, y: 8 });
      // Free (Alt, or snapping off): no rules either
      expect(pointToBox({ x: 205.6, y: 133.2 }, false, true)).toEqual({ x: 198, y: 105 });
      for (let y = 0; y < 400; y += 7) expect(onRules(pointToBox({ x: 100, y }, true, true).y), `press at ${y}`).toBe(true);
    });

    it('a move lands its top on the nearest place on the rules; x stays on the 8 px grid', () => {
      expect(movedTo({ x: 16, y: 8 }, 13, 5, true, true)).toEqual({ x: 32, y: 8 });
      expect(movedTo({ x: 16, y: 8 }, 0, 14, true, true)).toEqual({ x: 16, y: 32 });
      expect(movedTo({ x: 16, y: 16 }, -100, -100, true, true)).toEqual({ x: 0, y: 8 });
      expect(movedTo({ x: 16, y: 16 }, 13.4, 5.6, false, true)).toEqual({ x: 29, y: 22 });
      for (let dy = 0; dy < 200; dy += 5) expect(onRules(movedTo({ x: 0, y: 20 }, 0, dy, true, true).y), `moved ${dy}`).toBe(true);
    });

    it('Up and Down nudge a line at a time onto the rules, Left and Right a grid step', () => {
      expect(nudged({ x: 16, y: 8 }, 0, 1, true)).toEqual({ x: 16, y: 32 });
      expect(nudged({ x: 16, y: 32 }, 0, -1, true)).toEqual({ x: 16, y: 8 });
      // A box placed before Ruled was on: onto the next line in that direction
      expect(nudged({ x: 16, y: 20 }, 0, 1, true)).toEqual({ x: 16, y: 32 });
      expect(nudged({ x: 16, y: 20 }, 0, -1, true)).toEqual({ x: 16, y: 8 });
      // The first line is as high as a nudge goes
      expect(nudged({ x: 16, y: 8 }, 0, -1, true)).toEqual({ x: 16, y: 8 });
      expect(nudged({ x: 16, y: 8 }, 1, 0, true)).toEqual({ x: 24, y: 8 });
    });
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

describe('a width set from the keyboard', () => {
  it('goes a grid step at a time onto the grid (snap on), a pixel at a time (snap off), never under 120 px', async () => {
    const { widened } = await import('../src/page/geometry.ts');
    expect(widened(200, 1, true)).toBe(208);
    expect(widened(200, -1, true)).toBe(192);
    // Off the grid: to the next grid line that way
    expect(widened(203, 1, true)).toBe(208);
    expect(widened(203, -1, true)).toBe(200);
    expect(widened(200, 1, false)).toBe(201);
    expect(widened(200.6, -1, false)).toBe(200);
    expect(widened(124, -1, true)).toBe(120);
    expect(widened(120, -1, false)).toBe(120);
  });
});
