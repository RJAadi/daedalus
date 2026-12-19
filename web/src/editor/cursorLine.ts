/**
 * A line made by the caret alone: ArrowDown on the last line of the box's
 * last block (a code block), or Mod-Enter out of a code block, puts an empty
 * paragraph below to type on. Until something is typed in it, it isn't part
 * of the box's document as saved: the transaction that makes it carries
 * `CURSOR_LINE` (the line's position), and the editor leaves it out of what
 * it reports (`withoutLine`). It stays on screen while the box is left, so the
 * caret is still on it when focus comes back.
 */

import { Slice, type Node as PmNode } from 'prosemirror-model';

export const CURSOR_LINE = 'daedalus:cursor-line';

/** Whether `pos` is where an empty paragraph starts. */
export function isEmptyLine(doc: PmNode, pos: number): boolean {
  if (pos < 0 || pos >= doc.content.size) return false;
  const node = doc.nodeAt(pos);
  return !!node && node.type.name === 'paragraph' && node.content.size === 0;
}

/** The document without the empty line at `pos`. */
export function withoutLine(doc: PmNode, pos: number): PmNode {
  const node = doc.nodeAt(pos)!;
  return doc.replace(pos, pos + node.nodeSize, Slice.empty);
}
