import { describe, expect, it } from 'vitest';
import { AllSelection } from 'prosemirror-state';
import { validateDoc } from '@daedalus/shared';
import {
  codeBlockFromSelection,
  hrefFromInput,
  safeHref,
  setHighlight,
  setLink,
  setTextBlock,
  toggleList,
} from '../src/editor/commands.ts';
import {
  bold,
  caretAtEnd,
  code,
  doc,
  editorWith,
  h,
  highlight,
  json,
  li,
  link,
  p,
  press,
  select,
  task,
  tasks,
  text,
  ul,
} from './editorKit.ts';

const ctrlAltC = { code: 'KeyC', ctrlKey: true, altKey: true };

describe('commands', () => {
  it("Mod-Alt-c wraps the selection's text into a code block verbatim", () => {
    const { view } = editorWith(
      doc(p('Run this:'), p('kubectl ', text('get', bold), ' pods \\'), p('\t-n kube-system  '), p('then check'))
    );
    // From the start of the second paragraph to the end of the third (Run this: = positions 0–11)
    const start = 11 + 1;
    const end = start + 'kubectl get pods \\'.length + 2 + '\t-n kube-system  '.length;
    select(view, start, end);
    expect(view.state.doc.textBetween(view.state.selection.from, view.state.selection.to, '\n')).toBe('kubectl get pods \\\n\t-n kube-system  ');

    expect(press(view, 'c', ctrlAltC)).toBe(true);
    expect(json(view)).toEqual(doc(p('Run this:'), code('kubectl get pods \\\n\t-n kube-system  '), p('then check')));
    expect(() => validateDoc(json(view))).not.toThrow();
  });

  it('Mod-Alt-c on part of a line splits the line around the block; with no selection the line becomes the block', () => {
    const { view } = editorWith(doc(p('use ls -la here')));
    select(view, 1 + 'use '.length, 1 + 'use ls -la'.length);
    press(view, 'c', ctrlAltC);
    expect(json(view)).toEqual(doc(p('use '), code('ls -la'), p(' here')));

    const line = editorWith(doc(p('first'), p('  echo  "$HOME"')));
    caretAtEnd(line.view);
    press(line.view, 'c', ctrlAltC);
    expect(json(line.view)).toEqual(doc(p('first'), code('  echo  "$HOME"')));
    // Already in a code block: nothing more
    expect(press(line.view, 'c', ctrlAltC)).toBe(false);

    // Everything (Ctrl+A); but not across a divider, which a code block can't hold
    const all = editorWith(doc(p('a'), p('b')));
    all.view.dispatch(all.view.state.tr.setSelection(new AllSelection(all.view.state.doc)));
    press(all.view, 'c', ctrlAltC);
    expect(json(all.view)).toEqual(doc(code('a\nb')));
    const across = editorWith(doc(p('a'), { type: 'horizontal_rule' }, p('b')));
    across.view.dispatch(across.view.state.tr.setSelection(new AllSelection(across.view.state.doc)));
    expect(press(across.view, 'c', ctrlAltC)).toBe(false);
    expect(json(across.view)).toEqual(doc(p('a'), { type: 'horizontal_rule' }, p('b')));
  });

  it('Ctrl+Alt+C goes by the key: c is the chord, a character AltGr types (ć) is typing', () => {
    const { view } = editorWith(doc(p('text')));
    select(view, 1, 5);
    // AltGr is Ctrl+Alt on Windows: where it types a character (Polish ć), that is typing
    expect(press(view, 'ć', ctrlAltC)).toBe(false);
    expect(press(view, 'ć', { ...ctrlAltC, modifierAltGraph: true })).toBe(false);
    expect(json(view)).toEqual(doc(p('text')));
    // The key is c: the chord, whatever the browser says of AltGraph
    expect(press(view, 'c', { ...ctrlAltC, modifierAltGraph: true })).toBe(true);
    expect(json(view)).toEqual(doc(code('text')));

    // The command itself, as the format bar calls it
    const bar = editorWith(doc(p('text')));
    select(bar.view, 1, 5);
    expect(codeBlockFromSelection(bar.view.state, bar.view.dispatch)).toBe(true);
    expect(json(bar.view)).toEqual(doc(code('text')));
  });

  it('Mod-e is left to the app (search), and the format keys work', () => {
    const { view } = editorWith(doc(p('word')));
    select(view, 1, 5);
    expect(press(view, 'e', { ctrlKey: true })).toBe(false);
    expect(press(view, 'b', { ctrlKey: true })).toBe(true);
    expect(press(view, 'x', { ctrlKey: true, shiftKey: true })).toBe(true);
    expect(json(view)).toEqual(doc(p(text('word', bold, { type: 'strike' }))));
  });

  it('Tab and Shift-Tab nest and lift list items, and stay in the list', () => {
    const { view } = editorWith(doc(ul(li(p('one')), li(p('two')))));
    caretAtEnd(view);
    expect(press(view, 'Tab')).toBe(true);
    expect(json(view)).toEqual(doc(ul(li(p('one'), ul(li(p('two')))))));
    expect(press(view, 'Tab', { shiftKey: true })).toBe(true);
    expect(json(view)).toEqual(doc(ul(li(p('one')), li(p('two')))));
    // The first item can't nest: the key is still the list's
    select(view, 3);
    expect(press(view, 'Tab')).toBe(true);
    // Outside a list Tab is the browser's (focus moves on)
    const plain = editorWith(doc(p('x')));
    expect(press(plain.view, 'Tab')).toBe(false);
  });

  it('Enter in a checklist makes a new unchecked item; on an empty item it leaves the list', () => {
    const { view } = editorWith(doc(tasks(task(true, p('done')))));
    caretAtEnd(view);
    press(view, 'Enter');
    expect(json(view)).toEqual(doc(tasks(task(true, p('done')), task(false, p()))));
    press(view, 'Enter');
    expect(json(view)).toEqual(doc(tasks(task(true, p('done'))), p()));
  });

  it('lists switch type, and toggle off', () => {
    const { view } = editorWith(doc(ul(li(p('a')), li(p('b')))));
    caretAtEnd(view);
    toggleList('task_list')(view.state, view.dispatch);
    expect(json(view)).toEqual(doc(tasks(task(false, p('a')), task(false, p('b')))));
    toggleList('ordered_list')(view.state, view.dispatch);
    expect(json(view)).toEqual(doc({ type: 'ordered_list', attrs: { order: 1 }, content: [li(p('a')), li(p('b'))] }));
    toggleList('ordered_list')(view.state, view.dispatch);
    expect(json(view)).toEqual(doc({ type: 'ordered_list', attrs: { order: 1 }, content: [li(p('a'))] }, p('b')));
  });

  it('headings and highlights', () => {
    const { view } = editorWith(doc(p('title'), p('marked')));
    select(view, 2);
    setTextBlock(2)(view.state, view.dispatch);
    expect(json(view)).toEqual(doc(h(2, 'title'), p('marked')));
    setTextBlock('paragraph')(view.state, view.dispatch);
    expect(json(view)).toEqual(doc(p('title'), p('marked')));

    select(view, 8, 14);
    setHighlight('lightGreen')(view.state, view.dispatch);
    expect(json(view)).toEqual(doc(p('title'), p(text('marked', highlight('lightGreen')))));
    setHighlight('peach')(view.state, view.dispatch);
    expect(json(view)).toEqual(doc(p('title'), p(text('marked', highlight('peach')))));
    setHighlight(null)(view.state, view.dispatch);
    expect(json(view)).toEqual(doc(p('title'), p('marked')));
  });

  it('link hrefs are normalised, and an unsafe or invalid one is never stored', () => {
    expect(safeHref('  HTTPS://Example.com/Path?q=A  ')).toBe('https://Example.com/Path?q=A');
    expect(safeHref('MailTo:someone@example.com')).toBe('mailto:someone@example.com');
    for (const bad of ['javascript:alert(1)', ' JavaScript:alert(1)', 'data:text/html,x', 'vbscript:x', 'ftp://x.example', '/relative', 'https://', 'http:// spaced.example', 'https://exa mple.com', 'https://x.example/\u0000', '']) {
      expect(safeHref(bad), bad).toBeNull();
    }
    // What the link field takes: a bare address gets https://, an email mailto:
    expect(hrefFromInput('example.com/docs')).toBe('https://example.com/docs');
    expect(hrefFromInput('someone@example.com')).toBe('mailto:someone@example.com');
    expect(hrefFromInput('javascript:alert(1)')).toBeNull();
    expect(hrefFromInput('not a link')).toBeNull();

    const { view } = editorWith(doc(p('docs here')));
    select(view, 1, 5);
    expect(setLink('javascript:alert(1)')(view.state, view.dispatch)).toBe(false);
    expect(json(view)).toEqual(doc(p('docs here')));
    expect(setLink(' HTTPS://Example.com ')(view.state, view.dispatch)).toBe(true);
    expect(json(view)).toEqual(doc(p(text('docs', link('https://Example.com')), ' here')));
    // With the caret in a link, the whole link changes or goes
    select(view, 3);
    setLink('https://example.org')(view.state, view.dispatch);
    expect(json(view)).toEqual(doc(p(text('docs', link('https://example.org')), ' here')));
    setLink(null)(view.state, view.dispatch);
    expect(json(view)).toEqual(doc(p('docs here')));
    // No selection and no link: the address goes in as linked text
    caretAtEnd(view);
    setLink('https://example.net')(view.state, view.dispatch);
    expect(json(view)).toEqual(doc(p('docs here', text('https://example.net', link('https://example.net')))));
  });
});
