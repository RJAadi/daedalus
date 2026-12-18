import { describe, expect, it } from 'vitest';
import type { Box } from '@daedalus/shared';
import { UNDO_DEPTH, UndoStack, stepsFor, type PageOp } from '../src/page/undo.ts';

const T = '2026-12-18T09:41:00.000Z';

function box(id: string, at: Partial<Box> = {}): Box {
  return {
    id,
    owner: 'me',
    createdAt: T,
    updatedAt: T,
    pageId: 'p',
    x: 16,
    y: 16,
    width: null,
    z: 0,
    geomVersion: 0,
    doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: id }] }] },
    docVersion: 0,
    conflictOf: null,
    ...at,
  };
}

describe('UndoStack', () => {
  it('undo of delete recreates the same ids', () => {
    const stack = new UndoStack();
    const a = box('01JA');
    const b = box('01JB', { x: 200 });
    stack.push({ kind: 'delete', before: [a, b], after: [] });

    const op = stack.undo();
    expect(op?.kind).toBe('delete');
    const steps = stepsFor(op!, 'undo');
    expect(steps.create.map((x) => x.id)).toEqual(['01JA', '01JB']);
    // As they were: where they sat, and what they held
    expect(steps.create[1].x).toBe(200);
    expect(steps.create[0].doc).toEqual(a.doc);
    expect(steps.remove).toEqual([]);
    expect(steps.geometry).toEqual([]);

    // Redo deletes them again
    const again = stack.redo();
    expect(again).toBe(op);
    expect(stepsFor(again!, 'redo').remove).toEqual(['01JA', '01JB']);
    expect(stack.redo()).toBeNull();
  });

  it('stack caps at 100', () => {
    const stack = new UndoStack();
    expect(UNDO_DEPTH).toBe(100);
    const ops: PageOp[] = [];
    for (let i = 0; i < 150; i++) {
      const op: PageOp = { kind: 'move', before: [box('a', { x: i })], after: [box('a', { x: i + 1 })] };
      ops.push(op);
      stack.push(op);
    }
    let undone = 0;
    let last: PageOp | null = null;
    for (let op = stack.undo(); op; op = stack.undo()) {
      undone++;
      last = op;
    }
    expect(undone).toBe(100);
    // The oldest fifty were dropped
    expect(last).toBe(ops[50]);
  });

  it('a new op after an undo drops what could be redone', () => {
    const stack = new UndoStack();
    stack.push({ kind: 'create', before: [], after: [box('a')] });
    stack.push({ kind: 'move', before: [box('a')], after: [box('a', { x: 40 })] });
    stack.undo();
    stack.push({ kind: 'z', before: [box('a')], after: [box('a', { z: 4 })] });
    expect(stack.redo()).toBeNull();
    expect(stack.undo()?.kind).toBe('z');
    expect(stack.undo()?.kind).toBe('create');
    expect(stack.undo()).toBeNull();
  });

  it('moves, resizes and z changes go back to the geometry before; a create undone is removed', () => {
    const before = box('a', { x: 16, width: null, z: 0 });
    const after = box('a', { x: 48, width: 304, z: 2 });
    const back = stepsFor({ kind: 'resize', before: [before], after: [after] }, 'undo');
    expect(back.geometry.map((g) => [g.id, g.x, g.width, g.z])).toEqual([['a', 16, null, 0]]);
    const forth = stepsFor({ kind: 'resize', before: [before], after: [after] }, 'redo');
    expect(forth.geometry.map((g) => [g.id, g.x, g.width, g.z])).toEqual([['a', 48, 304, 2]]);

    const made = stepsFor({ kind: 'create', before: [], after: [box('n')] }, 'undo');
    expect(made.remove).toEqual(['n']);
    expect(made.create).toEqual([]);
  });

  it('drop takes one op out wherever it is (a snackbar’s Undo after later ops)', () => {
    const stack = new UndoStack();
    const del: PageOp = { kind: 'delete', before: [box('a')], after: [] };
    stack.push(del);
    stack.push({ kind: 'move', before: [box('b')], after: [box('b', { x: 99 })] });
    stack.drop(del);
    expect(stack.undo()?.kind).toBe('move');
    expect(stack.undo()).toBeNull();
  });
});
