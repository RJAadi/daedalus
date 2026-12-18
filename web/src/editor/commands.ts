/**
 * The editing commands behind the keys and the format bar, and what the
 * format bar shows as on (the marks, block and list at the selection).
 *
 * Links: an address is normalised (trimmed, its scheme lower-cased) and then
 * has to pass the shared rule the server checks every document with
 * (http, https or mailto only) and be a well-formed URL; anything else is
 * never stored. The link field also takes a bare address (`example.com`,
 * given https://) or an email address (given mailto:).
 *
 * Code: nothing here adds marks or rules inside a code block. Turning a
 * selection into a code block keeps its text exactly, lines joined by
 * newlines.
 */

import { setBlockType, toggleMark, wrapIn } from 'prosemirror-commands';
import { Fragment, type Mark, type MarkType, type Node as PmNode, type NodeType, type ResolvedPos } from 'prosemirror-model';
import { liftListItem, wrapInList } from 'prosemirror-schema-list';
import { AllSelection, Selection, TextSelection, type Command, type EditorState } from 'prosemirror-state';
import { liftTarget } from 'prosemirror-transform';
import { hrefSchema, schema } from '@daedalus/shared';

const { nodes, marks } = schema;

/** The highlight colours the schema has, in the order the format bar offers them. */
export const HIGHLIGHT_COLORS = ['yellow', 'lightGreen', 'lightBlue', 'pink', 'peach'] as const;
export type HighlightColor = (typeof HIGHLIGHT_COLORS)[number];

export const isHighlightColor = (c: unknown): c is HighlightColor => HIGHLIGHT_COLORS.includes(c as HighlightColor);

// ---- Links ----

const SCHEME = /^([a-z][a-z0-9+.-]*):/i;
// Whitespace, control and invisible characters: never inside an address that is kept
const UNSAFE_CHARS = /[\s\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2060]/;

/**
 * An address as it may be stored: trimmed, its scheme in lower case, then
 * only when it is http, https (with a host) or mailto, as the shared rule
 * says, and parses as a URL. Otherwise null.
 */
export function safeHref(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const scheme = SCHEME.exec(trimmed);
  if (!scheme) return null;
  const href = scheme[1].toLowerCase() + trimmed.slice(scheme[1].length);
  if (UNSAFE_CHARS.test(href) || !hrefSchema.safeParse(href).success) return null;
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.protocol === 'mailto:') return href.length > 'mailto:'.length ? href : null;
  return url.hostname ? href : null;
}

/** What the link field takes: an address, a bare host and path (https), or an email address (mailto). */
export function hrefFromInput(raw: string): string | null {
  const input = raw.trim();
  if (!input) return null;
  if (SCHEME.test(input) && !/^[^:/]+\.[^:/]+:\d/.test(input)) return safeHref(input);
  if (/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(input)) return safeHref(`mailto:${input}`);
  if (/^[^\s/]+\.[^\s/]+/.test(input)) return safeHref(`https://${input}`);
  return null;
}

/** The link around a position (the text after it, else before it): its extent and address. */
function linkAround($pos: ResolvedPos): { from: number; to: number; href: string } | null {
  const mark = [$pos.nodeAfter, $pos.nodeBefore].map((n) => (n ? marks.link.isInSet(n.marks) : undefined)).find(Boolean);
  if (!mark) return null;
  const parent = $pos.parent;
  const start = $pos.start();
  const at = $pos.parentOffset;
  // The run of children carrying that link which reaches the position
  let offset = 0;
  let run = -1;
  for (let i = 0; i <= parent.childCount; i++) {
    const child = i < parent.childCount ? parent.child(i) : null;
    if (child && mark.isInSet(child.marks)) {
      if (run < 0) run = offset;
    } else if (run >= 0) {
      if (run <= at && at <= offset) return { from: start + run, to: start + offset, href: mark.attrs.href as string };
      run = -1;
    }
    if (child) offset += child.nodeSize;
  }
  return null;
}

/** The link the selection is in, or that it covers. */
export function linkAt(state: EditorState): { from: number; to: number; href: string } | null {
  const { $from, $to, empty } = state.selection;
  const found = linkAround($from);
  if (found && (empty || found.to >= $to.pos)) return found;
  if (!empty) {
    let href: string | null = null;
    state.doc.nodesBetween($from.pos, $to.pos, (node) => {
      const m = node.marks.find((mk) => mk.type === marks.link);
      if (m && href === null) href = m.attrs.href as string;
    });
    if (href !== null) return { from: $from.pos, to: $to.pos, href };
  }
  return null;
}

/**
 * Link the selection (or the link the caret is in) to an address, or remove
 * the link with null. With no selection and no link, the address goes in as
 * linked text. An address that isn't safe does nothing (false).
 */
export function setLink(raw: string | null): Command {
  return (state, dispatch) => {
    if (inCode(state)) return false;
    const href = raw === null ? null : safeHref(raw);
    if (raw !== null && !href) return false;
    const { empty, from, to } = state.selection;
    const around = linkAt(state);
    const range = empty ? around : { from, to };
    if (!dispatch) return true;
    const tr = state.tr;
    if (href === null) {
      if (!range) return false;
      tr.removeMark(range.from, range.to, marks.link);
    } else if (range) {
      tr.removeMark(range.from, range.to, marks.link).addMark(range.from, range.to, marks.link.create({ href }));
    } else {
      const stored = (state.storedMarks ?? state.selection.$from.marks()).filter((m) => m.type !== marks.link);
      tr.insert(from, schema.text(href, [...stored, marks.link.create({ href })]));
    }
    dispatch(tr.scrollIntoView());
    return true;
  };
}

// ---- Marks ----

/** A mark on at the selection: anywhere in it (so pressing its button takes it off), or stored at the caret. */
export function markActive(state: EditorState, type: MarkType): boolean {
  const { from, to, empty, $from } = state.selection;
  if (empty) return !!type.isInSet(state.storedMarks ?? $from.marks());
  return state.doc.rangeHasMark(from, to, type);
}

export const toggleBold: Command = toggleMark(marks.bold);
export const toggleItalic: Command = toggleMark(marks.italic);
export const toggleUnderline: Command = toggleMark(marks.underline);
export const toggleStrike: Command = toggleMark(marks.strike);
export const toggleCode: Command = toggleMark(marks.code);

/** The highlight colour at the selection, when there is one. */
export function highlightAt(state: EditorState): HighlightColor | null {
  const { from, to, empty, $from } = state.selection;
  let found: HighlightColor | null = null;
  const see = (ms: readonly Mark[]) => {
    const m = ms.find((mk) => mk.type === marks.highlight);
    if (m && !found) found = isHighlightColor(m.attrs.color) ? m.attrs.color : 'yellow';
  };
  if (empty) see(state.storedMarks ?? $from.marks());
  else state.doc.nodesBetween(from, to, (node) => see(node.marks));
  return found;
}

/** Highlight the selection in a colour (replacing another), or take the highlight off with null. */
export function setHighlight(color: HighlightColor | null): Command {
  return (state, dispatch) => {
    if (inCode(state)) return false;
    const { from, to, empty } = state.selection;
    if (!dispatch) return true;
    const type = marks.highlight;
    if (empty) {
      const tr = state.tr.removeStoredMark(type);
      if (color) tr.addStoredMark(type.create({ color }));
      dispatch(tr);
      return true;
    }
    const tr = state.tr.removeMark(from, to, type);
    if (color) tr.addMark(from, to, type.create({ color }));
    dispatch(tr.scrollIntoView());
    return true;
  };
}

// ---- Blocks ----

/** The selection is in a code block (at either end). */
export function inCode(state: EditorState): boolean {
  const { $from, $to } = state.selection;
  return !!($from.parent.type.spec.code || $to.parent.type.spec.code);
}

export type TextBlockKind = 'paragraph' | 1 | 2 | 3;

/** The kind of text block the selection starts in: a paragraph, a heading level, or null (code). */
export function textBlockAt(state: EditorState): TextBlockKind | null {
  const parent = state.selection.$from.parent;
  if (parent.type === nodes.heading) return parent.attrs.level as 1 | 2 | 3;
  if (parent.type === nodes.paragraph) return 'paragraph';
  return null;
}

/** Make the selected text blocks paragraphs or headings. */
export function setTextBlock(kind: TextBlockKind): Command {
  return kind === 'paragraph' ? setBlockType(nodes.paragraph) : setBlockType(nodes.heading, { level: kind });
}

export type ListKind = 'bullet_list' | 'ordered_list' | 'task_list';

const LIST_TYPES = new Set(['bullet_list', 'ordered_list', 'task_list']);

/** The innermost list the selection is in: its node, position and depth. */
function listAt(state: EditorState): { node: PmNode; pos: number; depth: number } | null {
  const { $from } = state.selection;
  for (let d = $from.depth; d > 0; d--) {
    const node = $from.node(d);
    if (LIST_TYPES.has(node.type.name)) return { node, pos: $from.before(d), depth: d };
  }
  return null;
}

/** The kind of list the selection is in, or null. */
export function listKindAt(state: EditorState): ListKind | null {
  return (listAt(state)?.node.type.name as ListKind | undefined) ?? null;
}

const itemTypeOf = (list: NodeType): NodeType => (list === nodes.task_list ? nodes.task_item : nodes.list_item);

/** The same list as another kind: its items become that kind's items (checklist items start unchecked). */
function relisted(list: PmNode, to: NodeType): PmNode {
  const itemType = itemTypeOf(to);
  const items: PmNode[] = [];
  list.forEach((item) => {
    const attrs = itemType === nodes.task_item ? { checked: item.type === nodes.task_item ? item.attrs.checked : false } : null;
    items.push(itemType.create(attrs, item.content, item.marks));
  });
  const attrs = to === nodes.ordered_list ? { order: list.type === nodes.ordered_list ? list.attrs.order : 1 } : null;
  return to.create(attrs, Fragment.fromArray(items), list.marks);
}

/**
 * A list button: in a list of this kind, the selected items leave it; in
 * another kind of list, that list becomes this kind; otherwise the selected
 * blocks become a list.
 */
export function toggleList(kind: ListKind): Command {
  const type = nodes[kind];
  return (state, dispatch) => {
    if (inCode(state)) return false;
    const list = listAt(state);
    if (list && list.node.type === type) return liftListItem(itemTypeOf(type))(state, dispatch);
    if (list) {
      if (!dispatch) return true;
      const { anchor, head } = state.selection;
      const tr = state.tr.replaceWith(list.pos, list.pos + list.node.nodeSize, relisted(list.node, type));
      tr.setSelection(TextSelection.create(tr.doc, anchor, head));
      dispatch(tr.scrollIntoView());
      return true;
    }
    return wrapInList(type, kind === 'ordered_list' ? { order: 1 } : null)(state, dispatch);
  };
}

/** The selection is inside a quote. */
export function inQuote(state: EditorState): boolean {
  const { $from } = state.selection;
  for (let d = $from.depth; d > 0; d--) if ($from.node(d).type === nodes.blockquote) return true;
  return false;
}

/** Lift the selected blocks out of the quote they are in. */
const liftOutOfQuote: Command = (state, dispatch) => {
  const { $from, $to } = state.selection;
  const range = $from.blockRange($to, (node) => node.type === nodes.blockquote);
  const target = range ? liftTarget(range) : null;
  if (!range || target === null) return false;
  if (dispatch) dispatch(state.tr.lift(range, target).scrollIntoView());
  return true;
};

/** The quote button: in a quote, out of it; otherwise into one. */
export const toggleQuote: Command = (state, dispatch) => {
  if (inCode(state)) return false;
  return inQuote(state) ? liftOutOfQuote(state, dispatch) : wrapIn(nodes.blockquote)(state, dispatch);
};

/** A checklist item at the caret: check or uncheck it. */
export const toggleTask: Command = (state, dispatch) => {
  const { $from } = state.selection;
  for (let d = $from.depth; d > 0; d--) {
    const node = $from.node(d);
    if (node.type === nodes.task_item) {
      if (dispatch) dispatch(state.tr.setNodeMarkup($from.before(d), undefined, { ...node.attrs, checked: !node.attrs.checked }));
      return true;
    }
  }
  return false;
};

/** Text of a range with lines joined by newlines; a line break is a newline too, and nothing else counts. */
export function exactText(doc: PmNode, from: number, to: number): string {
  return doc.textBetween(from, to, '\n', (leaf) => (leaf.type === nodes.hard_break ? '\n' : ''));
}

/**
 * The selection's text as a code block, exactly (Mod-Alt-c and the format
 * bar). Whole lines are replaced; part of a line splits it around the block.
 * With no selection, the line the caret is on becomes the block. A selection
 * that holds anything but text (a diagram, an image, a divider) is left as
 * it is, so nothing is lost.
 */
export const codeBlockFromSelection: Command = (state, dispatch) => {
  const sel = state.selection;
  if (!(sel instanceof TextSelection || sel instanceof AllSelection) || inCode(state)) return false;
  let from = sel instanceof AllSelection ? Selection.atStart(state.doc).from : sel.from;
  let to = sel instanceof AllSelection ? Selection.atEnd(state.doc).to : sel.to;
  const $from = state.doc.resolve(from);
  const $to = state.doc.resolve(to);
  if (!$from.parent.isTextblock || !$to.parent.isTextblock) return false;
  if (from === to) {
    from = $from.start();
    to = $from.end();
  }
  let atoms = false;
  state.doc.nodesBetween(from, to, (node) => {
    if (node.isBlock && node.isLeaf) atoms = true;
    return !atoms;
  });
  if (atoms) return false;
  const $start = state.doc.resolve(from);
  const $end = state.doc.resolve(to);
  const text = exactText(state.doc, from, to);
  const block = nodes.code_block.create({ language: 'plain', languageSource: 'auto' }, text ? schema.text(text) : null);
  // Whole lines go; a line cut part-way stays around the block
  const start = $start.parentOffset === 0 ? $start.before() : from;
  const end = $end.parentOffset === $end.parent.content.size ? $end.after() : to;
  const tr = state.tr.replaceWith(start, end, block);
  if (!tr.docChanged) return false;
  // The caret at the end of the block's text
  let at = -1;
  tr.doc.nodesBetween(tr.mapping.map(start, -1), tr.mapping.map(end, 1), (node, pos) => {
    if (at < 0 && node.type === nodes.code_block && node.textContent === text) at = pos + 1 + node.content.size;
    return at < 0;
  });
  if (at >= 0) tr.setSelection(TextSelection.create(tr.doc, at));
  if (dispatch) dispatch(tr.scrollIntoView());
  return true;
};

/**
 * At the very start of a heading, a list item or a quote, Backspace undoes
 * the block before it joins anything: the heading becomes a paragraph, the
 * item leaves its list, the paragraph leaves the quote.
 */
export const resetBlockAtStart: Command = (state, dispatch) => {
  const { $cursor } = state.selection as TextSelection;
  if (!$cursor || $cursor.parentOffset > 0) return false;
  const parent = $cursor.parent;
  if (parent.type === nodes.heading) return setBlockType(nodes.paragraph)(state, dispatch);
  if (parent.type !== nodes.paragraph || $cursor.depth < 2) return false;
  const container = $cursor.node(-1);
  if ($cursor.index(-1) !== 0) return false;
  if (container.type === nodes.list_item || container.type === nodes.task_item) return liftListItem(container.type)(state, dispatch);
  if (container.type === nodes.blockquote) return liftOutOfQuote(state, dispatch);
  return false;
};
