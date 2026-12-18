/**
 * A box's editor: a ProseMirror view over the shared document schema.
 *
 * This first version edits paragraphs, with the editor's own undo history
 * (Ctrl+Z / Ctrl+Shift+Z or Ctrl+Y inside the box) and the base keys; the
 * format keys, input rules, paste handling and the code, diagram and image
 * views come later. Any document the schema allows still opens and saves
 * unchanged.
 *
 * - `onChange` hears every change to the document (not selection moves).
 * - `onFocus` hears the editor gaining and losing focus.
 * - `setDoc` shows a newer copy of the document (from the server). Only the
 *   part that differs is replaced, so the caret and selection stay where
 *   they were (mapped past the change) and the box keeps its focus and its
 *   undo history; the change is not reported to `onChange` (it isn't an edit
 *   made here) and can't be undone here.
 * - `focusAt` puts the caret at a point on screen, or at the end when the
 *   point is not over text.
 */

import { baseKeymap } from 'prosemirror-commands';
import { history, redo, undo } from 'prosemirror-history';
import { keymap } from 'prosemirror-keymap';
import type { Node as PmNode } from 'prosemirror-model';
import { EditorState, Selection, TextSelection, type Plugin, type Transaction } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import 'prosemirror-view/style/prosemirror.css';
import { schema, type Asset, type DocJSON, type Id, type Settings } from '@daedalus/shared';
import type { Detection } from '../types.ts';
import type { snackbar } from '../ui/snackbar.svelte.ts';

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
}

export interface BoxEditorHandle {
  view: EditorView;
  setDoc(doc: DocJSON): void;
  focusAt(clientX: number, clientY: number): void;
  isEmpty(): boolean;
  destroy(): void;
}

/** An empty box: one empty paragraph. */
export const EMPTY_DOC: DocJSON = { type: 'doc', content: [{ type: 'paragraph' }] };

/** A document from JSON; one that the schema can't read opens as an empty box rather than failing. */
function toNode(doc: DocJSON): PmNode {
  try {
    const node = schema.nodeFromJSON(doc);
    node.check();
    return node.childCount ? node : schema.nodeFromJSON(EMPTY_DOC);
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

function plugins(): Plugin[] {
  return [
    history(),
    keymap({ 'Mod-z': undo, 'Mod-Shift-z': redo, 'Mod-y': redo }),
    keymap(baseKeymap),
  ];
}

export function createBoxEditor(opts: BoxEditorOptions): BoxEditorHandle {
  const { mount, settings, onChange, onFocus } = opts;
  const stateFor = (doc: DocJSON) => EditorState.create({ schema, doc: toNode(doc), plugins: plugins() });

  const view: EditorView = new EditorView(mount, {
    state: stateFor(opts.doc),
    attributes: {
      class: 'box-doc',
      spellcheck: settings.editor.spellcheck ? 'true' : 'false',
      'aria-label': 'Box text',
      'aria-multiline': 'true',
      role: 'textbox',
    },
    dispatchTransaction(tr) {
      const next = view.state.apply(tr);
      view.updateState(next);
      if (tr.docChanged && !tr.getMeta(REMOTE)) onChange(next.doc.toJSON() as DocJSON);
    },
    handleDOMEvents: {
      focus: () => {
        onFocus(true);
        return false;
      },
      blur: () => {
        onFocus(false);
        return false;
      },
    },
  });

  return {
    view,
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
      view.destroy();
    },
  };
}
