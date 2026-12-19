import { afterEach, describe, expect, it, vi } from 'vitest';
import { tick } from 'svelte';
import { TextSelection } from 'prosemirror-state';
import { DEFAULT_SETTINGS, type DocJSON, type Settings } from '@daedalus/shared';
import type { BoxEditorHandle, BoxEditorOptions } from '../src/editor/createBoxEditor.ts';
import type { Detection } from '../src/types.ts';
import { snackbar } from '../src/ui/snackbar.svelte.ts';
import { cmIn, key, paste, typeText } from './cmKit.ts';
import { code, doc, editorWith, json, li, p, press, select, services, ul } from './editorKit.ts';

const open: BoxEditorHandle[] = [];
afterEach(() => {
  for (const e of open.splice(0)) {
    e.view.dom.parentElement?.remove();
    e.destroy();
  }
  document.querySelectorAll('[role="menu"], [role="dialog"]').forEach((m) => m.remove());
});

function boxWith(start: DocJSON, extra: Partial<BoxEditorOptions> = {}) {
  const made = editorWith(start, extra);
  open.push(made.editor);
  return made;
}

const block = (attrs: Record<string, unknown>, text: string) => ({ type: 'code_block', attrs: { language: 'plain', languageSource: 'auto', lineNumbers: null, ...attrs }, content: [{ type: 'text', text }] });

const languageMenu = () => document.querySelector<HTMLElement>('[role="dialog"][aria-label="Language"]');

/** A language (an option) or one of the block's buttons, by its visible text. */
const item = (label: string) =>
  Array.from(languageMenu()?.querySelectorAll<HTMLElement>('[role="option"], button') ?? []).find((b) => b.textContent?.trim().startsWith(label)) ?? null;

async function openLanguageMenu(root: ParentNode) {
  root.querySelector<HTMLButtonElement>('.cb-lang')!.click();
  await tick();
  expect(languageMenu()).not.toBeNull();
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

  it('the line ArrowDown makes below the last block isn’t saved until something is typed in it, and stays while the box is left', () => {
    const last = boxWith(doc(code('only')));
    const changes = (last as unknown as { changes: unknown[] }).changes;
    const cm = cmIn(last.view.dom);
    cm.focus();
    cm.dispatch({ selection: { anchor: 4 } });
    key(cm, 'ArrowDown');
    expect(json(last.view)).toEqual(doc(code('only'), p()));
    expect(changes).toEqual([]);

    // Back up into the code and typed there: saved without the empty line
    key(cm, 'ArrowUp');
    expect(last.view.state.selection.$head.parent.type.name).toBe('paragraph');
    cm.focus();
    cm.dispatch({ selection: { anchor: 4 } });
    cm.dispatch({ changes: { from: 4, insert: '!' } });
    expect(changes.at(-1)).toEqual(doc(code('only!')));
    // A newer copy from the server without that line leaves the caret's line alone
    last.editor.setDoc(doc(code('only!')));
    expect(json(last.view)).toEqual(doc(code('only!'), p()));

    // Typed in: saved with it
    cm.dispatch({ selection: { anchor: 5 } });
    key(cm, 'ArrowDown');
    last.view.dispatch(last.view.state.tr.insertText('after'));
    expect(changes.at(-1)).toEqual(doc(code('only!'), p('after')));

    // Left with the line still empty (focus elsewhere on the page, or the window left: no related target): the
    // line and the caret on it stay, so coming back types there, and nothing is saved for it
    const box2 = boxWith(doc(code('two')));
    const changes2 = (box2 as unknown as { changes: unknown[] }).changes;
    const cm2 = cmIn(box2.view.dom);
    cm2.focus();
    cm2.dispatch({ selection: { anchor: 3 } });
    key(cm2, 'ArrowDown');
    expect(json(box2.view)).toEqual(doc(code('two'), p()));
    const outside = document.createElement('button');
    document.body.append(outside);
    outside.focus();
    expect(json(box2.view)).toEqual(doc(code('two'), p()));
    box2.view.focus();
    box2.view.dom.dispatchEvent(new FocusEvent('focusout', { relatedTarget: null }));
    expect(json(box2.view)).toEqual(doc(code('two'), p()));
    expect(box2.view.state.selection.$head.parent.type.name).toBe('paragraph');
    expect(changes2).toEqual([]);
    outside.remove();
  });

  it('the header is outside the editable text', () => {
    const { view } = boxWith(doc(code('ls')));
    expect(view.dom.querySelector('.cb-head')?.getAttribute('contenteditable')).toBe('false');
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
    const search = languageMenu()!.querySelector<HTMLInputElement>('input[aria-label="Search languages"]')!;
    expect(search).not.toBeNull();
    search.value = 'pyt';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
    const shown = Array.from(languageMenu()!.querySelectorAll<HTMLElement>('[role="option"]')).filter((b) => !b.hidden).map((b) => b.textContent?.trim());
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

  it('the language menu is a search field over a list of languages: a combobox and its listbox', async () => {
    const { view } = boxWith(doc(block({ language: 'shell', languageSource: 'user' }, 'ls')));
    const pill = view.dom.querySelector<HTMLButtonElement>('.cb-lang')!;
    expect(pill.getAttribute('aria-haspopup')).toBe('dialog');
    await openLanguageMenu(view.dom);
    const menu = languageMenu()!;
    expect(pill.getAttribute('aria-expanded')).toBe('true');
    const field = menu.querySelector<HTMLInputElement>('input')!;
    expect(field.getAttribute('role')).toBe('combobox');
    expect(field.getAttribute('aria-label')).toBe('Search languages');
    expect(field.getAttribute('aria-expanded')).toBe('true');
    expect(field.getAttribute('aria-autocomplete')).toBe('list');
    const list = document.getElementById(field.getAttribute('aria-controls')!)!;
    expect(list.getAttribute('role')).toBe('listbox');
    expect(list.getAttribute('aria-label')).toBe('Languages');
    expect(menu.contains(list)).toBe(true);
    // Every row is an option; the block's language is the selected one. None is active until the keys or typing make one so
    const options = Array.from(list.querySelectorAll<HTMLElement>('[role="option"]'));
    expect(options.length).toBeGreaterThan(10);
    expect(list.querySelectorAll(':scope > :not([role="option"])')).toHaveLength(0);
    const shell = options.find((o) => o.textContent?.trim().startsWith('Shell'))!;
    expect(shell.getAttribute('aria-selected')).toBe('true');
    expect(options.filter((o) => o.getAttribute('aria-selected') === 'true')).toHaveLength(1);
    expect(field.getAttribute('aria-activedescendant')).toBeNull();
    expect(document.activeElement).toBe(field);
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    await tick();
    expect(field.getAttribute('aria-activedescendant')).toBe(options[0].id);
    // The block's own actions are buttons, not menu items
    expect(menu.querySelector('[role^="menuitem"]')).toBeNull();
    expect(item('Detect again')!.tagName).toBe('BUTTON');
    expect(item('Delete code block')!.tagName).toBe('BUTTON');
  });

  it('in the language field the arrows move the active language and Enter picks it; focus stays in the field', async () => {
    const { view } = boxWith(doc(block({ language: 'plain', languageSource: 'auto' }, 'x = 1')));
    await openLanguageMenu(view.dom);
    const field = languageMenu()!.querySelector<HTMLInputElement>('input')!;
    field.value = 'p';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
    const visible = () => Array.from(languageMenu()!.querySelectorAll<HTMLElement>('[role="option"]')).filter((o) => !o.hidden);
    const names = visible().map((o) => o.textContent?.trim());
    expect(names.length).toBeGreaterThan(2);
    // Typing makes the first match active
    expect(field.getAttribute('aria-activedescendant')).toBe(visible()[0].id);
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    await tick();
    expect(field.getAttribute('aria-activedescendant')).toBe(visible()[1].id);
    expect(visible()[1].classList.contains('is-active')).toBe(true);
    // ArrowUp from the first goes round to the last
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    await tick();
    expect(field.getAttribute('aria-activedescendant')).toBe(visible().at(-1)!.id);
    expect(document.activeElement).toBe(field);
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    await tick();
    const second = visible()[1].textContent!.trim();
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await tick();
    expect(languageMenu()).toBeNull();
    expect(view.dom.querySelector('.cb-lang')!.textContent?.trim()).toBe(second);
    expect(document.activeElement).toBe(view.dom.querySelector('.cb-lang'));
  });

  it('the count, and a search with no language, are said in a polite status once typing rests', async () => {
    vi.useFakeTimers();
    try {
      const { view } = boxWith(doc(code('x')));
      await openLanguageMenu(view.dom);
      const menu = languageMenu()!;
      const status = menu.querySelector<HTMLElement>('[role="status"]')!;
      expect(status).not.toBeNull();
      expect(status.getAttribute('aria-live')).toBe('polite');
      const field = menu.querySelector<HTMLInputElement>('input')!;
      field.value = 'pyt';
      field.dispatchEvent(new Event('input', { bubbles: true }));
      await tick();
      expect(status.textContent?.trim()).toBe('');
      vi.advanceTimersByTime(500);
      await tick();
      expect(status.textContent?.trim()).toBe('1 language');
      field.value = 'zzz';
      field.dispatchEvent(new Event('input', { bubbles: true }));
      await tick();
      // The none line shows at once, outside the list; the status says it once typing rests
      const none = menu.querySelector<HTMLElement>('.lm-none')!;
      expect(none.textContent).toBe('No language called “zzz”');
      expect(none.closest('[role="listbox"]')).toBeNull();
      expect(none.getAttribute('role')).toBeNull();
      expect(menu.querySelector('input')!.getAttribute('aria-activedescendant')).toBeNull();
      vi.advanceTimersByTime(500);
      await tick();
      expect(status.textContent?.trim()).toBe('No language called “zzz”');
    } finally {
      vi.useRealTimers();
    }
  });

  it('the box keeps focus while its language menu has it, and loses it when focus goes elsewhere', async () => {
    const onFocus = vi.fn();
    const { view } = boxWith(doc(code('x')), { onFocus });
    const outside = document.createElement('button');
    document.body.append(outside);
    try {
      cmIn(view.dom).focus();
      expect(onFocus.mock.calls.at(-1)).toEqual([true]);
      onFocus.mockClear();
      await openLanguageMenu(view.dom);
      expect(document.activeElement).toBe(languageMenu()!.querySelector('input'));
      expect(onFocus).not.toHaveBeenCalled();
      // Escape: back on the pill, in the box
      languageMenu()!.querySelector('input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await tick();
      expect(languageMenu()).toBeNull();
      expect(document.activeElement).toBe(view.dom.querySelector('.cb-lang'));
      expect(onFocus).not.toHaveBeenCalled();
      // Open again, then focus goes out of the menu to something outside the box
      await openLanguageMenu(view.dom);
      outside.focus();
      expect(onFocus).toHaveBeenCalledWith(false);
    } finally {
      outside.remove();
    }
  });

  it('a menu that closes without giving focus back (a press elsewhere) leaves the box', async () => {
    const onFocus = vi.fn();
    const { view } = boxWith(doc(code('x')), { onFocus });
    cmIn(view.dom).focus();
    await openLanguageMenu(view.dom);
    onFocus.mockClear();
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await tick();
    expect(languageMenu()).toBeNull();
    await vi.waitFor(() => expect(onFocus).toHaveBeenCalledWith(false));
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
    expect(toggle.tagName).toBe('BUTTON');
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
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

describe('detection and Copy in a code block', () => {
  const SHELL: Detection = { id: 'shell', confidence: 1, by: 'rule' };
  const label = (root: ParentNode) => root.querySelector('.cb-lang')!.textContent?.replace(/\s+/g, ' ').trim();
  const copyButton = (root: ParentNode) => root.querySelector<HTMLButtonElement>('.cb-copy')!;

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(navigator, 'clipboard');
    vi.restoreAllMocks();
    snackbar.dismiss();
  });

  it('a paste into a block asks detection 300 ms later while the language is a guess; a picked language stays', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const detect = vi.fn(async (_text: string) => SHELL);
    const { view } = boxWith(doc(code('')), { services: { ...services, detect } });
    const cm = cmIn(view.dom);
    cm.focus();
    paste(cm.contentDOM, { 'text/plain': 'kubectl get pods -n demo' });
    await vi.advanceTimersByTimeAsync(200);
    // Another paste soon after: one detection, 300 ms after the last
    paste(cm.contentDOM, { 'text/html': '<b>x</b>', 'text/plain': '\nkubectl logs deploy/web -n demo' });
    await vi.advanceTimersByTimeAsync(299);
    expect(detect).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(detect).toHaveBeenCalledTimes(1);
    expect(detect).toHaveBeenCalledWith('kubectl get pods -n demo\nkubectl logs deploy/web -n demo');
    await vi.waitFor(() => expect(view.state.doc.firstChild!.attrs).toMatchObject({ language: 'shell', languageSource: 'auto' }));
    await tick();
    expect(label(view.dom)).toBe('Shell · detected');

    // Typing is not a paste
    typeText(cm, ' # done');
    await vi.advanceTimersByTimeAsync(1000);
    expect(detect).toHaveBeenCalledTimes(1);

    // Picked from the menu: later pastes never change it
    await openLanguageMenu(view.dom);
    item('Python')!.click();
    await tick();
    paste(cm.contentDOM, { 'text/plain': '\ngit status' });
    await vi.advanceTimersByTimeAsync(1000);
    expect(detect).toHaveBeenCalledTimes(1);
    expect(view.state.doc.firstChild!.attrs).toMatchObject({ language: 'python', languageSource: 'user' });
    expect(view.state.doc.firstChild!.textContent).toBe('kubectl get pods -n demo\nkubectl logs deploy/web -n demo # done\ngit status');
  });

  it('a detection that answers after the user picked a language is dropped', async () => {
    let answer!: (found: Detection) => void;
    const detect = vi.fn(() => new Promise<Detection>((resolve) => (answer = resolve)));
    const { view } = boxWith(doc(code('kubectl get pods')), { services: { ...services, detect } });
    await openLanguageMenu(view.dom);
    item('Detect again')!.click();
    expect(detect).toHaveBeenCalledTimes(1);
    await openLanguageMenu(view.dom);
    item('Go')!.click();
    await tick();
    answer(SHELL);
    await new Promise((r) => setTimeout(r, 0));
    expect(view.state.doc.firstChild!.attrs).toMatchObject({ language: 'go', languageSource: 'user' });
  });

  it('two detections that overlap: the later one names the block, whichever answers first', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const asked: Array<{ text: string; answer: (found: Detection) => void }> = [];
    const detect = vi.fn((text: string) => new Promise<Detection>((answer) => asked.push({ text, answer })));
    const { view } = boxWith(doc(code('')), { services: { ...services, detect } });
    const cm = cmIn(view.dom);
    cm.focus();
    const GO: Detection = { id: 'go', confidence: 0.9, by: 'model' };
    const PY: Detection = { id: 'python', confidence: 0.8, by: 'model' };
    /** All of the block's text replaced by a paste, and its detection asked. */
    const pasteOver = async (text: string) => {
      cm.dispatch({ selection: { anchor: 0, head: cm.state.doc.length } });
      paste(cm.contentDOM, { 'text/plain': text });
      await vi.advanceTimersByTimeAsync(300);
    };

    // The earlier answers first
    await pasteOver('package main\nfunc main() {}');
    await pasteOver('def main():\n    pass');
    expect(asked.map((a) => a.text)).toEqual(['package main\nfunc main() {}', 'def main():\n    pass']);
    asked[0].answer(GO);
    await vi.advanceTimersByTimeAsync(0);
    asked[1].answer(PY);
    await vi.advanceTimersByTimeAsync(0);
    expect(view.state.doc.firstChild!.attrs).toMatchObject({ language: 'python', languageSource: 'auto' });

    // The later answers first: the earlier one, answering after it, is too late
    await pasteOver('func main() {}\npackage main');
    await pasteOver('import os\nprint(os.name)');
    asked[3].answer(SHELL);
    await vi.advanceTimersByTimeAsync(0);
    asked[2].answer(GO);
    await vi.advanceTimersByTimeAsync(0);
    expect(view.state.doc.firstChild!.attrs).toMatchObject({ language: 'shell', languageSource: 'auto' });
    expect(view.state.doc.firstChild!.textContent).toBe('import os\nprint(os.name)');
  });

  it('a language picked another way (an undo, another tab) also beats a detection still answering', async () => {
    let answer!: (found: Detection) => void;
    const detect = vi.fn(() => new Promise<Detection>((resolve) => (answer = resolve)));
    const { view } = boxWith(doc(code('kubectl get pods')), { services: { ...services, detect } });
    await openLanguageMenu(view.dom);
    item('Detect again')!.click();
    // The block's language set as the user's, not through the menu
    view.dispatch(view.state.tr.setNodeMarkup(0, undefined, { ...view.state.doc.firstChild!.attrs, language: 'sql', languageSource: 'user' }));
    answer(SHELL);
    await new Promise((r) => setTimeout(r, 0));
    expect(view.state.doc.firstChild!.attrs).toMatchObject({ language: 'sql', languageSource: 'user' });
  });

  it('Detect again that fails says so, and the language stays', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const detect = vi.fn(async () => Promise.reject(new Error('no worker')));
    const { view } = boxWith(doc(block({ language: 'yaml', languageSource: 'user' }, 'a: 1')), { services: { ...services, detect } });
    await openLanguageMenu(view.dom);
    item('Detect again')!.click();
    await vi.waitFor(() => expect(snackbar.message).toBe('Couldn’t detect the language. Try again.'));
    expect(view.state.doc.firstChild!.attrs).toMatchObject({ language: 'yaml', languageSource: 'user' });
  });

  it('Copy puts the block\'s text on the clipboard exactly and says Copied for 2 s', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const written: Array<Record<string, Blob>> = [];
    vi.stubGlobal(
      'ClipboardItem',
      class {
        constructor(items: Record<string, Blob>) {
          written.push(items);
        }
      }
    );
    Object.defineProperty(navigator, 'clipboard', { value: { write: async () => {} }, configurable: true });
    const text = 'all:\n\t@echo "Building..."\n        gcc -o app main.c  \n';
    const { view, changes } = boxWith(doc(p('intro'), code(text)));
    const button = copyButton(view.dom);
    expect(button.textContent?.trim()).toBe('Copy');
    button.click();
    // The copy is promises only (no timers here, so the 2 s are all still to run)
    for (let i = 0; i < 10; i++) await Promise.resolve();
    await tick();
    expect(button.textContent?.trim()).toBe('Copied');
    expect(button.classList.contains('is-done')).toBe(true);
    const read = (blob: Blob) =>
      new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.readAsText(blob);
      });
    expect(await read(written[0]['text/plain'])).toBe(text);
    expect(await read(written[0]['text/html'])).toContain('<pre style="font-family:');
    await vi.advanceTimersByTimeAsync(1999);
    expect(button.textContent?.trim()).toBe('Copied');
    await vi.advanceTimersByTimeAsync(1);
    expect(button.textContent?.trim()).toBe('Copy');
    expect(button.classList.contains('is-done')).toBe(false);
    // Copying is not an edit
    expect(changes).toHaveLength(0);
  });

  it('a copy that fails says so, and the button stays Copy', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    Object.defineProperty(document, 'execCommand', { value: () => false, configurable: true });
    try {
      const { view } = boxWith(doc(code('echo hi')));
      copyButton(view.dom).click();
      await vi.waitFor(() => expect(snackbar.message).toBe('Couldn’t copy the code.'));
      expect(copyButton(view.dom).textContent?.trim()).toBe('Copy');
      expect(warn).toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(document, 'execCommand');
    }
  });
});
