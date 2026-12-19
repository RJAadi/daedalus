import { describe, expect, it } from 'vitest';
import { undo } from 'prosemirror-history';
import { TextSelection } from 'prosemirror-state';
import { DEFAULT_SETTINGS, type DocJSON } from '@daedalus/shared';
import { DiagramIndex } from '../src/diagram/DiagramView.ts';
import { createBoxEditor, docIsEmpty, type EditorServices } from '../src/editor/createBoxEditor.ts';
import { snackbar } from '../src/ui/snackbar.svelte.ts';

const services: EditorServices = {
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

const doc = (...lines: string[]): DocJSON => ({
  type: 'doc',
  content: lines.map((text) => (text ? { type: 'paragraph', content: [{ type: 'text', text }] } : { type: 'paragraph' })),
});

function editorWith(start: DocJSON) {
  const mount = document.createElement('div');
  document.body.append(mount);
  const changes: DocJSON[] = [];
  const editor = createBoxEditor({ mount, doc: start, settings: DEFAULT_SETTINGS, services, onChange: (d) => changes.push(d), onFocus: () => {} });
  return { editor, changes };
}

/** The text just before the caret. */
const beforeCaret = (editor: ReturnType<typeof editorWith>['editor'], n: number) => {
  const { state } = editor.view;
  return state.doc.textBetween(Math.max(0, state.selection.from - n), state.selection.from);
};

describe('the box editor', () => {
  it('a newer document from the server keeps the caret and the undo history, and is not reported as an edit', () => {
    const { editor, changes } = editorWith(doc('Hello world', 'Second line'));
    const { view } = editor;
    // The caret after "Second" (the first paragraph takes 13 positions)
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 13 + 1 + 6)));
    view.dispatch(view.state.tr.insertText('!'));
    expect(changes).toHaveLength(1);

    // Another tab changed the first line
    editor.setDoc(doc('Hello there, world', 'Second! line'));
    expect(view.state.doc.child(0).textContent).toBe('Hello there, world');
    expect(beforeCaret(editor, 7)).toBe('Second!');
    expect(changes).toHaveLength(1);

    // The edit made here can still be undone; the server's change stays
    undo(view.state, view.dispatch);
    expect(view.state.doc.child(1).textContent).toBe('Second line');
    expect(view.state.doc.child(0).textContent).toBe('Hello there, world');

    // A change before the caret's paragraph moves it along; the same document changes nothing
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, view.state.doc.content.size - 1)));
    editor.setDoc(doc('Intro', 'Hello there, world', 'Second line'));
    expect(beforeCaret(editor, 4)).toBe('line');
    const same = view.state;
    editor.setDoc(doc('Intro', 'Hello there, world', 'Second line'));
    expect(view.state).toBe(same);
    editor.destroy();
  });

  it('an empty document is one with nothing but empty paragraphs', () => {
    expect(docIsEmpty(doc(''))).toBe(true);
    expect(docIsEmpty(doc('', ''))).toBe(true);
    expect(docIsEmpty({ type: 'doc' })).toBe(true);
    expect(docIsEmpty(doc('', 'x'))).toBe(false);
    expect(docIsEmpty({ type: 'doc', content: [{ type: 'horizontal_rule' }] })).toBe(false);
  });

  it('spell-check follows the setting in text, and is always off in code', () => {
    const { editor } = editorWith({
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'prose ' }, { type: 'text', marks: [{ type: 'code' }], text: 'kubectl' }] },
        { type: 'code_block', attrs: { language: 'shell', languageSource: 'user', lineNumbers: null }, content: [{ type: 'text', text: 'ls -la' }] },
      ],
    });
    const dom = editor.view.dom;
    expect(dom.getAttribute('spellcheck')).toBe('true');
    // The code block's editor (CodeMirror)
    expect(dom.querySelector('.code-block .cm-content')?.getAttribute('spellcheck')).toBe('false');
    expect(dom.querySelector('p code')?.getAttribute('spellcheck')).toBe('false');
    editor.setSettings({ ...DEFAULT_SETTINGS, editor: { ...DEFAULT_SETTINGS.editor, spellcheck: false } });
    expect(dom.getAttribute('spellcheck')).toBe('false');
    editor.setSettings(DEFAULT_SETTINGS);
    expect(dom.getAttribute('spellcheck')).toBe('true');
    editor.destroy();
  });
});
