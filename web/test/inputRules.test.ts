import { describe, expect, it } from 'vitest';
import { undo } from 'prosemirror-history';
import { validateDoc } from '@daedalus/shared';
import {
  bold,
  caretAtEnd,
  code,
  doc,
  editorWith,
  h,
  hr,
  inlineCode,
  italic,
  json,
  li,
  link,
  ol,
  p,
  press,
  quote,
  strike,
  task,
  tasks,
  text,
  type,
  ul,
} from './editorKit.ts';

/** A box with one empty paragraph and the caret in it. */
function fresh() {
  const kit = editorWith(doc(p()));
  caretAtEnd(kit.view);
  return kit;
}

/** Type into a new box; the document that results. */
function typed(input: string) {
  const { view, editor } = fresh();
  type(view, input);
  const result = json(view);
  editor.destroy();
  return result;
}

describe('input rules', () => {
  it('# + space makes a heading 1', () => {
    expect(typed('# Title')).toEqual(doc(h(1, 'Title')));
  });

  it('## + space makes a heading 2', () => {
    expect(typed('## Title')).toEqual(doc(h(2, 'Title')));
  });

  it('### + space makes a heading 3', () => {
    expect(typed('### Title')).toEqual(doc(h(3, 'Title')));
  });

  it('- + space makes a bullet list', () => {
    expect(typed('- one')).toEqual(doc(ul(li(p('one')))));
  });

  it('* + space makes a bullet list', () => {
    expect(typed('* one')).toEqual(doc(ul(li(p('one')))));
  });

  it('1. + space makes a numbered list', () => {
    expect(typed('1. first')).toEqual(doc(ol(1, li(p('first')))));
  });

  it('[] + space makes a checklist item', () => {
    expect(typed('[] task')).toEqual(doc(tasks(task(false, p('task')))));
  });

  it('[ ] + space makes a checklist item', () => {
    expect(typed('[ ] task')).toEqual(doc(tasks(task(false, p('task')))));
  });

  it('> + space makes a quote', () => {
    expect(typed('> said')).toEqual(doc(quote(p('said'))));
  });

  it('--- makes a divider, with the caret on a new line under it', () => {
    expect(typed('---after')).toEqual(doc(hr(), p('after')));
  });

  it('**x** makes bold', () => {
    expect(typed('a **strong** word')).toEqual(doc(p('a ', text('strong', bold), ' word')));
  });

  it('*x* makes italic', () => {
    expect(typed('an *aside* here')).toEqual(doc(p('an ', text('aside', italic), ' here')));
  });

  it('_x_ makes italic', () => {
    expect(typed('an _aside_ here')).toEqual(doc(p('an ', text('aside', italic), ' here')));
  });

  it('~~x~~ makes strikethrough', () => {
    expect(typed('not ~~this~~ that')).toEqual(doc(p('not ', text('this', strike), ' that')));
  });

  it('`x` makes inline code', () => {
    expect(typed('run `kubectl get pods` now')).toEqual(doc(p('run ', text('kubectl get pods', inlineCode), ' now')));
  });

  it('``` + Enter makes a code block whose language is left to detection', () => {
    expect(typed('```\necho hi')).toEqual(doc(code('echo hi', 'plain', 'auto')));
  });

  it('```lang + Enter makes a code block in that language, as the user chose', () => {
    expect(typed('```yaml\nkey: value')).toEqual(doc(code('key: value', 'yaml', 'user')));
    expect(typed('```sh\nls')).toEqual(doc(code('ls', 'shell', 'user')));
    // A language it doesn't know: left to detection
    expect(typed('```cobol\nx')).toEqual(doc(code('x', 'plain', 'auto')));
  });

  it('a URL followed by a space becomes a link (the space is not part of it)', () => {
    const result = typed('see https://example.com/docs?a=1. ok');
    expect(result).toEqual(doc(p('see ', text('https://example.com/docs?a=1', link('https://example.com/docs?a=1')), '. ok')));
    expect(() => validateDoc(result)).not.toThrow();
    expect(typed('HTTPS://Example.com ')).toEqual(doc(p(text('HTTPS://Example.com', link('https://Example.com')), ' ')));
    expect(typed('www.example.com ')).toEqual(doc(p(text('www.example.com', link('https://www.example.com')), ' ')));
    expect(typed('mailto:me@example.com ')).toEqual(doc(p(text('mailto:me@example.com', link('mailto:me@example.com')), ' ')));
  });

  it('a URL followed by Enter becomes a link', () => {
    expect(typed('https://example.com\nnext')).toEqual(doc(p(text('https://example.com', link('https://example.com'))), p('next')));
  });

  it('other schemes and bare words are not linked', () => {
    expect(typed('javascript:alert(1) data:text/html,x ftp://x.example ')).toEqual(doc(p('javascript:alert(1) data:text/html,x ftp://x.example ')));
    expect(typed('https:// ')).toEqual(doc(p('https:// ')));
  });

  it('identifiers and arithmetic stay as typed', () => {
    expect(typed('snake_case_name and 2*3*4 and a**b**c')).toEqual(doc(p('snake_case_name and 2*3*4 and a**b**c')));
  });

  it('Backspace straight after a rule undoes it, leaving what was typed', () => {
    const { view } = fresh();
    type(view, '# ');
    expect(json(view)).toEqual(doc(h(1)));
    press(view, 'Backspace');
    expect(json(view)).toEqual(doc(p('# ')));
  });

  it('a rule is an undo step of its own', () => {
    const { view } = fresh();
    type(view, 'x **b**');
    expect(json(view)).toEqual(doc(p('x ', text('b', bold))));
    undo(view.state, view.dispatch);
    // Back to the typing just before the closing star
    expect(json(view)).toEqual(doc(p('x **b*')));
  });

  it('Ctrl+Z straight after a rule undoes the rule: the text comes back as typed', () => {
    const { view } = fresh();
    type(view, 'x **b**');
    expect(json(view)).toEqual(doc(p('x ', text('b', bold))));
    expect(press(view, 'z', { ctrlKey: true })).toBe(true);
    expect(json(view)).toEqual(doc(p('x **b**')));
    // Once more: the typing before it
    press(view, 'z', { ctrlKey: true });
    expect(json(view)).not.toEqual(doc(p('x **b**')));
  });

  it('an address right after a line break (Shift+Enter) becomes a link', () => {
    const { view } = fresh();
    type(view, 'see');
    expect(press(view, 'Enter', { shiftKey: true })).toBe(true);
    type(view, 'https://example.com ');
    expect(json(view)).toEqual(doc(p('see', { type: 'hard_break' }, text('https://example.com', link('https://example.com')), ' ')));
  });

  it('no rule fires inside code_block', () => {
    const { view } = editorWith(doc(code('')));
    caretAtEnd(view);
    const input = [
      '# h',
      '## h',
      '### h',
      '- item',
      '* item',
      '1. item',
      '[] task',
      '[ ] task',
      '> quote',
      '---',
      '**bold** *it* _it_ ~~gone~~ `code`',
      'https://example.com www.example.com ',
      '```yaml',
      '```',
      '\tindented  ',
    ].join('\n');
    type(view, input);
    expect(json(view)).toEqual(doc(code(input)));
  });

  it('no rule fires inside inline code', () => {
    const { view } = editorWith(doc(p(text('x', inlineCode))));
    caretAtEnd(view);
    type(view, ' **a** _b_ https://example.com ');
    expect(json(view)).toEqual(doc(p(text('x **a** _b_ https://example.com ', inlineCode))));
  });
});
