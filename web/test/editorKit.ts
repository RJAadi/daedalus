/**
 * A box editor for the editor tests, and the keyboard and clipboard as the
 * editor hears them: typed characters go through its text-input handlers
 * (where the input rules run) before they are inserted, and keys through its
 * key handlers.
 */

import { TextSelection } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { DEFAULT_SETTINGS, type DocJSON } from '@daedalus/shared';
import { DiagramIndex } from '../src/diagram/DiagramView.ts';
import { createBoxEditor, type BoxEditorOptions, type EditorServices } from '../src/editor/createBoxEditor.ts';
import { snackbar } from '../src/ui/snackbar.svelte.ts';

export const services: EditorServices = {
  uploadImage: async () => {
    throw new Error('no uploads here');
  },
  openDiagram: () => {},
  diagrams: new DiagramIndex(),
  downloadDiagram: () => {},
  importDiagram: async () => null,
  detect: async () => ({ id: 'plain', confidence: 0, by: 'none' }),
  snackbar,
};

export function editorWith(start: DocJSON, extra: Partial<BoxEditorOptions> = {}) {
  const mount = document.createElement('div');
  document.body.append(mount);
  const changes: DocJSON[] = [];
  const editor = createBoxEditor({
    mount,
    doc: start,
    settings: DEFAULT_SETTINGS,
    services,
    onChange: (d) => changes.push(d),
    onFocus: () => {},
    ...extra,
  });
  return { editor, view: editor.view, changes };
}

/** Put the caret (or a selection) at document positions. */
export function select(view: EditorView, anchor: number, head = anchor): void {
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, anchor, head)));
}

/** The caret at the very end of the document's text. */
export function caretAtEnd(view: EditorView): void {
  const end = TextSelection.atEnd(view.state.doc);
  view.dispatch(view.state.tr.setSelection(end));
}

export interface Mods {
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  metaKey?: boolean;
  code?: string;
  /** The AltGr key (Ctrl+Alt on Windows layouts that type characters with it). */
  modifierAltGraph?: boolean;
}

/** A key press, through the editor's key handlers; whether one of them took it. */
export function press(view: EditorView, key: string, mods: Mods = {}): boolean {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...mods } as KeyboardEventInit);
  return !!view.someProp('handleKeyDown', (f) => f(view, event));
}

/** Type text: each character as the keyboard would, `\n` as Enter. */
export function type(view: EditorView, text: string): void {
  for (const ch of text) {
    if (ch === '\n') {
      if (!press(view, 'Enter')) throw new Error('Enter was not handled');
      continue;
    }
    const { from, to } = view.state.selection;
    const deflt = () => view.state.tr.insertText(ch, from, to);
    const handled = view.someProp('handleTextInput', (f) => f(view, from, to, ch, deflt));
    if (!handled) view.dispatch(deflt());
  }
}

/** A paste event (jsdom has no ClipboardEvent). */
export const pasteEvent = () => new Event('paste') as ClipboardEvent;

// ---- Documents as JSON ----

type Json = Record<string, unknown>;
type Mark = { type: string; attrs?: Record<string, unknown> };

export const doc = (...content: Json[]): DocJSON => ({ type: 'doc', content });
export const text = (t: string, ...marks: Mark[]): Json => (marks.length ? { type: 'text', marks, text: t } : { type: 'text', text: t });
const inline = (content: Array<Json | string>) => content.map((c) => (typeof c === 'string' ? text(c) : c));
export const p = (...content: Array<Json | string>): Json => (content.length ? { type: 'paragraph', content: inline(content) } : { type: 'paragraph' });
export const h = (level: number, ...content: Array<Json | string>): Json =>
  content.length ? { type: 'heading', attrs: { level }, content: inline(content) } : { type: 'heading', attrs: { level } };
export const ul = (...items: Json[]): Json => ({ type: 'bullet_list', content: items });
export const ol = (order: number, ...items: Json[]): Json => ({ type: 'ordered_list', attrs: { order }, content: items });
export const li = (...content: Json[]): Json => ({ type: 'list_item', content });
export const tasks = (...items: Json[]): Json => ({ type: 'task_list', content: items });
export const task = (checked: boolean, ...content: Json[]): Json => ({ type: 'task_item', attrs: { checked }, content });
export const quote = (...content: Json[]): Json => ({ type: 'blockquote', content });
export const hr = (): Json => ({ type: 'horizontal_rule' });
export const code = (t: string, language = 'plain', languageSource: 'auto' | 'user' = 'auto'): Json => ({
  type: 'code_block',
  attrs: { language, languageSource, lineNumbers: null },
  ...(t ? { content: [{ type: 'text', text: t }] } : {}),
});

export const bold: Mark = { type: 'bold' };
export const italic: Mark = { type: 'italic' };
export const strike: Mark = { type: 'strike' };
export const underline: Mark = { type: 'underline' };
export const inlineCode: Mark = { type: 'code' };
export const link = (href: string): Mark => ({ type: 'link', attrs: { href } });
export const highlight = (color: string): Mark => ({ type: 'highlight', attrs: { color } });

/** The editor's document as JSON. */
export const json = (view: EditorView) => view.state.doc.toJSON();
