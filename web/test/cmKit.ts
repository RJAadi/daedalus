/**
 * The code editor for the code tests, and the keyboard and clipboard as it
 * hears them: keys go to its content as key presses (so its own handlers,
 * and anything listening further up, see them), typed text goes through its
 * input handlers (where auto-closing would hook in) before it is inserted,
 * and a paste carries the clipboard's formats.
 */

import { EditorState, type Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import type { LanguageId } from '@daedalus/shared';
import { cmExtensions } from '../src/code/cmSetup.ts';
import type { IndentInfo } from '../src/types.ts';

export interface CmOptions {
  language?: LanguageId;
  indent?: IndentInfo;
  lineNumbers?: boolean;
  fontSize?: number;
  extra?: Extension[];
}

/** A code editor holding `doc`, in the page, with the caret at `at` (the end when not given). */
export function cmView(doc: string, opts: CmOptions = {}, at?: number): EditorView {
  const parent = document.createElement('div');
  document.body.append(parent);
  const extensions = [
    ...(opts.extra ?? []),
    ...cmExtensions({
      language: opts.language ?? 'plain',
      indent: opts.indent ?? { unit: '    ' },
      lineNumbers: opts.lineNumbers ?? false,
      fontSize: opts.fontSize ?? 14,
    }),
  ];
  const view = new EditorView({ parent, state: EditorState.create({ doc, extensions, selection: { anchor: at ?? doc.length } }) });
  return view;
}

export interface Mods {
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  metaKey?: boolean;
  code?: string;
}

/** A key press on the editor's content; whether something took it (prevented the browser's default). */
export function key(view: EditorView, name: string, mods: Mods = {}): boolean {
  const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...mods });
  view.contentDOM.dispatchEvent(event);
  return event.defaultPrevented;
}

/** Type text as the keyboard would: each character through the input handlers, then inserted if none took it. */
export function typeText(view: EditorView, text: string): void {
  for (const ch of text) {
    const { from, to } = view.state.selection.main;
    const insert = () => view.state.update({ changes: { from, to, insert: ch }, selection: { anchor: from + ch.length }, userEvent: 'input.type' });
    const handled = view.state.facet(EditorView.inputHandler).some((handler) => handler(view, from, to, ch, insert));
    if (!handled) view.dispatch(insert());
  }
}

/** A clipboard holding the given formats (jsdom has no DataTransfer). */
function clipboard(data: Record<string, string>) {
  return {
    types: Object.keys(data),
    getData: (type: string) => data[type] ?? '',
    setData: () => {},
    clearData: () => {},
    files: [],
    items: [],
  };
}

/** A paste on an element, with these clipboard formats. */
export function paste(target: Element, data: Record<string, string>): Event {
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', { value: clipboard(data) });
  target.dispatchEvent(event);
  return event;
}

/** The editor showing a code block in this part of the page. */
export function cmIn(root: ParentNode, index = 0): EditorView {
  const el = root.querySelectorAll<HTMLElement>('.cm-editor')[index];
  const view = el ? EditorView.findFromDOM(el) : null;
  if (!view) throw new Error(`no code editor #${index}`);
  return view;
}
