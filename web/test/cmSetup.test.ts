import { afterEach, describe, expect, it, vi } from 'vitest';
import { getSearchQuery, SearchQuery, searchPanelOpen, setSearchQuery } from '@codemirror/search';
import { EditorView } from '@codemirror/view';
import { LANGUAGES, type LanguageId } from '@daedalus/shared';
import { CODE_KEYS, lineHeightFor } from '../src/code/cmSetup.ts';
import { loadLanguage, looksLikeHtml } from '../src/code/languages.ts';
import { installShortcuts } from '../src/lib/keyboard.ts';
import { cmView, key, paste, typeText } from './cmKit.ts';

const views: EditorView[] = [];
const track = (view: EditorView) => (views.push(view), view);

afterEach(() => {
  for (const v of views.splice(0)) {
    v.dom.parentElement?.remove();
    v.destroy();
  }
});

describe('the code editor setup', () => {
  it('typing ( and " inserts only that character', async () => {
    const typed = '(" \'[{`<div>a</div>\n*x* # - [ ] ``` ...';
    const ids: LanguageId[] = LANGUAGES.map((l) => l.id);
    for (const id of ids) {
      await loadLanguage(id);
      const view = track(cmView('', { language: id }));
      // Nothing hooks typing: no auto-closing brackets, quotes or tags, no completion
      expect(view.state.facet(EditorView.inputHandler), id).toHaveLength(0);
      typeText(view, typed);
      expect(view.state.doc.toString(), id).toBe(typed);
    }
    // HTML-looking XML loads the HTML mode, which doesn't close tags either
    expect(looksLikeHtml('<!doctype html>\n<html><body><p>x</p></body></html>')).toBe(true);
    expect(looksLikeHtml('<?xml version="1.0"?><project/>')).toBe(false);
    await loadLanguage('xml', '<div class="a"><p>x</p></div>');
    const html = track(cmView('', { language: 'xml' }));
    typeText(html, '<p>');
    expect(html.state.doc.toString()).toBe('<p>');
  });

  it('a URL pasted over a selection in Markdown is the URL, not a link', async () => {
    await loadLanguage('markdown');
    const view = track(cmView('see docs here', { language: 'markdown' }));
    view.dispatch({ selection: { anchor: 4, head: 8 } });
    paste(view.contentDOM, { 'text/plain': 'https://example.com/docs' });
    expect(view.state.doc.toString()).toBe('see https://example.com/docs here');
  });

  it("Enter keeps the line's indentation", async () => {
    // Not the language's idea of the next line (one more level after a brace): the line's own
    await loadLanguage('javascript');
    const js = track(cmView('    if (x) {', { language: 'javascript' }));
    expect(key(js, 'Enter')).toBe(true);
    expect(js.state.doc.toString()).toBe('    if (x) {\n    ');
    const tabs = track(cmView('\t\tfoo()'));
    key(tabs, 'Enter');
    expect(tabs.state.doc.toString()).toBe('\t\tfoo()\n\t\t');
    await loadLanguage('python');
    const py = track(cmView('def f():', { language: 'python' }));
    key(py, 'Enter');
    expect(py.state.doc.toString()).toBe('def f():\n');
    // Mid-line: the rest moves down, after the same indentation
    const mid = track(cmView('  a b', {}, 3));
    key(mid, 'Enter');
    expect(mid.state.doc.toString()).toBe('  a\n   b');
  });

  it('Tab indents selected lines by the unit and Shift-Tab removes it', () => {
    for (const unit of ['    ', '  ', '\t']) {
      const view = track(cmView('a\nb\nc', { indent: { unit } }));
      view.dispatch({ selection: { anchor: 0, head: 3 } });
      expect(key(view, 'Tab')).toBe(true);
      expect(view.state.doc.toString()).toBe(`${unit}a\n${unit}b\nc`);
      expect(key(view, 'Tab', { shiftKey: true })).toBe(true);
      expect(view.state.doc.toString()).toBe('a\nb\nc');
    }
    // No selection: the unit goes in at the caret (spaces up to the next stop), and Shift-Tab takes the line's back out
    const caret = track(cmView('x = 1', { indent: { unit: '    ' } }, 0));
    key(caret, 'Tab');
    expect(caret.state.doc.toString()).toBe('    x = 1');
    const stop = track(cmView('ab', { indent: { unit: '    ' } }, 1));
    key(stop, 'Tab');
    expect(stop.state.doc.toString()).toBe('a   b');
    key(stop, 'Tab', { shiftKey: true });
    expect(stop.state.doc.toString()).toBe('a   b');
    const tab = track(cmView('\tx', { indent: { unit: '\t' } }, 2));
    key(tab, 'Tab');
    expect(tab.state.doc.toString()).toBe('\tx\t');
    key(tab, 'Tab', { shiftKey: true });
    expect(tab.state.doc.toString()).toBe('x\t');
  });

  it('Shift-Tab only deletes: a line indented the other way keeps its tabs or spaces', () => {
    const dedent = (doc: string, unit: string, at = doc.length) => {
      const view = track(cmView(doc, { indent: { unit } }, at));
      expect(key(view, 'Tab', { shiftKey: true })).toBe(true);
      return view.state.doc.toString();
    };
    // Space unit, tabbed line: one tab goes, the other stays a tab
    expect(dedent('\t\tfoo', '    ')).toBe('\tfoo');
    // Tab unit, spaced line: spaces back to the previous stop, no tab appears
    expect(dedent('        gcc', '\t')).toBe('    gcc');
    // Spaces after a tab: back to the stop, the tab kept
    expect(dedent('\t  x', '    ')).toBe('\tx');
    // Off a stop: back to the previous one, never more than the spaces there
    expect(dedent('      x', '    ')).toBe('    x');
    expect(dedent('  x', '    ')).toBe('x');
    expect(dedent('x', '    ')).toBe('x');
    // A unit wider than the spaces after a tab (8, tab size 4): only those spaces go, never the tab
    expect(dedent('\t  x', '        ')).toBe('\tx');
    expect(dedent('\t    x', '        ')).toBe('\tx');
    // Mod-[ outdents the same way
    const bracket = track(cmView('\t\tfoo', { indent: { unit: '  ' } }, 0));
    key(bracket, '[', { ctrlKey: true, code: 'BracketLeft' });
    expect(bracket.state.doc.toString()).toBe('\tfoo');

    // Every selected line on its own terms; the selection maps through the change
    const doc = '\t\ta\n        b\n  \tc\nd';
    const many = track(cmView(doc, { indent: { unit: '    ' } }));
    many.dispatch({ selection: { anchor: 3, head: doc.indexOf('c') + 1 } });
    key(many, 'Tab', { shiftKey: true });
    expect(many.state.doc.toString()).toBe('\ta\n    b\n  c\nd');
    const { anchor, head } = many.state.selection.main;
    expect([anchor, head]).toEqual([2, '\ta\n    b\n  c'.length]);
  });

  it('the line-copying chords (Alt+Shift+Up/Down) never edit code; Alt+Up/Down still move lines', () => {
    const view = track(cmView('one\ntwo', {}, 0));
    expect(key(view, 'ArrowDown', { altKey: true, shiftKey: true })).toBe(false);
    expect(key(view, 'ArrowUp', { altKey: true, shiftKey: true })).toBe(false);
    expect(view.state.doc.toString()).toBe('one\ntwo');
    expect(key(view, 'ArrowDown', { altKey: true })).toBe(true);
    expect(view.state.doc.toString()).toBe('two\none');
  });

  it('no lineWrapping', () => {
    const view = track(cmView('x'.repeat(500)));
    expect(view.contentDOM.classList.contains('cm-lineWrapping')).toBe(false);
    expect(view.lineWrapping).toBe(false);
    // Nothing in the content rewrites what is typed
    expect(view.contentDOM.getAttribute('spellcheck')).toBe('false');
    expect(view.contentDOM.getAttribute('autocorrect')).toBe('off');
    expect(view.contentDOM.getAttribute('autocapitalize')).toBe('off');
  });

  it("the app's chords pass through: search, find on the page, navigation, new page", () => {
    // None of the code keys is one of the app's chords: Ctrl on a PC, Cmd on a Mac (and Ctrl+\\ there too).
    // A Mac's Ctrl+E and Ctrl+F stay its own editing keys in code as in any text field (end of line, forward a character)
    const chords = ['Mod-e', 'Mod-f', 'Mod-\\', 'Ctrl-Alt-n', 'Ctrl-Alt-]', 'Ctrl-Alt-[', 'Escape', 'Shift-Alt-ArrowUp', 'Shift-Alt-ArrowDown', 'Alt-Shift-ArrowUp', 'Alt-Shift-ArrowDown'];
    const pc = [...chords, 'Ctrl-e', 'Ctrl-f', 'Ctrl-\\'];
    const mac = [...chords, 'Cmd-e', 'Cmd-f', 'Cmd-\\', 'Ctrl-\\'];
    for (const binding of CODE_KEYS) {
      for (const name of [binding.key, binding.win, binding.linux]) expect(pc).not.toContain(name);
      for (const name of [binding.key, binding.mac]) expect(mac).not.toContain(name);
    }
    expect(CODE_KEYS.some((b) => b.mac === 'Ctrl-e')).toBe(true);
    expect(CODE_KEYS.some((b) => b.mac === 'Ctrl-f')).toBe(true);
    const view = track(cmView('code'));
    const host = { search: vi.fn(), find: vi.fn(() => true), newPage: vi.fn(), nestPage: vi.fn(), unnestPage: vi.fn(), toggleNav: vi.fn() };
    const stop = installShortcuts(host);
    try {
      key(view, 'e', { ctrlKey: true });
      // Mod-f is the app's find, never CodeMirror's search panel (the find state is there, its panel and keys are not)
      expect(key(view, 'f', { ctrlKey: true })).toBe(true);
      expect(searchPanelOpen(view.state)).toBe(false);
      expect(view.dom.querySelector('.cm-panels, .cm-search')).toBeNull();
      view.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: 'od' })) });
      expect(getSearchQuery(view.state).search).toBe('od');
      key(view, '\\', { ctrlKey: true, code: 'Backslash' });
      key(view, 'n', { ctrlKey: true, altKey: true, code: 'KeyN' });
      key(view, ']', { ctrlKey: true, altKey: true, code: 'BracketRight' });
      key(view, '[', { ctrlKey: true, altKey: true, code: 'BracketLeft' });
    } finally {
      stop();
    }
    expect(host.search).toHaveBeenCalledTimes(1);
    expect(host.find).toHaveBeenCalledTimes(1);
    expect(host.toggleNav).toHaveBeenCalledTimes(1);
    expect(host.newPage).toHaveBeenCalledTimes(1);
    expect(host.nestPage).toHaveBeenCalledTimes(1);
    expect(host.unnestPage).toHaveBeenCalledTimes(1);
    expect(view.state.doc.toString()).toBe('code');
  });

  it('the line height follows the font size, rounded to an even pixel', () => {
    expect(lineHeightFor(14)).toBe(20);
    expect(lineHeightFor(12)).toBe(18);
    expect(lineHeightFor(16)).toBe(22);
    expect(lineHeightFor(18)).toBe(26);
  });
});
