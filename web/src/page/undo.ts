/**
 * Page operations and their undo: with no box being typed in, Ctrl+Z undoes
 * the last create, delete, move, resize or stacking change, and
 * Ctrl+Shift+Z redoes it. Text edits inside a box have their own history
 * (the editor's).
 *
 * An op keeps the boxes it touched as they were before and after. Undoing
 * makes the page match `before` again: boxes only in `after` are removed,
 * boxes only in `before` are made again with the same ids (and what they
 * held), and boxes in both go back to their geometry. Redo does the same
 * towards `after`. The stack keeps the last 100 ops.
 */

import type { Box, Id } from '@daedalus/shared';

export type PageOp = { kind: 'create' | 'delete' | 'move' | 'resize' | 'z'; before: Box[]; after: Box[] };

/** How many ops can be undone. */
export const UNDO_DEPTH = 100;

/** What applying an op one way asks of the page. */
export interface Steps {
  /** Boxes to make again, as they were (same ids). */
  create: Box[];
  /** Boxes to remove. */
  remove: Id[];
  /** Boxes whose geometry goes back (x, y, width, z from these). */
  geometry: Box[];
}

export function stepsFor(op: PageOp, direction: 'undo' | 'redo'): Steps {
  const [from, to] = direction === 'undo' ? [op.after, op.before] : [op.before, op.after];
  const had = new Set(from.map((b) => b.id));
  const wants = new Set(to.map((b) => b.id));
  return {
    create: to.filter((b) => !had.has(b.id)),
    remove: from.filter((b) => !wants.has(b.id)).map((b) => b.id),
    geometry: to.filter((b) => had.has(b.id)),
  };
}

export class UndoStack {
  private done: PageOp[] = [];
  private undone: PageOp[] = [];

  constructor(private readonly depth = UNDO_DEPTH) {}

  /** A new op: it can be undone, and nothing undone before it can be redone any more. */
  push(op: PageOp): void {
    this.done.push(op);
    if (this.done.length > this.depth) this.done.splice(0, this.done.length - this.depth);
    this.undone = [];
  }

  /** The op to undo (the caller applies `stepsFor(op, 'undo')`), or null when there is none. */
  undo(): PageOp | null {
    const op = this.done.pop() ?? null;
    if (op) this.undone.push(op);
    return op;
  }

  /** The op to redo (apply `stepsFor(op, 'redo')`), or null. */
  redo(): PageOp | null {
    const op = this.undone.pop() ?? null;
    if (op) this.done.push(op);
    return op;
  }

  /** Every op kept, undoable and redoable (to rewrite a box's id, or leave one out). */
  ops(): PageOp[] {
    return [...this.done, ...this.undone];
  }

  /** The op that would be undone next. */
  peek(): PageOp | null {
    return this.done.at(-1) ?? null;
  }

  /** Take one op out wherever it is: it was undone another way (a snackbar's Undo after later ops). */
  drop(op: PageOp): void {
    this.done = this.done.filter((o) => o !== op);
    this.undone = this.undone.filter((o) => o !== op);
  }

  clear(): void {
    this.done = [];
    this.undone = [];
  }
}
