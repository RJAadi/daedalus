import { describe, expect, it, vi } from 'vitest';
import { undo } from 'prosemirror-history';
import { NodeSelection, TextSelection } from 'prosemirror-state';
import { DEFAULT_SETTINGS, schema, type DocJSON } from '@daedalus/shared';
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

  describe('inserting a block', () => {
    const diagramDoc: DocJSON = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Above' }] },
        { type: 'diagram', attrs: { diagramId: 'D1', displayWidth: null } },
        { type: 'paragraph', content: [{ type: 'text', text: 'Below' }] },
      ],
    };
    const types = (e: ReturnType<typeof editorWith>['editor']) => (e.view.state.doc.toJSON() as DocJSON).content!.map((n) => (n as { type: string }).type);
    const ids = (e: ReturnType<typeof editorWith>['editor']) =>
      (e.view.state.doc.toJSON() as DocJSON).content!.flatMap((n) => {
        const a = (n as { attrs?: { diagramId?: string } }).attrs;
        return a?.diagramId ? [a.diagramId] : [];
      });
    const code = () => schema.nodes.code_block.create({ language: 'plain', languageSource: 'auto', lineNumbers: null });
    const diagram = (id: string) => schema.nodes.diagram.create({ diagramId: id, displayWidth: null });
    /** The diagram node selected, as a click on it does. */
    const selectDiagram = (e: ReturnType<typeof editorWith>['editor']) => {
      let at = -1;
      e.view.state.doc.descendants((n, pos) => {
        if (n.type.name === 'diagram') at = pos;
      });
      e.view.dispatch(e.view.state.tr.setSelection(NodeSelection.create(e.view.state.doc, at)));
    };

    it('a code block with a diagram selected: the diagram stays, the block goes after it', () => {
      const { editor } = editorWith(diagramDoc);
      selectDiagram(editor);
      editor.insertBlock(code());
      expect(types(editor)).toEqual(['paragraph', 'diagram', 'code_block', 'paragraph']);
      expect(ids(editor)).toEqual(['D1']);
      editor.destroy();
    });

    it('a diagram with a diagram selected (its first save, later): both, the new one after', () => {
      const { editor } = editorWith(diagramDoc);
      selectDiagram(editor);
      editor.insertBlock(diagram('D2'), { focus: false });
      expect(ids(editor)).toEqual(['D1', 'D2']);
      editor.destroy();
    });

    it('later (focus: false), text selected meanwhile stays; at a given point, nothing is replaced', () => {
      const { editor } = editorWith(doc('Keep this text'));
      const { state } = editor.view;
      editor.view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, 1, 10)));
      editor.insertBlock(diagram('D2'), { focus: false });
      expect(editor.view.state.doc.textContent).toBe('Keep this text');
      expect(ids(editor)).toEqual(['D2']);

      // At a point before the diagram that is there: it goes in before, the diagram stays
      const { editor: other } = editorWith(diagramDoc);
      other.insertBlock(diagram('D3'), { focus: false, at: 7 });
      expect(ids(other)).toEqual(['D3', 'D1']);
      expect(other.view.state.doc.textContent).toBe('AboveBelow');
      editor.destroy();
      other.destroy();
    });

    it('a code block over selected text replaces it (as typing would)', () => {
      const { editor } = editorWith(doc('Replace me'));
      const { state } = editor.view;
      editor.view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, 1, 11)));
      editor.insertBlock(code());
      expect(types(editor)).toEqual(['code_block']);
      editor.destroy();
    });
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

describe('Enter on a selected picture', () => {
  const DIAGRAM = '01JDIAGRAM0000000000000000';
  const ASSET = '01JASSET000000000000000000';

  it('opens the diagram’s editor, and changes nothing in the text', async () => {
    const openDiagram = vi.fn();
    const mount = document.createElement('div');
    document.body.append(mount);
    const start: DocJSON = { type: 'doc', content: [{ type: 'diagram', attrs: { diagramId: DIAGRAM, displayWidth: null } }, { type: 'paragraph' }] };
    const editor = createBoxEditor({ mount, doc: start, settings: DEFAULT_SETTINGS, services: { ...services, openDiagram }, onChange: () => {}, onFocus: () => {} });
    try {
      editor.view.dispatch(editor.view.state.tr.setSelection(NodeSelection.create(editor.view.state.doc, 0)));
      const before = editor.view.state.doc;
      const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
      expect(editor.view.someProp('handleKeyDown', (f) => f(editor.view, enter))).toBe(true);
      expect(openDiagram).toHaveBeenCalledTimes(1);
      expect(openDiagram.mock.calls[0][0]).toBe(DIAGRAM);
      expect(editor.view.state.doc.eq(before)).toBe(true);
    } finally {
      editor.destroy();
      mount.remove();
    }
  });

  it('opens the image full size; Enter in the text still splits it', async () => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    );
    const mount = document.createElement('div');
    document.body.append(mount);
    const start: DocJSON = {
      type: 'doc',
      content: [{ type: 'image', attrs: { assetId: ASSET, displayWidth: null, alt: 'Rack diagram' } }, { type: 'paragraph', content: [{ type: 'text', text: 'ab' }] }],
    };
    const editor = createBoxEditor({ mount, doc: start, settings: DEFAULT_SETTINGS, services, onChange: () => {}, onFocus: () => {} });
    try {
      editor.view.dispatch(editor.view.state.tr.setSelection(NodeSelection.create(editor.view.state.doc, 0)));
      const enter = () => editor.view.someProp('handleKeyDown', (f) => f(editor.view, new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })));
      expect(enter()).toBe(true);
      const viewer = document.querySelector<HTMLElement>('[role="dialog"]');
      expect(viewer).not.toBeNull();
      expect(viewer!.textContent).toContain('Rack diagram');
      expect(editor.view.state.doc.childCount).toBe(2);
      // In the text, Enter is a new paragraph as ever
      editor.view.dispatch(editor.view.state.tr.setSelection(TextSelection.create(editor.view.state.doc, 3)));
      expect(enter()).toBe(true);
      expect(editor.view.state.doc.childCount).toBe(3);
    } finally {
      editor.destroy();
      mount.remove();
      document.querySelectorAll('.dialog, .portal-home').forEach((d) => d.remove());
      vi.unstubAllGlobals();
    }
  });
});
