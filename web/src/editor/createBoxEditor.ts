/**
 * A box's editor: a ProseMirror view over the shared document schema, with
 * its own undo history, the format keys (keymap.ts), Markdown-style
 * shortcuts (inputRules.ts), paste handling (paste.ts), list commands, and
 * the drop and gap cursors. Checklist items draw a checkbox; code blocks
 * are CodeMirror editors (code/CodeBlockView.ts), exact and with spell-check
 * off, as inline code is; links open with Ctrl+click (⌘-click on a Mac).
 * Spell-check in the text follows Settings. Any document the schema allows
 * opens and saves unchanged, except that line breaks in code are LF (as
 * CodeMirror makes them).
 *
 * - `onChange` hears every change to the document (not selection moves).
 * - `onFocus` hears the box gaining and losing focus: anywhere in it counts,
 *   its code blocks and their headers included.
 * - `setDoc` shows a newer copy of the document (from the server). Only the
 *   part that differs is replaced, so the caret and selection stay where
 *   they were (mapped past the change) and the box keeps its focus and its
 *   undo history; the change is not reported to `onChange` (it isn't an edit
 *   made here) and can't be undone here.
 * - `focusAt` puts the caret at a point on screen, or at the end when the
 *   point is not over text.
 * - `listen` hears every change to the editor's state (and its focus), and
 *   Mod-k asking for the link field; the format bar uses it.
 * - `onPlainPaste` hears plain text pasted into the text (language
 *   detection hooks in there).
 */

import { dropCursor } from 'prosemirror-dropcursor';
import { gapCursor } from 'prosemirror-gapcursor';
import 'prosemirror-gapcursor/style/gapcursor.css';
import { history } from 'prosemirror-history';
import type { Mark, Node as PmNode } from 'prosemirror-model';
import { EditorState, Selection, TextSelection, type Plugin, type Transaction } from 'prosemirror-state';
import { EditorView, type MarkViewConstructor, type NodeView } from 'prosemirror-view';
import 'prosemirror-view/style/prosemirror.css';
import { schema, type Asset, type DocJSON, type Id, type Settings } from '@daedalus/shared';
import { codeArrowKeys, codeBlockView, lf, lfCodePlugin, type CodeBlockView } from '../code/CodeBlockView.ts';
import { isMac } from '../lib/keyboard.ts';
import type { Detection } from '../types.ts';
import type { snackbar } from '../ui/snackbar.svelte.ts';
import { safeHref } from './commands.ts';
import { buildInputRules } from './inputRules.ts';
import { buildKeymap } from './keymap.ts';
import { pastePlugin } from './paste.ts';

/** What an editor can ask of the app: uploads, the diagram editor, language detection, the snackbar. */
export interface EditorServices {
  uploadImage(file: File): Promise<Asset>;
  /** Open the diagram editor on a diagram (null: a new one); `insert` puts a newly made one in the box. */
  openDiagram(id: Id | null, insert: (id: Id) => void): void;
  detect(text: string): Promise<Detection>;
  snackbar: typeof snackbar;
}

export interface BoxEditorOptions {
  mount: HTMLElement;
  doc: DocJSON;
  settings: Settings;
  services: EditorServices;
  onChange(doc: DocJSON): void;
  onFocus(focused: boolean): void;
  /** Plain text pasted into the text (not a code block): the text exactly, and the range it went into. */
  onPlainPaste?(text: string, from: number, to: number): void;
}

/** What `listen` hears: a new state (an edit or a selection move), focus coming or going, Mod-k. */
export type EditorEvent = 'update' | 'focus' | 'blur' | 'link';

export interface BoxEditorHandle {
  view: EditorView;
  setDoc(doc: DocJSON): void;
  /** Settings that changed while the box is open (spell-check; line numbers, indent width and font size in code). */
  setSettings(settings: Settings): void;
  focusAt(clientX: number, clientY: number): void;
  isEmpty(): boolean;
  listen(fn: (event: EditorEvent) => void): () => void;
  destroy(): void;
}

/** An empty box: one empty paragraph. */
export const EMPTY_DOC: DocJSON = { type: 'doc', content: [{ type: 'paragraph' }] };

/** Code blocks with LF line breaks, as CodeMirror shows them (a stored CRLF opens as LF). */
function lfCode(doc: PmNode): PmNode {
  let fixed = false;
  doc.descendants((node) => {
    if (node.type.spec.code) {
      if (node.textContent.includes('\r')) fixed = true;
      return false;
    }
    return !fixed && !node.isTextblock;
  });
  if (!fixed) return doc;
  const json = doc.toJSON() as DocJSON;
  const walk = (n: { type?: string; content?: unknown[]; text?: string }, inCode: boolean): void => {
    if (inCode && typeof n.text === 'string') n.text = lf(n.text);
    for (const c of n.content ?? []) walk(c as typeof n, inCode || n.type === 'code_block');
  };
  walk(json as never, false);
  return schema.nodeFromJSON(json);
}

/** A document from JSON; one that the schema can't read opens as an empty box rather than failing. */
function toNode(doc: DocJSON): PmNode {
  try {
    const node = schema.nodeFromJSON(doc);
    node.check();
    return node.childCount ? lfCode(node) : schema.nodeFromJSON(EMPTY_DOC);
  } catch {
    return schema.nodeFromJSON(EMPTY_DOC);
  }
}

/** A transaction that applies the server's copy, not an edit made here. */
const REMOTE = 'daedalus-remote';

/** Nothing in it: no text, and nothing but empty paragraphs. */
export function isEmptyDoc(doc: PmNode): boolean {
  let empty = true;
  doc.forEach((block) => {
    if (block.type.name !== 'paragraph' || block.content.size > 0) empty = false;
  });
  return empty;
}

/** The same as `isEmptyDoc`, for a document as JSON. */
export function docIsEmpty(doc: DocJSON): boolean {
  return (doc.content ?? []).every((block) => {
    const b = block as { type?: string; content?: unknown[] };
    return b.type === 'paragraph' && !b.content?.length;
  });
}

/**
 * A transaction that turns `state`'s document into `next` by replacing only
 * the range where they differ, so positions outside it (the caret, the
 * selection) map through unchanged; the whole document when that can't be done.
 */
function replaceDoc(state: EditorState, next: PmNode): Transaction {
  const from = state.doc;
  const start = from.content.findDiffStart(next.content);
  if (start === null) return state.tr;
  const end = from.content.findDiffEnd(next.content);
  if (end) {
    let { a: endA, b: endB } = end;
    const overlap = start - Math.min(endA, endB);
    if (overlap > 0) {
      endA += overlap;
      endB += overlap;
    }
    try {
      const tr = state.tr.replace(start, endA, next.slice(start, endB));
      if (tr.doc.eq(next)) return tr;
    } catch {
      // Not a slice that fits there: the whole document below
    }
  }
  const head = state.selection.head;
  const tr = state.tr.replaceWith(0, from.content.size, next.content);
  return tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(head, tr.doc.content.size))));
}

// ---- How nodes and marks show while editing ----

/** A checklist item: its checkbox (named by the item's text) before the text. */
class TaskItemView implements NodeView {
  dom: HTMLLIElement;
  contentDOM: HTMLDivElement;
  private box: HTMLInputElement;
  private node: PmNode;
  private static ids = 0;

  constructor(node: PmNode, view: EditorView, getPos: () => number | undefined) {
    this.node = node;
    this.dom = document.createElement('li');
    this.dom.dataset.taskItem = 'true';
    const check = document.createElement('label');
    check.className = 'task-check';
    check.contentEditable = 'false';
    this.box = document.createElement('input');
    this.box.type = 'checkbox';
    this.box.tabIndex = -1;
    this.contentDOM = document.createElement('div');
    this.contentDOM.className = 'task-text';
    this.contentDOM.id = `task-${++TaskItemView.ids}`;
    this.box.setAttribute('aria-labelledby', this.contentDOM.id);
    check.append(this.box);
    this.dom.append(check, this.contentDOM);
    // A press on the box toggles it, without moving the caret or the focus
    check.addEventListener('mousedown', (e) => e.preventDefault());
    this.box.addEventListener('change', () => {
      const pos = getPos();
      if (pos === undefined) return;
      view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { ...this.node.attrs, checked: this.box.checked }));
    });
    this.show();
  }

  private show() {
    const on = !!this.node.attrs.checked;
    this.dom.dataset.checked = String(on);
    this.box.checked = on;
  }

  update(node: PmNode) {
    if (node.type !== this.node.type) return false;
    this.node = node;
    this.show();
    return true;
  }

  stopEvent(e: Event) {
    return this.box === e.target || (e.target instanceof Node && this.box.parentNode === e.target);
  }

  ignoreMutation(m: { type: string; target: Node }) {
    return m.type === 'attributes' && (m.target === this.dom || m.target === this.box);
  }
}

/** Inline code: spell-check off. */
const inlineCodeView: MarkViewConstructor = () => {
  const dom = document.createElement('code');
  dom.setAttribute('spellcheck', 'false');
  return { dom };
};

/** A link: its address in the tooltip, with how to open it. */
const linkView: MarkViewConstructor = (mark: Mark) => {
  const dom = document.createElement('a');
  const href = safeHref(mark.attrs.href as string);
  if (href) dom.href = href;
  dom.rel = 'noopener noreferrer';
  dom.dataset.tip = mark.attrs.href as string;
  dom.dataset.tipHint = isMac() ? '⌘-click to open' : 'Ctrl+click to open';
  return { dom };
};

/** Ctrl+click (⌘-click) on a link opens it in a new tab; a plain click puts the caret there as usual. */
function openLink(view: EditorView, event: MouseEvent): boolean {
  const command = isMac() ? event.metaKey : event.ctrlKey;
  if (!command || event.button !== 0) return false;
  const a = (event.target as Element | null)?.closest?.('a');
  if (!a || !view.dom.contains(a)) return false;
  const href = safeHref(a.getAttribute('href'));
  if (!href) return false;
  event.preventDefault();
  window.open(href, '_blank', 'noopener,noreferrer');
  return true;
}

function plugins(opts: { link: () => boolean; plainPaste: (text: string, from: number, to: number) => void }): Plugin[] {
  return [
    pastePlugin({ onPlainPaste: opts.plainPaste }),
    buildInputRules(schema),
    lfCodePlugin(),
    codeArrowKeys(),
    ...buildKeymap(schema, { link: opts.link }),
    history(),
    dropCursor({ color: false, width: 2, class: 'drop-cursor' }),
    gapCursor(),
  ];
}

export function createBoxEditor(opts: BoxEditorOptions): BoxEditorHandle {
  const { mount, onChange, onFocus } = opts;
  const listeners = new Set<(event: EditorEvent) => void>();
  const emit = (event: EditorEvent) => {
    for (const fn of [...listeners]) fn(event);
  };
  // Mod-k: the link field, when something (the format bar) is there to open it
  const link = () => {
    if (!listeners.size) return false;
    emit('link');
    return true;
  };
  const plainPaste = (text: string, from: number, to: number) => opts.onPlainPaste?.(text, from, to);
  const stateFor = (doc: DocJSON) => EditorState.create({ schema, doc: toNode(doc), plugins: plugins({ link, plainPaste }) });

  let settings = opts.settings;
  let spellcheck = settings.editor.spellcheck;
  const codeViews = new Set<CodeBlockView>();
  const code = codeBlockView({
    settings: () => settings,
    detect: (text) => opts.services.detect(text),
    register: (v) => {
      codeViews.add(v);
      return () => codeViews.delete(v);
    },
  });
  const attributes = () => ({
    class: 'box-doc',
    spellcheck: spellcheck ? 'true' : 'false',
    'aria-label': 'Box text',
    'aria-multiline': 'true',
    role: 'textbox',
  });

  const view: EditorView = new EditorView(mount, {
    state: stateFor(opts.doc),
    attributes: attributes(),
    nodeViews: {
      task_item: (node, v, getPos) => new TaskItemView(node, v, getPos),
      code_block: code,
    },
    markViews: { code: inlineCodeView, link: linkView },
    dispatchTransaction(tr) {
      const next = view.state.apply(tr);
      view.updateState(next);
      if (tr.docChanged && !tr.getMeta(REMOTE)) onChange(next.doc.toJSON() as DocJSON);
      emit('update');
    },
    handleClick: (v, _pos, event) => openLink(v, event),
  });

  // Focus in the box: the text, or a code block's editor or header inside it (focus moving between them stays in)
  let focused = false;
  const focusIn = () => {
    if (focused) return;
    focused = true;
    onFocus(true);
    emit('focus');
  };
  const focusOut = (e: FocusEvent) => {
    const to = e.relatedTarget;
    if (!focused || (to instanceof Node && view.dom.contains(to))) return;
    focused = false;
    onFocus(false);
    emit('blur');
  };
  view.dom.addEventListener('focusin', focusIn);
  view.dom.addEventListener('focusout', focusOut);

  return {
    view,
    setSettings(next) {
      settings = next;
      for (const v of codeViews) v.setSettings(next);
      if (next.editor.spellcheck === spellcheck) return;
      spellcheck = next.editor.spellcheck;
      view.setProps({ attributes: attributes() });
    },
    listen(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    setDoc(doc) {
      const next = toNode(doc);
      if (next.eq(view.state.doc)) return;
      view.dispatch(replaceDoc(view.state, next).setMeta(REMOTE, true).setMeta('addToHistory', false));
    },
    focusAt(clientX, clientY) {
      let pos: number | null = null;
      try {
        pos = view.posAtCoords({ left: clientX, top: clientY })?.pos ?? null;
      } catch {
        // No layout to ask (a test DOM): the end
      }
      const { doc } = view.state;
      const selection = pos === null ? Selection.atEnd(doc) : TextSelection.near(doc.resolve(pos));
      view.dispatch(view.state.tr.setSelection(selection).scrollIntoView());
      view.focus();
    },
    isEmpty() {
      return isEmptyDoc(view.state.doc);
    },
    destroy() {
      listeners.clear();
      view.dom.removeEventListener('focusin', focusIn);
      view.dom.removeEventListener('focusout', focusOut);
      view.destroy();
    },
  };
}
