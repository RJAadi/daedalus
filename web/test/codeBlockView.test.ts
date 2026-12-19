import { afterEach, describe, expect, it, vi } from 'vitest';
import { tick } from 'svelte';
import { TextSelection } from 'prosemirror-state';
import { DEFAULT_SETTINGS, type DocJSON, type Settings } from '@daedalus/shared';
import type { BoxEditorHandle, BoxEditorOptions } from '../src/editor/createBoxEditor.ts';
import { cmIn, key, paste } from './cmKit.ts';
import { code, doc, editorWith, json, li, p, press, select, services, ul } from './editorKit.ts';

const open: BoxEditorHandle[] = [];
afterEach(() => {
  for (const e of open.splice(0)) {
    e.view.dom.parentElement?.remove();
    e.destroy();
  }
  document.querySelectorAll('[role="menu"]').forEach((m) => m.remove());
});

function boxWith(start: DocJSON, extra: Partial<BoxEditorOptions> = {}) {
  const made = editorWith(start, extra);
  open.push(made.editor);
  return made;
}

const block = (attrs: Record<string, unknown>, text: string) => ({ type: 'code_block', attrs: { language: 'plain', languageSource: 'auto', lineNumbers: null, ...attrs }, content: [{ type: 'text', text }] });

/** A menu item by its visible text. */
const item = (label: string) =>
  Array.from(document.querySelectorAll<HTMLElement>('[role="menu"] [role^="menuitem"]')).find((b) => b.textContent?.trim().startsWith(label)) ?? null;

async function openLanguageMenu(root: ParentNode) {
  root.querySelector<HTMLButtonElement>('.cb-lang')!.click();
  await tick();
  expect(document.querySelector('[role="menu"][aria-label="Language"]')).not.toBeNull();
}

describe('the code block view', () => {
  it('a code block inside a list item: Enter keeps the indentation, Tab indents the line, the list is unchanged', () => {
    const { view } = boxWith(doc(ul(li(p('Steps'), code('  kubectl get pods')))));
    const cm = cmIn(view.dom);
    cm.focus();
    cm.dispatch({ selection: { anchor: cm.state.doc.length } });

    expect(key(cm, 'Enter')).toBe(true);
    expect(json(view)).toEqual(doc(ul(li(p('Steps'), code('  kubectl get pods\n  ')))));
    expect(key(cm, 'Tab')).toBe(true);
    expect(json(view)).toEqual(doc(ul(li(p('Steps'), code('  kubectl get pods\n    ')))));
    expect(key(cm, 'Tab', { shiftKey: true })).toBe(true);
    expect(json(view)).toEqual(doc(ul(li(p('Steps'), code('  kubectl get pods\n  ')))));
    // In a checklist too: the item doesn't split or nest
    const tasks = boxWith({ type: 'doc', content: [{ type: 'task_list', content: [{ type: 'task_item', attrs: { checked: false }, content: [p('x'), code('\tgo')] }] }] });
    const cm2 = cmIn(tasks.view.dom);
    cm2.focus();
    cm2.dispatch({ selection: { anchor: 3 } });
    key(cm2, 'Enter');
    key(cm2, 'Tab');
    expect((json(tasks.view).content as unknown[]).length).toBe(1);
    expect(tasks.view.state.doc.firstChild!.childCount).toBe(1);
    expect(tasks.view.state.doc.firstChild!.firstChild!.child(1).textContent).toBe('\tgo\n\t\t');

    // Should a key reach the box itself (the caret in the code, the editor not there yet), the list doesn't take it either
    const bare = boxWith(doc(ul(li(p('Steps'), code('ls')))));
    select(bare.view, 12);
    expect(press(bare.view, 'Enter')).toBe(true);
    press(bare.view, 'Tab');
    press(bare.view, 'Tab', { shiftKey: true });
    expect(json(bare.view)).toEqual(doc(ul(li(p('Steps'), code('ls\n')))));
  });

  it('Mod-z and Mod-Shift-z undo and redo through the box history', () => {
    const { view } = boxWith(doc(p('intro'), code('a')));
    const cm = cmIn(view.dom);
    cm.focus();
    cm.dispatch({ selection: { anchor: 1 } });
    paste(cm.contentDOM, { 'text/plain': 'bc' });
    expect(view.state.doc.child(1).textContent).toBe('abc');
    expect(key(cm, 'z', { ctrlKey: true })).toBe(true);
    expect(view.state.doc.child(1).textContent).toBe('a');
    expect(cm.state.doc.toString()).toBe('a');
    expect(key(cm, 'z', { ctrlKey: true, shiftKey: true })).toBe(true);
    expect(cm.state.doc.toString()).toBe('abc');
    expect(key(cm, 'y', { ctrlKey: true })).toBe(true);
  });

  it('arrows at the edges and Mod-Enter leave the block', () => {
    const { view } = boxWith(doc(p('before'), code('a\nb'), p('after')));
    const cm = cmIn(view.dom);
    cm.focus();
    cm.dispatch({ selection: { anchor: 3 } });
    expect(key(cm, 'ArrowDown')).toBe(true);
    expect(view.state.selection.$head.parent.textContent).toBe('after');
    expect(document.activeElement).toBe(view.dom);

    cm.focus();
    cm.dispatch({ selection: { anchor: 1 } });
    expect(key(cm, 'ArrowUp')).toBe(true);
    expect(view.state.selection.$head.parent.textContent).toBe('before');

    // Not at an edge: the key stays with the code
    cm.focus();
    cm.dispatch({ selection: { anchor: 1 } });
    expect(key(cm, 'ArrowRight')).toBe(true);
    expect(view.state.selection.$head.parent.type.name).toBe('code_block');

    // Mod-Enter: out, into a new line below
    cm.dispatch({ selection: { anchor: 1 } });
    expect(key(cm, 'Enter', { ctrlKey: true })).toBe(true);
    expect(view.state.doc.childCount).toBe(4);
    expect(view.state.selection.$head.parent.type.name).toBe('paragraph');
    expect(view.state.selection.$head.index(0)).toBe(2);
    expect(view.state.doc.child(1).textContent).toBe('a\nb');

    // The last block in the box: ArrowDown on its last line makes the line to type on
    const last = boxWith(doc(code('only')));
    const cm2 = cmIn(last.view.dom);
    cm2.focus();
    cm2.dispatch({ selection: { anchor: 4 } });
    key(cm2, 'ArrowDown');
    expect(json(last.view)).toEqual(doc(code('only'), p()));
    expect(last.view.state.selection.$head.parent.type.name).toBe('paragraph');
  });

  it('arrows from the text enter the block', () => {
    const { view } = boxWith(doc(p('before'), code('one\ntwo'), p('after')));
    const cm = cmIn(view.dom);
    view.focus();
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 7)));
    const down = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true });
    // At the end of its text block (no layout here: the caret is at the paragraph's end)
    view.endOfTextblock = () => true;
    expect(view.someProp('handleKeyDown', (f) => f(view, down))).toBe(true);
    expect(view.state.selection.$head.parent.type.name).toBe('code_block');
    expect(cm.hasFocus).toBe(true);
    expect(cm.state.selection.main.head).toBe(0);
  });

  it('a newer document from the server updates the code without moving the caret or reporting an edit', () => {
    const { view, editor, changes } = boxWith(doc(code('first block'), code('second block')));
    const one = cmIn(view.dom, 0);
    const two = cmIn(view.dom, 1);
    one.focus();
    one.dispatch({ selection: { anchor: 5 } });
    two.dispatch({ selection: { anchor: 3 } });
    expect(changes).toHaveLength(0);

    // The other block changed elsewhere: this one's caret stays, the other shows the new text
    editor.setDoc(doc(code('first block'), code('second block, edited')));
    expect(two.state.doc.toString()).toBe('second block, edited');
    expect(one.state.selection.main.head).toBe(5);
    expect(one.hasFocus).toBe(true);
    expect(two.state.selection.main.head).toBe(3);
    // This block changed after the caret, then before it: the caret keeps its place in the text
    editor.setDoc(doc(code('first block!'), code('second block, edited')));
    expect(one.state.doc.toString()).toBe('first block!');
    expect(one.state.selection.main.head).toBe(5);
    editor.setDoc(doc(code('>>first block!'), code('second block, edited')));
    expect(one.state.selection.main.head).toBe(7);
    expect(view.state.selection.head).toBe(1 + 7);
    expect(changes).toHaveLength(0);
    // Exact, tabs and trailing spaces included
    editor.setDoc(doc(code('>>first block!'), code('\tx  \n')));
    expect(two.state.doc.toString()).toBe('\tx  \n');
    expect(changes).toHaveLength(0);
  });

  it('the header names the language, "· detected" while it is a guess', async () => {
    const { view } = boxWith(doc(block({ language: 'shell', languageSource: 'auto' }, 'ls'), block({ language: 'yaml', languageSource: 'user' }, 'a: 1'), code('x')));
    await tick();
    const labels = Array.from(view.dom.querySelectorAll('.cb-lang')).map((b) => b.textContent?.replace(/\s+/g, ' ').trim());
    expect(labels).toEqual(['Shell · detected', 'YAML', 'Plain text']);
    expect(view.dom.querySelector('.cb-lang')!.getAttribute('aria-label')).toBe('Language: Shell, detected');
    // The header is not part of the text
    expect(view.state.doc.child(0).textContent).toBe('ls');
  });

  it('picking a language makes it the user\'s; Detect again asks detection and returns to auto', async () => {
    const detect = vi.fn(async () => ({ id: 'shell' as const, confidence: 0.9, by: 'rule' as const }));
    const { view, changes } = boxWith(doc(code('kubectl get pods')), { services: { ...services, detect } });
    await openLanguageMenu(view.dom);
    // Searchable
    const search = document.querySelector<HTMLInputElement>('[role="menu"] input[aria-label="Search languages"]')!;
    expect(search).not.toBeNull();
    search.value = 'pyt';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
    const shown = Array.from(document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitemradio"]')).filter((b) => !b.hidden).map((b) => b.textContent?.trim());
    expect(shown).toEqual(['Python']);
    item('Python')!.click();
    await tick();
    expect(view.state.doc.firstChild!.attrs).toMatchObject({ language: 'python', languageSource: 'user' });
    expect(changes.length).toBeGreaterThan(0);
    expect(view.dom.querySelector('.cb-lang')!.textContent?.trim()).toBe('Python');

    await openLanguageMenu(view.dom);
    item('Detect again')!.click();
    await vi.waitFor(() => expect(view.state.doc.firstChild!.attrs).toMatchObject({ language: 'shell', languageSource: 'auto' }));
    expect(detect).toHaveBeenCalledWith('kubectl get pods');
    expect(view.state.doc.firstChild!.textContent).toBe('kubectl get pods');
  });

  it('line numbers follow Settings until the block sets its own; Delete code block removes it', async () => {
    const { view, editor } = boxWith(doc(p('intro'), code('a\nb')));
    const gutter = () => view.dom.querySelector('.cm-lineNumbers');
    expect(gutter()).toBeNull();
    const on: Settings = { ...DEFAULT_SETTINGS, editor: { ...DEFAULT_SETTINGS.editor, lineNumbers: true }, page: { ...DEFAULT_SETTINGS.page, codeFontSize: 16 } };
    editor.setSettings(on);
    expect(gutter()).not.toBeNull();
    // The code font size from Settings, with its line height
    expect(cmIn(view.dom).dom.style.getPropertyValue('--code-size')).toBe('16px');
    expect(cmIn(view.dom).dom.style.getPropertyValue('--code-line')).toBe('22px');

    // The block's own choice, from its menu: kept in the document
    await openLanguageMenu(view.dom);
    const toggle = item('Line numbers')!;
    expect(toggle.getAttribute('role')).toBe('menuitemcheckbox');
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    toggle.click();
    await tick();
    expect(view.state.doc.child(1).attrs.lineNumbers).toBe(false);
    expect(gutter()).toBeNull();
    editor.setSettings(DEFAULT_SETTINGS);
    expect(gutter()).toBeNull();

    await openLanguageMenu(view.dom);
    item('Delete code block')!.click();
    await tick();
    expect(json(view)).toEqual(doc(p('intro'), p()));
    expect(view.dom.querySelector('.cm-editor')).toBeNull();
  });

  it('offscreen, a block is a plain pre until it is seen or focused', async () => {
    const seen: { cb: IntersectionObserverCallback; options?: IntersectionObserverInit; targets: Element[] }[] = [];
    class FakeObserver {
      targets: Element[] = [];
      constructor(cb: IntersectionObserverCallback, options?: IntersectionObserverInit) {
        seen.push({ cb, options, targets: this.targets });
      }
      observe(t: Element) {
        this.targets.push(t);
      }
      unobserve() {}
      disconnect() {}
      takeRecords() {
        return [];
      }
    }
    vi.stubGlobal('IntersectionObserver', FakeObserver);
    try {
      const { view } = boxWith(doc(code('far\tdown  '), code('second')));
      await Promise.resolve();
      expect(view.dom.querySelector('.cm-editor')).toBeNull();
      const pre = view.dom.querySelector('pre')!;
      expect(pre.textContent).toBe('far\tdown  ');
      expect(pre.getAttribute('spellcheck')).toBe('false');
      expect(seen[0].options?.rootMargin).toBe('600px');
      // Scrolled into view: the first one becomes a code editor
      const target = seen[0].targets[0];
      seen[0].cb([{ isIntersecting: true, target } as unknown as IntersectionObserverEntry], {} as IntersectionObserver);
      expect(view.dom.querySelectorAll('.cm-editor')).toHaveLength(1);
      expect(cmIn(view.dom).state.doc.toString()).toBe('far\tdown  ');
      // The caret put into the other one mounts it too
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, view.state.doc.content.size - 2)));
      view.focus();
      expect(view.dom.querySelectorAll('.cm-editor')).toHaveLength(2);
      expect(cmIn(view.dom, 1).hasFocus).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
