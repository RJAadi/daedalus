/**
 * A box's editor: a ProseMirror view over the shared document schema, with
 * its own undo history, the format keys (keymap.ts), Markdown-style
 * shortcuts (inputRules.ts), paste handling (paste.ts), list commands, and
 * the drop and gap cursors. Checklist items draw a checkbox; code blocks
 * are CodeMirror editors (code/CodeBlockView.ts), exact and with spell-check
 * off, as inline code is; diagrams show their preview (diagram/DiagramView.ts)
 * and images the picture (image/ImageView.ts); links open with Ctrl+click
 * (⌘-click on a Mac). Diagram files and draw.io text dropped or pasted into
 * the text become diagrams, and image files images (incoming.ts).
 * Spell-check in the text follows Settings. Any document the schema allows
 * opens and saves unchanged, except that line breaks in code are LF (as
 * CodeMirror makes them).
 *
 * - `onChange` hears every change to the document (not selection moves).
 * - `onFocus` hears the box gaining and losing focus: anywhere in it counts,
 *   its code blocks and their headers included. A box left while it waited
 *   for something dropped or pasted into it (an upload) isn't empty
 *   (`isEmpty`); when nothing came, it hears the box lost focus once more.
 * - `setDoc` shows a newer copy of the document (from the server). Only the
 *   part that differs is replaced, so the caret and selection stay where
 *   they were (mapped past the change) and the box keeps its focus and its
 *   undo history; the change is not reported to `onChange` (it isn't an edit
 *   made here) and can't be undone here.
 * - `focusAt` puts the caret at a point on screen, or at the end when the
 *   point is not over text.
 * - `listen` hears every change to the editor's state (and its focus), and
 *   Mod-k asking for the link field; the format bar uses it.
 * - `codeBlocks` are the code blocks it shows now (find on the page marks
 *   and steps to matches in them; search/find.ts marks the text's).
 * - `insertBlock` puts a block (a code block, a diagram) where the selection
 *   is, replacing selected text: the caret goes into a code block, a diagram
 *   is selected. A selected node (a diagram) is never replaced: the block
 *   goes after it. With `focus: false` (a diagram's first save, later) the
 *   focus stays where it is and nothing is replaced; `at` puts it at that
 *   point.
 * - `onPlainPaste` hears every paste into the text that carries plain text
 *   (paste.ts): the clipboard's plain text exactly, and the range it went
 *   into.
 * - The code offer: a paste of two lines or more into the text that the
 *   language detection scores as code shows "Looks like Shell. Make it a
 *   code block?" with "Make code block", which puts the clipboard's plain
 *   text, exactly, in a code block where the paste went (the language as
 *   detected, still a guess). Nothing converts on its own. An edit inside
 *   the pasted text, undoing the paste, a newer paste or closing the box
 *   withdraws the offer; edits around it don't. A paste that brings code
 *   blocks of its own gets no offer: each block's language is detected.
 */

import { dropCursor } from 'prosemirror-dropcursor';
import { gapCursor } from 'prosemirror-gapcursor';
import 'prosemirror-gapcursor/style/gapcursor.css';
import { closeHistory, history } from 'prosemirror-history';
import type { Mark, Node as PmNode } from 'prosemirror-model';
import { EditorState, NodeSelection, Selection, TextSelection, type Plugin, type Transaction } from 'prosemirror-state';
import { EditorView, type MarkViewConstructor, type NodeView } from 'prosemirror-view';
import 'prosemirror-view/style/prosemirror.css';
import { schema, type DocJSON, type Id, type LanguageId, type Settings } from '@daedalus/shared';
import { codeArrowKeys, codeBlockView, lf, lfCodePlugin, type CodeBlockView } from '../code/CodeBlockView.ts';
import { languageLabel } from '../code/languages.ts';
import { diagramView, type DiagramIndex } from '../diagram/DiagramView.ts';
import type { DownloadFormat } from '../diagram/download.ts';
import type { LocalDraftTarget } from '../diagram/localDraft.ts';
import { imageView } from '../image/ImageView.ts';
import { isMac } from '../lib/keyboard.ts';
import type { UploadedImage } from '../image/upload.ts';
import { findPlugin } from '../search/find.ts';
import type { Detection } from '../types.ts';
import { LAYER_LEFT, within } from '../ui/layers.ts';
import type { snackbar } from '../ui/snackbar.svelte.ts';
import { safeHref } from './commands.ts';
import { CURSOR_LINE, isEmptyLine, withoutLine } from './cursorLine.ts';
import { incomingPlugin, incomingWaits, type IncomingHost } from './incoming.ts';
import { buildInputRules } from './inputRules.ts';
import { buildKeymap } from './keymap.ts';
import { pastePlugin } from './paste.ts';

/** What an editor can ask of the app: uploads, the diagram editor, language detection, the snackbar. */
export interface EditorServices {
  /** Upload an image dropped or pasted into the text (image/upload.ts): the asset and its width; it rejects once the user has been told why. */
  uploadImage(file: File): Promise<UploadedImage>;
  /**
   * Open the diagram editor on a diagram (null: a new one); `insert` puts a
   * newly made one in the box. `draftTarget`: where a new one was going, kept
   * with its draft in this browser until its first save (diagram/localDraft.ts).
   */
  openDiagram(id: Id | null, insert: (id: Id) => void, draftTarget?: LocalDraftTarget): void;
  /** The page's diagrams, for their previews. */
  diagrams: DiagramIndex;
  downloadDiagram(id: Id, format: DownloadFormat): void;
  /** A diagram made from a dropped or pasted file or draw.io text (incoming.ts). */
  importDiagram: IncomingHost['importDiagram'];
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
  insertBlock(node: PmNode, opts?: { focus?: boolean; at?: number }): void;
  codeBlocks(): Iterable<CodeBlockView>;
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

// ---- The code offer ----

/** The fewest lines a paste needs to be offered as a code block. */
const OFFER_LINES = 2;

/** How many lines text has (a line break at its very end doesn't start another). */
const lineCount = (text: string) => text.replace(/(\r\n|\r|\n)$/, '').split(/\r\n|\r|\n/).length;

/** A paste that may become a code block: the clipboard's plain text, where it went, and its snackbar once shown. */
interface Offer {
  /** Which paste it is (kept as the range moves with edits around it). */
  id: number;
  text: string;
  from: number;
  to: number;
  snack: number | null;
}

/** The pasted range after a change, or null when the change touched the pasted text. */
function mapOffer(offer: Offer, tr: Transaction): Offer | null {
  let { from, to } = offer;
  for (const map of tr.mapping.maps) {
    let touched = false;
    map.forEach((start, end) => {
      if (start < to && end > from) touched = true;
    });
    if (touched) return null;
    from = map.map(from, 1);
    to = map.map(to, -1);
  }
  return from < to ? { ...offer, from, to } : null;
}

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

function plugins(opts: { link: () => boolean; plainPaste: (text: string, from: number, to: number) => void; incoming: IncomingHost }): Plugin[] {
  return [
    incomingPlugin(opts.incoming),
    pastePlugin({ onPlainPaste: opts.plainPaste }),
    buildInputRules(schema),
    lfCodePlugin(),
    codeArrowKeys(),
    ...buildKeymap(schema, { link: opts.link }),
    history(),
    dropCursor({ color: false, width: 2, class: 'drop-cursor' }),
    gapCursor(),
    findPlugin(),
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
  const plainPaste = (text: string, from: number, to: number) => {
    opts.onPlainPaste?.(text, from, to);
    pasted(text, from, to);
  };
  const incoming: IncomingHost = {
    importDiagram: (source) => opts.services.importDiagram(source),
    uploadImage: (file) => opts.services.uploadImage(file),
    // Left while it waited, and nothing came: the page hears it was left empty (an empty box goes)
    settled: () => {
      if (!focused && !destroyed && isEmptyDoc(view.state.doc) && !incomingWaits(view.state)) onFocus(false);
    },
  };
  const stateFor = (doc: DocJSON) => EditorState.create({ schema, doc: toNode(doc), plugins: plugins({ link, plainPaste, incoming }) });

  let settings = opts.settings;
  let spellcheck = settings.editor.spellcheck;
  const codeViews = new Set<CodeBlockView>();
  const code = codeBlockView({
    settings: () => settings,
    detect: (text) => opts.services.detect(text),
    notify: (message) => void opts.services.snackbar.show({ text: message }),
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
      diagram: diagramView({
        index: opts.services.diagrams,
        edit: (id) => opts.services.openDiagram(id, () => {}),
        download: (id, format) => opts.services.downloadDiagram(id, format),
      }),
      image: imageView,
    },
    markViews: { code: inlineCodeView, link: linkView },
    dispatchTransaction(tr) {
      const next = view.state.apply(tr);
      if (offer && tr.docChanged) {
        const kept = mapOffer(offer, tr);
        if (kept) offer = kept;
        else withdraw();
      }
      // The caret's own line (cursorLine.ts): followed through the change, and let go once typed in
      const made = tr.getMeta(CURSOR_LINE) as number | undefined;
      if (made !== undefined) cursorLine = made;
      else if (cursorLine !== null && tr.docChanged) cursorLine = tr.mapping.map(cursorLine, 1);
      if (cursorLine !== null && !isEmptyLine(next.doc, cursorLine)) cursorLine = null;
      view.updateState(next);
      if (tr.docChanged && !tr.getMeta(REMOTE) && made === undefined) onChange(saved(next.doc));
      emit('update');
    },
    handleClick: (v, _pos, event) => openLink(v, event),
  });

  // ---- The caret's line (cursorLine.ts) ----

  let cursorLine: number | null = null;
  /** The document as it is saved: without the caret's line while it is empty. */
  const saved = (doc: PmNode): DocJSON => (cursorLine === null ? doc : withoutLine(doc, cursorLine)).toJSON() as DocJSON;
  /** Left with its line still empty: the line goes (the document is as saved again, so nothing is reported). */
  function dropCursorLine() {
    if (cursorLine === null || destroyed || !isEmptyLine(view.state.doc, cursorLine)) return;
    const at = cursorLine;
    cursorLine = null;
    view.dispatch(view.state.tr.delete(at, at + view.state.doc.nodeAt(at)!.nodeSize).setMeta(REMOTE, true).setMeta('addToHistory', false));
  }

  // ---- The code offer ----

  let offer: Offer | null = null;
  let offers = 0;
  let destroyed = false;

  function withdraw() {
    if (offer?.snack != null) opts.services.snackbar.dismiss(offer.snack);
    offer = null;
  }

  /** A paste went into the text: code blocks it brought find their language; other text that looks like code is offered as one. */
  function pasted(text: string, from: number, to: number) {
    withdraw();
    const blocks = [...codeViews].filter((v) => {
      const pos = v.position;
      return pos !== undefined && pos >= from && pos < to;
    });
    if (blocks.length) {
      for (const block of blocks) void block.detectFromPaste();
      return;
    }
    if (lineCount(text) < OFFER_LINES) return;
    const id = ++offers;
    offer = { id, text, from, to, snack: null };
    opts.services.detect(text).then(
      (found) => {
        // Not withdrawn or replaced while detection answered
        if (destroyed || offer?.id !== id) return;
        if (found.id === 'plain') {
          offer = null;
          return;
        }
        offer.snack = opts.services.snackbar.show({
          text: `Looks like ${languageLabel(found.id)}. Make it a code block?`,
          action: { label: 'Make code block', run: () => takeOffer(id, found.id) },
        });
      },
      (error: unknown) => console.warn('Language detection failed', error)
    );
  }

  /** "Make code block": the pasted range becomes a code block holding the clipboard's plain text. */
  function takeOffer(id: number, language: LanguageId) {
    const taken = offer;
    if (destroyed || taken?.id !== id) return;
    offer = null;
    const block = schema.nodes.code_block.create({ language, languageSource: 'auto', lineNumbers: null }, schema.text(lf(taken.text)));
    // Its own undo step, however soon after the paste it is taken
    view.dispatch(closeHistory(view.state.tr).replaceRangeWith(taken.from, taken.to, block).scrollIntoView());
    view.focus();
  }

  // Focus in the box: the text, or a code block's editor or header inside it, or a menu opened from inside it (a
  // code block's language menu, rendered at the end of the page: ui/layers.ts); focus moving between them stays in
  let focused = false;
  const focusIn = () => {
    if (focused) return;
    focused = true;
    onFocus(true);
    emit('focus');
  };
  const blur = () => {
    if (!focused || destroyed) return;
    dropCursorLine();
    focused = false;
    onFocus(false);
    emit('blur');
  };
  const focusOut = (e: FocusEvent) => {
    if (focused && !within(view.dom, e.relatedTarget)) blur();
  };
  // Focus left a menu of the box's, or the menu went: out of the box unless focus came back into it. Where it
  // went isn't known yet (a press elsewhere puts it there next): asked once that is done
  let leftTimer: ReturnType<typeof setTimeout> | undefined;
  const layerLeft = (e: Event) => {
    const to = (e as CustomEvent<EventTarget | null>).detail;
    if (to) {
      if (!within(view.dom, to)) blur();
      return;
    }
    clearTimeout(leftTimer);
    leftTimer = setTimeout(() => {
      if (!within(view.dom, document.activeElement)) blur();
    });
  };
  view.dom.addEventListener('focusin', focusIn);
  view.dom.addEventListener('focusout', focusOut);
  view.dom.addEventListener(LAYER_LEFT, layerLeft);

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
      // The copy saved from here, without the caret's empty line: nothing to show
      if (cursorLine !== null && next.eq(withoutLine(view.state.doc, cursorLine))) return;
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
    insertBlock(node, { focus = true, at } = {}) {
      const { selection, doc } = view.state;
      // Nothing is replaced but a text selection by an insert made now: a selected node (a diagram)
      // stays and the block goes after it; an insert made later never takes what was selected meanwhile
      const keep = at !== undefined || selection instanceof NodeSelection || !focus;
      const pos = at !== undefined ? Math.max(0, Math.min(at, doc.content.size)) : selection.to;
      const tr = keep ? view.state.tr.replaceRangeWith(pos, pos, node) : view.state.tr.replaceSelectionWith(node, false);
      // The node as it went in (the very same object): the caret at its end, or the node selected
      let put = -1;
      tr.doc.descendants((n, p) => {
        if (n === node) put = p;
        return put < 0;
      });
      if (put >= 0) tr.setSelection(node.isTextblock ? TextSelection.create(tr.doc, put + 1 + node.content.size) : NodeSelection.create(tr.doc, put));
      view.dispatch(tr.scrollIntoView());
      if (focus) view.focus();
    },
    codeBlocks: () => codeViews,
    isEmpty() {
      // Waiting for something pasted or dropped into it (an upload): not empty yet
      return isEmptyDoc(view.state.doc) && !incomingWaits(view.state);
    },
    destroy() {
      destroyed = true;
      withdraw();
      listeners.clear();
      clearTimeout(leftTimer);
      view.dom.removeEventListener('focusin', focusIn);
      view.dom.removeEventListener('focusout', focusOut);
      view.dom.removeEventListener(LAYER_LEFT, layerLeft);
      view.destroy();
    },
  };
}
