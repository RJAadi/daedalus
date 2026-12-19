/**
 * A code block in a box, edited with CodeMirror inside the box's ProseMirror
 * document (after the prosemirror.net "Embedded code editor" example).
 *
 * - Changes go both ways: what is typed or pasted in CodeMirror becomes a
 *   ProseMirror change (one undo history for the box), and a change to the
 *   node from ProseMirror (undo, a newer copy from the server) goes into
 *   CodeMirror as the smallest replacement, so its caret keeps its place in
 *   the text and nothing is reported as an edit made here.
 * - CodeMirror owns every key inside the block (Enter, Tab and Shift-Tab
 *   included, also in a list item), except these: the arrows at the block's
 *   edges and Mod-Enter leave it (ArrowDown on the last line of a box's last
 *   block makes a line of text to type on), Mod-z and Mod-Shift-z (Mod-y)
 *   are the box's undo and redo, and Backspace in an empty block turns it
 *   back into a paragraph. The app's chords pass through.
 * - The header names the language, with the block's menu, and Copy
 *   (CodeHeader; copy.ts puts the text on the clipboard).
 * - While the language is a guess (`languageSource: 'auto'`), detection
 *   names it again 300 ms after a paste into the block, and when a paste
 *   into the text brings the block in (the box asks, `detectFromPaste`). A
 *   language the user picked is never changed; nor is one picked while
 *   detection was still answering. Only the latest detection's answer
 *   counts: an earlier one that answers late is dropped.
 * - A block starts as a plain `<pre>` of its text and becomes a CodeMirror
 *   editor once it comes within 600 px of the visible part of the page, or
 *   the caret or focus goes into it. It stays an editor after that.
 * - Line numbers: the block's own setting, else Settings; the indent unit
 *   comes from the block's text (indent.ts); the font size from Settings.
 * - Files dropped on the block go to the box (editor/incoming.ts puts an
 *   image or diagram after the block), never into the code as text.
 * - Find on the page (search/find.ts) shows its matches here through the
 *   editor's search query (`setFind`, kept for a preview until it becomes an
 *   editor), and steps to one with `revealMatch`: the block becomes an
 *   editor first if it is still a preview, then selects the match and
 *   scrolls it into view without taking focus. Neither changes the text.
 */

import { EditorSelection, EditorState, Prec, type Extension, type TransactionSpec } from '@codemirror/state';
import { EditorView, keymap, type KeyBinding, type ViewUpdate } from '@codemirror/view';
import { redo, undo } from 'prosemirror-history';
import { keymap as pmKeymap } from 'prosemirror-keymap';
import type { Node as PmNode, Schema } from 'prosemirror-model';
import { Plugin, Selection, TextSelection, type Command } from 'prosemirror-state';
import type { EditorView as PmView, NodeView } from 'prosemirror-view';
import { mount, unmount } from 'svelte';
import type { LanguageId, Settings } from '@daedalus/shared';
import { filesOf, insertFiles } from '../editor/incoming.ts';
import type { Detection, IndentInfo } from '../types.ts';
import { codeFindEffects, type CodeRange } from '../search/find.ts';
import { CURSOR_LINE } from '../editor/cursorLine.ts';
import { cmExtensions, lineHeightFor, reconfigure } from './cmSetup.ts';
import CodeHeader, { CodeHeaderState } from './CodeHeader.svelte';
import { copyCode } from './copy.ts';
import { detectIndent } from './indent.ts';
import { languageLabel, loadedLanguage, loadLanguage, looksLikeHtml } from './languages.ts';

/** What a code block needs from its box. */
export interface CodeBlockHost {
  /** The settings now (line numbers by default, indent width, code font size). */
  settings(): Settings;
  detect(text: string): Promise<Detection>;
  /** Tell the user something went wrong (the snackbar). */
  notify(message: string): void;
  /** Called with each code block the box shows; the function it returns lets it go. */
  register(view: CodeBlockView): () => void;
}

/** How far outside the visible page a block becomes an editor. */
const NEAR = '600px';

/** How soon after a change the indent unit is read again (Tab reads it at once). */
const INDENT_DELAY = 250;

/** How long after the last paste into a block its language is detected. */
const DETECT_DELAY = 300;

type LanguageAttrs = { language: LanguageId; languageSource: 'auto' | 'user' };

// ---- Becoming an editor when near the visible page ----

/** One observer per scrolling area (and one for the window). */
const observers = new WeakMap<Element, IntersectionObserver>();
let windowObserver: IntersectionObserver | null = null;
const onNear = new WeakMap<Element, () => void>();

function observerFor(root: Element | null): IntersectionObserver {
  const known = root ? observers.get(root) : windowObserver;
  if (known) return known;
  const made = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) if (entry.isIntersecting) onNear.get(entry.target)?.();
    },
    { root, rootMargin: NEAR }
  );
  if (root) observers.set(root, made);
  else windowObserver = made;
  return made;
}

/** The nearest scrolling area around an element, or null for the window. */
function scrollParent(el: Element): Element | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const style = getComputedStyle(p);
    if (/(auto|scroll|overlay)/.test(`${style.overflowX} ${style.overflowY}`)) return p;
  }
  return null;
}

// ---- Line breaks ----

/** CodeMirror's one change to text: CRLF and CR as LF. */
export const lf = (text: string): string => (text.includes('\r') ? text.replace(/\r\n?/g, '\n') : text);

/**
 * Text that reaches a code block other than through CodeMirror (a command,
 * a paste ProseMirror handled) gets the same line breaks CodeMirror gives
 * it, so the block's positions and CodeMirror's always line up.
 */
export function lfCodePlugin(): Plugin {
  return new Plugin({
    appendTransaction(trs, _old, state) {
      // Where the transactions put new content, in the final document
      const ranges: [number, number][] = [];
      trs.forEach((tr, k) => {
        tr.mapping.maps.forEach((map, i) => {
          map.forEach((_a, _b, start, end) => {
            const rest = tr.mapping.slice(i + 1);
            let from = rest.map(start, -1);
            let to = rest.map(end, 1);
            for (const later of trs.slice(k + 1)) {
              from = later.mapping.map(from, -1);
              to = later.mapping.map(to, 1);
            }
            ranges.push([from, to]);
          });
        });
      });
      const size = state.doc.content.size;
      const blocks = new Map<number, PmNode>();
      for (const [from, to] of ranges) {
        const a = Math.max(0, Math.min(from, size));
        const b = Math.max(a, Math.min(to, size));
        if (!state.doc.textBetween(a, b, '', '').includes('\r')) continue;
        state.doc.nodesBetween(a, b, (node, pos) => {
          if (node.type.spec.code) {
            if (node.textContent.includes('\r')) blocks.set(pos, node);
            return false;
          }
          return !node.isTextblock;
        });
      }
      if (!blocks.size) return null;
      const tr = state.tr;
      for (const [pos, node] of [...blocks].sort((x, y) => y[0] - x[0])) {
        tr.replaceWith(pos + 1, pos + 1 + node.content.size, state.schema.text(lf(node.textContent)));
      }
      return tr;
    },
  });
}

// ---- Arrows from the text into a block ----

function arrowInto(dir: 'left' | 'right' | 'up' | 'down'): Command {
  return (state, dispatch, view) => {
    const { $head, empty } = state.selection;
    if (!empty || !view || $head.depth === 0 || !view.endOfTextblock(dir)) return false;
    const side = dir === 'left' || dir === 'up' ? -1 : 1;
    const next = Selection.near(state.doc.resolve(side > 0 ? $head.after() : $head.before()), side);
    if (!next.$head.parent.type.spec.code) return false;
    dispatch?.(state.tr.setSelection(next));
    return true;
  };
}

/** The arrows that step from the text into a code block above or below. */
export function codeArrowKeys(): Plugin {
  return pmKeymap({
    ArrowLeft: arrowInto('left'),
    ArrowRight: arrowInto('right'),
    ArrowUp: arrowInto('up'),
    ArrowDown: arrowInto('down'),
  });
}

/** Put an empty paragraph where a block was, with the caret in it. */
function toParagraph(view: PmView, pos: number, node: PmNode): void {
  const schema: Schema = view.state.schema;
  const tr = view.state.tr.replaceWith(pos, pos + node.nodeSize, schema.nodes.paragraph.create());
  tr.setSelection(TextSelection.create(tr.doc, pos + 1));
  view.dispatch(tr.scrollIntoView());
  view.focus();
}

// ---- The view ----

export class CodeBlockView implements NodeView {
  dom: HTMLElement;
  private node: PmNode;
  private readonly view: PmView;
  private readonly getPos: () => number | undefined;
  private readonly host: CodeBlockHost;
  private readonly body: HTMLElement;
  private readonly header = new CodeHeaderState();
  private headerApp: ReturnType<typeof mount> | null;
  private cm: EditorView | null = null;
  private pre: HTMLElement | null = null;
  /** Applying a change that came from ProseMirror (or sending one to it): not to be sent back. */
  private updating = false;
  private language = '';
  private lines: boolean;
  private fontSize: number;
  private indent: IndentInfo = { unit: '    ' };
  private indentTimer: ReturnType<typeof setTimeout> | null = null;
  private detectTimer: ReturnType<typeof setTimeout> | null = null;
  /** Counts detections asked, and languages the user picked: only an answer to the latest ask is applied. */
  private detection = 0;
  private stopWatching: (() => void) | null = null;
  private readonly unregister: () => void;
  private destroyed = false;
  /** Find on the page: the pattern shown here and its current match in this block (shown once it is an editor). */
  private find: { pattern: string | null; current: CodeRange | null } = { pattern: null, current: null };

  constructor(node: PmNode, view: PmView, getPos: () => number | undefined, host: CodeBlockHost) {
    this.node = node;
    this.view = view;
    this.getPos = getPos;
    this.host = host;
    const settings = host.settings();
    this.lines = this.lineNumbersFor(settings);
    this.fontSize = settings.page.codeFontSize;

    this.dom = document.createElement('div');
    this.dom.className = 'code-block';
    this.dom.setAttribute('spellcheck', 'false');
    this.body = document.createElement('div');
    this.body.className = 'cb-body';
    this.dom.append(this.body);
    this.showAttrs();
    this.headerApp = mount(CodeHeader, {
      target: this.dom,
      anchor: this.body,
      props: {
        state: this.header,
        actions: {
          pick: (id: LanguageId) => this.setAttrs({ language: id, languageSource: 'user' }),
          detect: () => void this.detectAgain(),
          toggleLineNumbers: () => this.setAttrs({ lineNumbers: !this.lines }),
          remove: () => this.remove(),
          copy: () => this.copy(),
        },
      },
    });

    // Focus anywhere in the block (its header, say) brings up the editor
    this.dom.addEventListener('focusin', () => this.mountEditor());
    // Files dropped on it go into the box after it, never into the code as text (before CodeMirror sees them)
    this.dom.addEventListener('drop', (e) => this.dropped(e), true);
    this.unregister = host.register(this);

    if (typeof IntersectionObserver === 'undefined') {
      this.mountEditor();
    } else {
      this.showPre();
      // Watched once it is on the page (ProseMirror puts it there right after this)
      queueMicrotask(() => this.watch());
    }
  }

  // ---- Showing ----

  private lineNumbersFor(settings: Settings): boolean {
    const own = this.node.attrs.lineNumbers as boolean | null;
    return own ?? settings.editor.lineNumbers;
  }

  /** The attributes as the header and the block's data attributes show them. */
  private showAttrs() {
    const { language, languageSource } = this.node.attrs as { language: LanguageId; languageSource: 'auto' | 'user' };
    this.dom.dataset.language = language;
    this.dom.dataset.languageSource = languageSource;
    this.dom.style.setProperty('--code-size', `${this.fontSize}px`);
    this.dom.style.setProperty('--code-line', `${lineHeightFor(this.fontSize)}px`);
    this.header.language = language;
    this.header.source = languageSource;
    this.header.lineNumbers = this.lines;
  }

  private showPre() {
    const pre = document.createElement('pre');
    pre.className = 'cb-static';
    pre.setAttribute('spellcheck', 'false');
    const code = document.createElement('code');
    code.textContent = this.node.textContent;
    pre.append(code);
    this.pre = pre;
    this.body.replaceChildren(pre);
  }

  private watch() {
    if (this.cm || this.destroyed) return;
    const observer = observerFor(scrollParent(this.dom));
    onNear.set(this.dom, () => this.mountEditor());
    observer.observe(this.dom);
    this.stopWatching = () => {
      observer.unobserve(this.dom);
      onNear.delete(this.dom);
    };
  }

  /** The block as a CodeMirror editor, from now on. */
  private mountEditor() {
    if (this.cm || this.destroyed) return;
    this.stopWatching?.();
    this.stopWatching = null;
    const text = this.node.textContent;
    const language = this.node.attrs.language as LanguageId;
    this.indent = detectIndent(text, language, this.host.settings().editor.indentWidth);
    const extensions: Extension[] = [
      Prec.highest(keymap.of(this.keys())),
      ...cmExtensions({ language, indent: this.indent, lineNumbers: this.lines, fontSize: this.fontSize }),
      EditorView.contentAttributes.of({ 'aria-label': 'Code' }),
      EditorView.updateListener.of((update) => {
        this.forward(update);
        if (update.transactions.some((tr) => tr.isUserEvent('input.paste'))) this.detectSoon();
      }),
    ];
    this.cm = new EditorView({ state: EditorState.create({ doc: text, extensions }) });
    if (this.find.pattern) this.dispatchQuiet({ effects: codeFindEffects(this.find.pattern, this.find.current) });
    this.pre = null;
    this.body.replaceChildren(this.cm.dom);
    this.language = loadedLanguage(language) ? language : '';
    this.applyLanguage();
  }

  /** A change to the editor made here that isn't the user's: not sent to the box. */
  private dispatchQuiet(spec: TransactionSpec) {
    this.updating = true;
    try {
      this.cm?.dispatch(spec);
    } finally {
      this.updating = false;
    }
  }

  // ---- Find on the page ----

  /** The find bar's pattern (null: none) and its current match here, in the block's own offsets (null: elsewhere). */
  setFind(pattern: string | null, current: CodeRange | null): void {
    const was = this.find;
    if (was.pattern === pattern && was.current?.from === current?.from && was.current?.to === current?.to) return;
    this.find = { pattern, current };
    this.dispatchQuiet({ effects: codeFindEffects(pattern, current) });
  }

  /** Find stepped to a match here: an editor now if it was a preview, the match selected and in view, the focus left where it is. */
  revealMatch(from: number, to: number): void {
    this.mountEditor();
    const cm = this.cm;
    if (!cm) return;
    const length = cm.state.doc.length;
    const anchor = Math.min(from, length);
    const head = Math.min(to, length);
    const effects = EditorView.scrollIntoView(EditorSelection.range(anchor, head), { y: 'center', x: 'nearest', xMargin: 64 });
    this.dispatchQuiet({ selection: { anchor, head }, effects });
  }

  /** The language's highlighting, once it is loaded (XML that looks like HTML gets the HTML mode). */
  private applyLanguage() {
    const cm = this.cm;
    if (!cm) return;
    const id = this.node.attrs.language as LanguageId;
    const sample = id === 'xml' ? this.node.textBetween(0, Math.min(this.node.content.size, 2000)) : undefined;
    const key = id === 'xml' && sample !== undefined && looksLikeHtml(sample) ? 'html' : id;
    if (key === this.language) return;
    const ready = loadedLanguage(id, sample);
    const apply = (ext: Extension) => {
      if (this.cm !== cm || this.node.attrs.language !== id) return;
      this.language = key;
      cm.dispatch({ effects: reconfigure.language(ext) });
    };
    // Not loaded (offline mid-deploy, say): the code stays plain, and the snackbar says so. The browser keeps a
    // module that failed as failed until the page loads again, so the reload is what fetches it again.
    const failed = () => {
      if (this.destroyed || this.cm !== cm || this.node.attrs.language !== id) return;
      this.host.notify(`Couldn’t load ${languageLabel(id)} highlighting. Reload the page to try again.`);
    };
    if (ready) apply(ready);
    else void loadLanguage(id, sample).then(apply, failed);
  }

  // ---- CodeMirror → ProseMirror ----

  private forward(update: ViewUpdate) {
    if (this.updating) return;
    const cm = update.view;
    const focused = cm.hasFocus;
    if (!update.docChanged && !(focused && (update.selectionSet || update.focusChanged))) return;
    const pos = this.getPos();
    if (pos === undefined) return;
    const start = pos + 1;
    const { main } = update.state.selection;
    const pmSel = this.view.state.selection;
    if (!update.docChanged && pmSel.anchor === start + main.anchor && pmSel.head === start + main.head) return;

    const tr = this.view.state.tr;
    const { schema } = this.view.state;
    let offset = start;
    update.changes.iterChanges((fromA, toA, fromB, toB, inserted) => {
      if (inserted.length) tr.replaceWith(offset + fromA, offset + toA, schema.text(inserted.toString()));
      else tr.delete(offset + fromA, offset + toA);
      offset += toB - fromB - (toA - fromA);
    });
    if (focused) tr.setSelection(TextSelection.create(tr.doc, start + main.anchor, start + main.head));
    this.updating = true;
    try {
      this.view.dispatch(tr);
    } finally {
      this.updating = false;
    }
    // Something else changed the text on the way: show what the box holds
    if (this.node.content.size !== cm.state.doc.length) this.syncText();
    if (update.docChanged) this.readIndentSoon();
  }

  // ---- ProseMirror → CodeMirror ----

  update(node: PmNode): boolean {
    if (node.type !== this.node.type) return false;
    const before = this.node;
    this.node = node;
    if (before.attrs !== node.attrs) this.attrsChanged(before);
    if (!this.updating) {
      this.syncText();
      this.followSelection();
    }
    return true;
  }

  /**
   * Being typed in, the editor's caret follows the box's selection after a
   * change from the box (an undo puts it back where the undone edit was).
   * ProseMirror doesn't do this itself while the code editor has the focus.
   */
  private followSelection() {
    const cm = this.cm;
    const pos = this.getPos();
    if (!cm || !cm.hasFocus || pos === undefined) return;
    const start = pos + 1;
    const end = start + this.node.content.size;
    const { anchor, head } = this.view.state.selection;
    if (Math.min(anchor, head) < start || Math.max(anchor, head) > end) return;
    const { main } = cm.state.selection;
    if (main.anchor === anchor - start && main.head === head - start) return;
    this.updating = true;
    try {
      cm.dispatch({ selection: { anchor: anchor - start, head: head - start } });
    } finally {
      this.updating = false;
    }
  }

  /** CodeMirror shows the node's text: the smallest replacement, so its caret keeps its place. */
  private syncText() {
    const next = this.node.textContent;
    if (!this.cm) {
      const code = this.pre?.firstElementChild;
      if (code && code.textContent !== next) code.textContent = next;
      return;
    }
    const current = this.cm.state.doc.toString();
    if (next === current) return;
    let start = 0;
    let curEnd = current.length;
    let nextEnd = next.length;
    while (start < curEnd && start < nextEnd && current.charCodeAt(start) === next.charCodeAt(start)) start++;
    while (curEnd > start && nextEnd > start && current.charCodeAt(curEnd - 1) === next.charCodeAt(nextEnd - 1)) {
      curEnd--;
      nextEnd--;
    }
    this.updating = true;
    try {
      this.cm.dispatch({ changes: { from: start, to: curEnd, insert: next.slice(start, nextEnd) } });
    } finally {
      this.updating = false;
    }
    this.readIndentSoon();
  }

  private attrsChanged(before: PmNode) {
    // The user's language (from the menu, an undo, another tab): a detection still answering is too late
    const now = this.node.attrs as LanguageAttrs;
    if (now.languageSource === 'user' && (before.attrs.languageSource !== 'user' || before.attrs.language !== now.language)) this.detection++;
    const lines = this.lineNumbersFor(this.host.settings());
    const linesChanged = lines !== this.lines;
    this.lines = lines;
    this.showAttrs();
    if (!this.cm) return;
    if (linesChanged) this.cm.dispatch({ effects: reconfigure.lineNumbers(lines) });
    if (before.attrs.language !== this.node.attrs.language) {
      this.applyLanguage();
      this.readIndent();
    }
  }

  /** Settings changed: line numbers by default, the indent width, the code font size. */
  setSettings(settings: Settings): void {
    const lines = this.lineNumbersFor(settings);
    const size = settings.page.codeFontSize;
    const effects = [];
    if (lines !== this.lines) effects.push(reconfigure.lineNumbers(lines));
    if (size !== this.fontSize) effects.push(reconfigure.fontSize(size));
    this.lines = lines;
    this.fontSize = size;
    this.showAttrs();
    if (this.cm && effects.length) this.cm.dispatch({ effects });
    this.readIndent();
  }

  // ---- Indentation ----

  private readIndentSoon() {
    if (this.indentTimer) clearTimeout(this.indentTimer);
    this.indentTimer = setTimeout(() => this.readIndent(), INDENT_DELAY);
  }

  private readIndent() {
    if (this.indentTimer) clearTimeout(this.indentTimer);
    this.indentTimer = null;
    const cm = this.cm;
    if (!cm) return;
    const indent = detectIndent(cm.state.doc.toString(), this.node.attrs.language as LanguageId, this.host.settings().editor.indentWidth);
    if (indent.unit === this.indent.unit) return;
    this.indent = indent;
    cm.dispatch({ effects: reconfigure.indent(indent) });
  }

  // ---- Keys that belong to the box ----

  private keys(): KeyBinding[] {
    const pm = this.view;
    const readFirst = (): boolean => {
      // Tab and Shift-Tab use the unit the text has now
      if (this.indentTimer) this.readIndent();
      return false;
    };
    return [
      { key: 'ArrowUp', run: () => this.leave('line', -1) },
      { key: 'ArrowLeft', run: () => this.leave('char', -1) },
      { key: 'ArrowDown', run: () => this.leave('line', 1) },
      { key: 'ArrowRight', run: () => this.leave('char', 1) },
      { key: 'Mod-Enter', run: () => this.leave('block', 1), preventDefault: true },
      { key: 'Mod-z', run: () => undo(pm.state, pm.dispatch), preventDefault: true },
      { key: 'Mod-Shift-z', run: () => redo(pm.state, pm.dispatch), preventDefault: true },
      { key: 'Mod-y', run: () => redo(pm.state, pm.dispatch), preventDefault: true },
      { key: 'Backspace', run: () => this.backspaceEmpty() },
      { key: 'Tab', run: readFirst, shift: readFirst },
    ];
  }

  /**
   * Out of the block: by an arrow at its first or last line (or character),
   * or Mod-Enter ("block") into a new line below. ArrowDown with nothing
   * below makes that line too, so text can follow code in any box.
   */
  private leave(unit: 'line' | 'char' | 'block', dir: 1 | -1): boolean {
    const cm = this.cm;
    const pos = this.getPos();
    if (!cm || pos === undefined) return false;
    const { main } = cm.state.selection;
    if (unit !== 'block') {
      if (!main.empty) return false;
      const range = unit === 'line' ? cm.state.doc.lineAt(main.head) : main;
      if (dir < 0 ? range.from > 0 : range.to < cm.state.doc.length) return false;
    }
    const pm = this.view;
    const end = pos + this.node.nodeSize;
    if (unit !== 'block') {
      const next = Selection.near(pm.state.doc.resolve(dir < 0 ? pos : end), dir);
      if (dir < 0 ? next.to <= pos : next.from >= end) {
        pm.dispatch(pm.state.tr.setSelection(next).scrollIntoView());
        pm.focus();
        return true;
      }
      // Nothing on that side: only ArrowDown goes on, into a new line
      if (!(unit === 'line' && dir > 0)) return false;
    }
    return this.lineBelow(pos, end);
  }

  /**
   * A new empty block of the default kind (a paragraph) right after this one, with the caret in it. It is the
   * caret's line until typed in (editor/cursorLine.ts): not saved, not an undo step, gone if left empty.
   */
  private lineBelow(pos: number, end: number): boolean {
    const pm = this.view;
    const $pos = pm.state.doc.resolve(pos);
    const parent = $pos.parent;
    const index = $pos.index();
    const type = parent.contentMatchAt(index + 1).defaultType;
    if (!type || !type.isTextblock || !parent.canReplaceWith(index + 1, index + 1, type)) return false;
    const tr = pm.state.tr.insert(end, type.createAndFill()!);
    tr.setSelection(TextSelection.create(tr.doc, end + 1));
    tr.setMeta(CURSOR_LINE, end).setMeta('addToHistory', false);
    pm.dispatch(tr.scrollIntoView());
    pm.focus();
    return true;
  }

  private backspaceEmpty(): boolean {
    const pos = this.getPos();
    if (!this.cm || this.cm.state.doc.length > 0 || pos === undefined) return false;
    toParagraph(this.view, pos, this.node);
    return true;
  }

  // ---- The header's actions ----

  private setAttrs(attrs: Record<string, unknown>) {
    const pos = this.getPos();
    if (pos === undefined) return;
    this.view.dispatch(this.view.state.tr.setNodeMarkup(pos, undefined, { ...this.node.attrs, ...attrs }));
  }

  // ---- Detection ----

  private languageAttrs(): LanguageAttrs {
    const { language, languageSource } = this.node.attrs as LanguageAttrs;
    return { language, languageSource };
  }

  /**
   * The language detection's answer for the text now, or null when it is
   * no longer wanted: the block went, a later detection was asked, or the
   * user picked a language while it was answering. A detection that fails
   * rejects (quietly null when it is no longer wanted either).
   */
  private async detected(): Promise<Detection | null> {
    const ask = ++this.detection;
    const wanted = () => !this.destroyed && ask === this.detection;
    try {
      const found = await this.host.detect(this.node.textContent);
      return wanted() ? found : null;
    } catch (error) {
      if (wanted()) throw error;
      return null;
    }
  }

  /** The detected language, as a guess, unless it is the one the block has. */
  private applyDetected(found: Detection) {
    const now = this.languageAttrs();
    if (now.language === found.id && now.languageSource === 'auto') return;
    this.setAttrs({ language: found.id, languageSource: 'auto' });
  }

  /** While the language is a guess: detect it again once pasting has paused. */
  private detectSoon() {
    if (this.node.attrs.languageSource !== 'auto') return;
    if (this.detectTimer) clearTimeout(this.detectTimer);
    this.detectTimer = setTimeout(() => {
      this.detectTimer = null;
      void this.detectFromPaste();
    }, DETECT_DELAY);
  }

  /** A paste brought this text: its language, while the language is a guess (a failed detection leaves it). */
  async detectFromPaste(): Promise<void> {
    if (this.destroyed || this.node.attrs.languageSource !== 'auto') return;
    try {
      const found = await this.detected();
      if (found) this.applyDetected(found);
    } catch (error) {
      console.warn('Language detection failed', error);
    }
  }

  /** "Detect again": the language detection says, and the language is a guess again. */
  private async detectAgain() {
    try {
      const found = await this.detected();
      if (found) this.applyDetected(found);
    } catch (error) {
      console.warn('Language detection failed', error);
      if (!this.destroyed) this.host.notify('Couldn’t detect the language. Try again.');
    }
  }

  /** Copy: the block's text on the clipboard, exactly; whether it got there. */
  private async copy(): Promise<boolean> {
    try {
      await copyCode(this.node.textContent);
      return true;
    } catch (error) {
      console.warn('Copy failed', error);
      this.host.notify('Couldn’t copy the code.');
      return false;
    }
  }

  private remove() {
    const pos = this.getPos();
    if (pos === undefined) return;
    toParagraph(this.view, pos, this.node);
  }

  // ---- ProseMirror's side of the node view ----

  /** Where the block is in the box's document (undefined once it is gone). */
  get position(): number | undefined {
    return this.getPos();
  }

  setSelection(anchor: number, head: number): void {
    this.mountEditor();
    const cm = this.cm!;
    if (!cm.hasFocus) cm.focus();
    const length = cm.state.doc.length;
    const a = Math.min(anchor, length);
    const h = Math.min(head, length);
    const { main } = cm.state.selection;
    if (main.anchor === a && main.head === h) return;
    this.updating = true;
    try {
      cm.dispatch({ selection: { anchor: a, head: h }, scrollIntoView: true });
    } finally {
      this.updating = false;
    }
  }

  selectNode(): void {
    this.mountEditor();
    this.cm?.focus();
  }

  /** Files dropped on the block: into the box after it, as a drop into the text would put them. */
  private dropped(e: DragEvent) {
    const files = filesOf(e.dataTransfer);
    const pos = this.getPos();
    if (!files.length || pos === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    insertFiles(this.view, files, pos + this.node.nodeSize);
  }

  stopEvent(): boolean {
    return true;
  }

  ignoreMutation(): boolean {
    return true;
  }

  destroy(): void {
    this.destroyed = true;
    if (this.indentTimer) clearTimeout(this.indentTimer);
    if (this.detectTimer) clearTimeout(this.detectTimer);
    this.stopWatching?.();
    this.unregister();
    if (this.headerApp) void unmount(this.headerApp);
    this.headerApp = null;
    this.cm?.destroy();
    this.cm = null;
  }
}

/** A code block view for a box's editor. */
export function codeBlockView(host: CodeBlockHost) {
  return (node: PmNode, view: PmView, getPos: () => number | undefined) => new CodeBlockView(node, view, getPos, host);
}
