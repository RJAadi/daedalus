/**
 * Find on the page: where what is typed in the find bar occurs in the
 * page's boxes, and how those matches show.
 *
 * - Matching is literal and case-insensitive, over text and code alike (a
 *   query such as `--output text`, `a*b` or `(` finds itself). A match never
 *   runs from one block into the next; it may run across marks (bold, a link).
 * - Matches come in page order: boxes top to bottom, then left to right, and
 *   within a box in the order of its document. Each carries its box and its
 *   range in the box's document; a code match lies inside a code block's
 *   text, which CodeMirror holds at the same offsets from the block's start.
 * - Several terms can be found at once (opening a search result marks the
 *   words that matched); where they overlap the longest wins.
 *
 * How they show: text matches as ProseMirror decorations (`findPlugin`, in
 * every box editor); code matches through the block's own CodeMirror search
 * state (`setSearchQuery`, from @codemirror/search, which is installed
 * without its panel or keys) drawn by `findHighlight`, with the current
 * match marked. Showing matches never changes a document.
 */

import { getSearchQuery, search, SearchQuery, setSearchQuery } from '@codemirror/search';
import { RangeSetBuilder, StateEffect, StateField, type Extension } from '@codemirror/state';
import { Decoration as CmDecoration, ViewPlugin, type DecorationSet as CmDecorationSet, type EditorView as CmView, type ViewUpdate } from '@codemirror/view';
import { Node as PmNode } from 'prosemirror-model';
import { Plugin, PluginKey } from 'prosemirror-state';
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view';
import { schema, type DocJSON, type Id } from '@daedalus/shared';
import type { CodeBlockView } from '../code/CodeBlockView.ts';
import type { Match } from '../types.ts';

/** A box to find in: where it sits on the page, and its document (as JSON, or the editor's own). */
export type Findable = { id: Id; x: number; y: number; doc: DocJSON | PmNode };

/** A range in a code block's own text. */
export type CodeRange = { from: number; to: number };

/** What stands in for an inline node that isn't text (a line break): it never matches typed text. */
const OBJECT = '\uFFFC';

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The pattern that finds any of `terms` literally, the longest first, so
 * where two overlap the longer one is the match; null when there is nothing
 * to find. It is a regular expression's source, valid with the `u` flag.
 */
export function findPattern(terms: readonly string[]): string | null {
  const list = [...new Set(terms.filter((t) => t.length > 0))].sort((a, b) => b.length - a.length);
  return list.length ? list.map(escape).join('|') : null;
}

/** What `q` matches in the boxes, case-insensitive, in page order. */
export function findMatches(boxes: readonly Findable[], q: string): Match[] {
  return findTerms(boxes, [q]);
}

/** What any of `terms` matches in the boxes, case-insensitive, in page order. */
export function findTerms(boxes: readonly Findable[], terms: readonly string[]): Match[] {
  const source = findPattern(terms);
  if (!source) return [];
  const re = new RegExp(source, 'giu');
  const ordered = [...boxes].sort((a, b) => a.y - b.y || a.x - b.x || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const out: Match[] = [];
  for (const box of ordered) {
    const doc = toNode(box.doc);
    if (doc) collect(box.id, doc, re, out);
  }
  return out;
}

function toNode(doc: DocJSON | PmNode): PmNode | null {
  if (doc instanceof PmNode) return doc;
  try {
    return schema.nodeFromJSON(doc);
  } catch {
    return null;
  }
}

/** Each textblock's matches: its inline content as one string, whose offsets are document positions from the block's start. */
function collect(boxId: Id, doc: PmNode, re: RegExp, out: Match[]): void {
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    const kind = node.type.spec.code ? 'code' : 'text';
    let text = '';
    node.forEach((child) => {
      text += child.isText ? child.text! : OBJECT.repeat(child.nodeSize);
    });
    const start = pos + 1;
    re.lastIndex = 0;
    for (let m = re.exec(text); m; m = re.exec(text)) {
      if (!m[0].length) {
        re.lastIndex++;
        continue;
      }
      out.push({ boxId, kind, from: start + m.index, to: start + m.index + m[0].length });
    }
    return false;
  });
}

// ---- In the text: decorations ----

const findKey = new PluginKey<DecorationSet>('daedalus-find');

/** The text's find marks, in a box editor; they follow edits until the find bar sets new ones. */
export function findPlugin(): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    key: findKey,
    state: {
      init: () => DecorationSet.empty,
      apply(tr, set) {
        const next = tr.getMeta(findKey) as DecorationSet | undefined;
        if (next) return next;
        return tr.docChanged ? set.map(tr.mapping, tr.doc) : set;
      },
    },
    props: { decorations: (state) => findKey.getState(state) },
  });
}

// ---- In code: the block's search query, and its current match ----

const setCurrent = StateEffect.define<CodeRange | null>();

const currentMatch = StateField.define<CodeRange | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(setCurrent)) return effect.value;
    if (value && tr.docChanged) return { from: tr.changes.mapPos(value.from, 1), to: tr.changes.mapPos(value.to, -1) };
    return value;
  },
});

const hitMark = CmDecoration.mark({ class: 'find-hit' });
const currentMark = CmDecoration.mark({ class: 'find-hit is-current' });

/** Marks the search query's matches in the part of the block CodeMirror draws (its own highlighter needs the panel open). */
const highlighter = ViewPlugin.fromClass(
  class {
    decorations: CmDecorationSet;

    constructor(view: CmView) {
      this.decorations = this.build(view);
    }

    update(u: ViewUpdate) {
      const changed = getSearchQuery(u.state) !== getSearchQuery(u.startState) || u.state.field(currentMatch) !== u.startState.field(currentMatch);
      if (changed || u.docChanged || u.viewportChanged) this.decorations = this.build(u.view);
    }

    build(view: CmView): CmDecorationSet {
      const query = getSearchQuery(view.state);
      if (!query.valid) return CmDecoration.none;
      const current = view.state.field(currentMatch);
      const marks = new RangeSetBuilder<CmDecoration>();
      const { from, to } = view.viewport;
      const cursor = query.getCursor(view.state, from, to);
      for (let r = cursor.next(); !r.done; r = cursor.next()) {
        const { from: a, to: b } = r.value;
        marks.add(a, b, current && current.from === a && current.to === b ? currentMark : hitMark);
      }
      return marks.finish();
    }
  },
  { decorations: (v) => v.decorations }
);

/** The find state in a code editor: the search state (no panel, no keys), the current match, and the marks. */
export function findHighlight(): Extension {
  return [search({ caseSensitive: false, regexp: true }), currentMatch, highlighter];
}

/** The effects that show a find pattern (null: none) in a code editor, and its current match there. */
export function codeFindEffects(pattern: string | null, current: CodeRange | null): StateEffect<unknown>[] {
  const query = new SearchQuery({ search: pattern ?? '', regexp: true, caseSensitive: false });
  return [setSearchQuery.of(query), setCurrent.of(current)];
}

// ---- A box's matches, shown ----

/** What find needs of a box editor: its view, and its code blocks. */
export interface FindTarget {
  view: EditorView;
  codeBlocks(): Iterable<CodeBlockView>;
}

type Block = { view: CodeBlockView; start: number; end: number };

/** The box's code blocks and where their text runs in its document. */
function blocksOf(target: FindTarget): Block[] {
  const { doc } = target.view.state;
  const out: Block[] = [];
  for (const view of target.codeBlocks()) {
    const pos = view.position;
    const node = pos === undefined ? null : doc.nodeAt(pos);
    if (pos !== undefined && node?.type.spec.code) out.push({ view, start: pos + 1, end: pos + 1 + node.content.size });
  }
  return out;
}

const inBlock = (b: Block, m: Match) => m.kind === 'code' && m.from >= b.start && m.to <= b.end;

/**
 * Show a box's matches (found in its editor's document now) with `current`
 * marked when it is one of them: the text ones as decorations, the code ones
 * through each block's search query. `pattern` null clears them. Neither
 * changes the document, nor adds to its undo history.
 */
export function showFind(target: FindTarget, pattern: string | null, matches: readonly Match[], current: Match | null): void {
  const { view } = target;
  const text = pattern ? matches.filter((m) => m.kind === 'text') : [];
  const had = findKey.getState(view.state);
  if (text.length || (had && had !== DecorationSet.empty)) {
    const decorations = text.map((m) => Decoration.inline(m.from, m.to, { class: m === current ? 'find-hit is-current' : 'find-hit' }));
    const set = decorations.length ? DecorationSet.create(view.state.doc, decorations) : DecorationSet.empty;
    view.dispatch(view.state.tr.setMeta(findKey, set).setMeta('addToHistory', false));
  }
  for (const block of blocksOf(target)) {
    const here = current && inBlock(block, current) ? { from: current.from - block.start, to: current.to - block.start } : null;
    block.view.setFind(pattern, here);
  }
}

/**
 * Step to a code match: its block becomes an editor if it was still a plain
 * preview, selects the match and scrolls it into view, focus staying where it
 * is. False when the match isn't in one of the box's code blocks.
 */
export function revealCode(target: FindTarget, match: Match): boolean {
  const block = blocksOf(target).find((b) => inBlock(b, match));
  if (!block) return false;
  block.view.revealMatch(match.from - block.start, match.to - block.start);
  return true;
}
