/**
 * Markdown-style shortcuts while typing in a box:
 *
 * - `# `, `## `, `### ` start a heading; `- ` or `* ` a bulleted list,
 *   `1. ` a numbered one, `[] ` or `[ ] ` a checklist, `> ` a quote, and
 *   `---` puts in a divider;
 * - `**x**` bold, `*x*` or `_x_` italic, `~~x~~` strikethrough, `` `x` ``
 *   inline code;
 * - ```` ``` ```` then Enter makes a code block (its language left to
 *   detection); ```` ```yaml ```` then Enter one in that language, as chosen;
 * - an address (http, https, mailto or www.) becomes a link at the space or
 *   Enter after it.
 *
 * None of them fire inside a code block or inline code, so code keeps
 * exactly what is typed. Backspace straight after a rule undoes it, leaving
 * the text as typed; Ctrl+Z undoes just the rule.
 */

import { closeHistory } from 'prosemirror-history';
import { InputRule, inputRules, textblockTypeInputRule, wrappingInputRule } from 'prosemirror-inputrules';
import { Fragment, type MarkType, type Schema } from 'prosemirror-model';
import { TextSelection, type Command, type EditorState, type Plugin, type Transaction } from 'prosemirror-state';
import { languageFromFence } from '@daedalus/shared';
import { safeHref } from './commands.ts';

type Handler = (state: EditorState, match: RegExpMatchArray, start: number, end: number, text: string) => Transaction | null;

/** Inline code around a range, or stored at the caret: no rule fires there. */
function inInlineCode(state: EditorState, from: number, to: number): boolean {
  const code = state.schema.marks.code;
  const { $from } = state.selection;
  if (code.isInSet(state.storedMarks ?? $from.marks())) return true;
  let found = false;
  state.doc.nodesBetween(from, to, (node) => {
    if (node.isInline && code.isInSet(node.marks)) found = true;
  });
  return found;
}

/**
 * A rule that stays out of inline code (the schema's code mark isn't one
 * ProseMirror knows to skip), and is an undo step of its own: Ctrl+Z
 * straight after it takes back the shortcut, not the typing before it.
 */
function guarded(match: RegExp, handler: Handler): InputRule {
  return new InputRule(match, (state, m, start, end, text) => {
    if (inInlineCode(state, start, end)) return null;
    const tr = handler(state, m, start, end, text);
    return tr && closeHistory(tr);
  });
}

/** The same, for one of the library's rules (its handler isn't public). */
function guard(rule: InputRule): InputRule {
  const inner = (rule as unknown as { handler: Handler; match: RegExp }).handler;
  return guarded((rule as unknown as { match: RegExp }).match, inner);
}

const DELIMS = { '**': '\\*\\*', '*': '\\*', _: '_', '~~': '~~', '`': '`' } as const;

/**
 * Text between a pair of delimiters, marked when the closing one is typed.
 * The opening one follows the start of the line, a space or punctuation (so
 * `snake_case` and `2*3*4` stay), and for all but inline code the text
 * inside neither starts nor ends with a space.
 */
function markRule(delim: keyof typeof DELIMS, type: MarkType): InputRule {
  const d = DELIMS[delim];
  const c = delim[0] === '*' ? '\\*' : delim[0];
  const not = `[^${c}\\ufffc]`;
  const inner = delim === '`' ? `${not}+` : `[^${c}\\s\\ufffc](?:${not}*[^${c}\\s\\ufffc])?`;
  const re = new RegExp(`(^|[^\\w${c}])(${d}(${inner})${d})$`);
  return guarded(re, (state, match, start, end) => {
    const [, lead, , content] = match;
    const open = start + lead.length;
    const contentEnd = open + delim.length + content.length;
    const tr = state.tr;
    // What is typed of the closing delimiter, then the opening one; the text between takes the mark
    tr.delete(contentEnd, end);
    tr.delete(open, open + delim.length);
    tr.addMark(open, open + content.length, type.create());
    tr.removeStoredMark(type);
    return tr;
  });
}

/** `---` on a line of its own: a divider, and the caret on a new line under it. */
function dividerRule(schema: Schema): InputRule {
  return guarded(/^---$/, (state, _match, start, end) => {
    const $start = state.doc.resolve(start);
    const para = $start.parent;
    if (para.type !== schema.nodes.paragraph || end !== $start.end()) return null;
    const before = $start.before();
    const after = $start.after();
    const $before = state.doc.resolve(before);
    const hr = schema.nodes.horizontal_rule.create();
    const line = schema.nodes.paragraph.create();
    if (!$before.parent.canReplace($before.index(), $before.index() + 1, Fragment.from([hr, line]))) return null;
    const tr = state.tr.replaceWith(before, after, [hr, line]);
    if (tr.doc.eq(state.doc)) return null;
    tr.setSelection(TextSelection.create(tr.doc, before + hr.nodeSize + 1));
    return tr;
  });
}

// ---- Links as they are typed ----

/** An address at the end of the text, after a space, an opening bracket or quote, or a line break (U+FFFC: see `autolink`). */
const URL_AT_END = /(?:^|[\s(<[{"'\ufffc])((?:https?:\/\/|mailto:|www\.)[^\s\ufffc]+)$/i;

/** An address without what usually follows it in a sentence: closing punctuation and an unmatched bracket. */
function trimUrl(url: string): string {
  let out = url;
  for (;;) {
    const last = out.at(-1);
    if (last && '.,;:!?\'"*_~'.includes(last)) out = out.slice(0, -1);
    else if (last && ')]}>'.includes(last)) {
      const open = { ')': '(', ']': '[', '}': '{', '>': '<' }[last]!;
      const opens = out.split(open).length - 1;
      const closes = out.split(last).length - 1;
      if (closes > opens) out = out.slice(0, -1);
      else return out;
    } else return out;
  }
}

/**
 * The link for an address that ends at `pos`, when the text before it is one
 * (and not already a link or code): the step that adds it, or null.
 */
export function autolink(state: EditorState, pos: number, tr: Transaction = state.tr): Transaction | null {
  const $pos = state.doc.resolve(pos);
  if ($pos.parent.type.spec.code || !$pos.parent.inlineContent) return null;
  const before = $pos.parent.textBetween(Math.max(0, $pos.parentOffset - 2000), $pos.parentOffset, null, '\ufffc');
  const m = URL_AT_END.exec(before);
  if (!m) return null;
  const word = trimUrl(m[1]);
  const from = pos - m[1].length;
  const to = from + word.length;
  const href = /^www\./i.test(word) ? safeHref(`https://${word}`) : safeHref(word);
  if (!href || /^(https?:\/\/|mailto:|www\.)$/i.test(word)) return null;
  const { link, code } = state.schema.marks;
  if (state.doc.rangeHasMark(from, to, link) || state.doc.rangeHasMark(from, to, code)) return null;
  return tr.addMark(from, to, link.create({ href }));
}

/** A space after an address links it. */
function autolinkRule(): InputRule {
  return guarded(/\s$/, (state, _match, start, end, text) => {
    const tr = autolink(state, start);
    return tr ? tr.insertText(text, start, end) : null;
  });
}

/** Enter after an address links it (the line then splits as usual). */
export const autolinkOnEnter: Command = (state, dispatch) => {
  const { $cursor } = state.selection as TextSelection;
  if (!$cursor) return false;
  const tr = autolink(state, $cursor.pos);
  if (!tr) return false;
  dispatch?.(tr);
  return true;
};

// ---- Code fences ----

const FENCE = /^```([^\s`]*)\s*$/;

/**
 * Enter at the end of a line that is ```` ``` ```` (optionally with a
 * language): the line becomes an empty code block with the caret in it. A
 * language the app knows is set as the user's choice; without one (or one it
 * doesn't know) detection decides.
 */
export const fenceOnEnter: Command = (state, dispatch) => {
  const { $cursor } = state.selection as TextSelection;
  if (!$cursor) return false;
  const { schema } = state;
  const para = $cursor.parent;
  if (para.type !== schema.nodes.paragraph || $cursor.parentOffset !== para.content.size) return false;
  const m = FENCE.exec(para.textContent);
  if (!m || inInlineCode(state, $cursor.start(), $cursor.pos)) return false;
  const language = m[1] ? languageFromFence(m[1]) : null;
  const block = schema.nodes.code_block.create(language ? { language, languageSource: 'user' } : { language: 'plain', languageSource: 'auto' });
  const before = $cursor.before();
  const $before = state.doc.resolve(before);
  if (!$before.parent.canReplaceWith($before.index(), $before.index() + 1, schema.nodes.code_block)) return false;
  if (dispatch) {
    const tr = state.tr.replaceWith(before, $cursor.after(), block);
    tr.setSelection(TextSelection.create(tr.doc, before + 1));
    dispatch(tr.scrollIntoView());
  }
  return true;
};

/** The input rules plugin for a box (none fire inside `code_block`). */
export function buildInputRules(schema: Schema): Plugin {
  const { nodes, marks } = schema;
  return inputRules({
    rules: [
      guard(textblockTypeInputRule(/^(#{1,3})\s$/, nodes.heading, (m) => ({ level: m[1].length }))),
      guard(wrappingInputRule(/^\s*([-*])\s$/, nodes.bullet_list)),
      guard(
        wrappingInputRule(
          /^(\d+)\.\s$/,
          nodes.ordered_list,
          (m) => ({ order: +m[1] }),
          (m, node) => node.childCount + (node.attrs.order as number) === +m[1]
        )
      ),
      guard(wrappingInputRule(/^\s*\[ ?\]\s$/, nodes.task_list)),
      guard(wrappingInputRule(/^\s*>\s$/, nodes.blockquote)),
      dividerRule(schema),
      markRule('**', marks.bold),
      markRule('~~', marks.strike),
      markRule('*', marks.italic),
      markRule('_', marks.italic),
      markRule('`', marks.code),
      autolinkRule(),
    ],
  });
}
