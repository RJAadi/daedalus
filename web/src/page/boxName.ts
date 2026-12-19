/**
 * A box's accessible name: its first line, so a screen reader tells boxes
 * apart ("Rotate the SA keys, box"). The first line of text (a heading, a
 * paragraph, a list item), up to a line break; a code block's first line
 * that isn't blank ("Code: kubectl get pods"); a picture by what it is
 * ("Diagram", "Image: ‹its name›"). Spaces are tidied and a long line is
 * cut to `BOX_NAME_MAX` characters with an ellipsis. "Empty box" when
 * there is nothing in it.
 */

import type { DocJSON } from '@daedalus/shared';

export const BOX_NAME_MAX = 60;

type Node = { type?: string; text?: string; attrs?: Record<string, unknown>; content?: Node[] };

const tidy = (text: string) => text.replace(/\s+/g, ' ').trim();

function cut(text: string): string {
  if (text.length <= BOX_NAME_MAX) return text;
  return `${text.slice(0, BOX_NAME_MAX - 1).trimEnd()}…`;
}

/** A text block's text up to its first line break. */
function lineOf(node: Node): string {
  let out = '';
  for (const child of node.content ?? []) {
    if (child.type === 'hard_break') break;
    if (child.type === 'text') out += child.text ?? '';
  }
  return tidy(out);
}

function first(nodes: Node[] | undefined): string | null {
  for (const node of nodes ?? []) {
    if (node.type === 'code_block') {
      const line = (node.content ?? []).map((c) => c.text ?? '').join('').split(/\r\n|\r|\n/).map(tidy).find(Boolean);
      if (line) return `Code: ${line}`;
      continue;
    }
    if (node.type === 'diagram') return 'Diagram';
    if (node.type === 'image') {
      const alt = tidy(String(node.attrs?.alt ?? ''));
      return alt ? `Image: ${alt}` : 'Image';
    }
    if (node.type === 'paragraph' || node.type === 'heading') {
      const line = lineOf(node);
      if (line) return line;
      continue;
    }
    const inner = first(node.content);
    if (inner) return inner;
  }
  return null;
}

export function boxName(doc: DocJSON): string {
  const name = first(doc.content as Node[] | undefined);
  return name ? cut(name) : 'Empty box';
}
