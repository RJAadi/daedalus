import { afterEach, describe, expect, it } from 'vitest';
import type { DocJSON } from '@daedalus/shared';
import { CODE_CORPUS } from '../../shared/test/fixtures/code-corpus.ts';
import type { BoxEditorHandle } from '../src/editor/createBoxEditor.ts';
import { cmIn, paste } from './cmKit.ts';
import { code, doc, editorWith } from './editorKit.ts';

const open: BoxEditorHandle[] = [];
afterEach(() => {
  for (const e of open.splice(0)) {
    e.view.dom.parentElement?.remove();
    e.destroy();
  }
});

function boxWith(start: DocJSON) {
  const made = editorWith(start);
  open.push(made.editor);
  return made;
}

/** The only normalisation: CRLF and CR become LF. */
const lf = (s: string) => s.replace(/\r\n?/g, '\n');

/** The text of the first code block in a document as JSON. */
const codeText = (d: DocJSON) => {
  const block = (d.content ?? []).find((n) => (n as { type: string }).type === 'code_block') as { content?: { text: string }[] } | undefined;
  return (block?.content ?? []).map((t) => t.text).join('');
};

describe('code block exactness', () => {
  it('the corpus survives CodeMirror → node → JSON → node → CodeMirror, LF-normalised only', () => {
    const samples = CODE_CORPUS.flatMap((s) => [s, s.replace(/\n/g, '\r\n'), s.replace(/\n/g, '\r')]);
    expect(samples.some((s) => s.includes('\r\n'))).toBe(true);
    for (const sample of samples) {
      const expected = lf(sample);
      const first = boxWith(doc(code('')));
      const cm = cmIn(first.view.dom);
      cm.focus();
      // Into CodeMirror as the clipboard brings it
      paste(cm.contentDOM, { 'text/plain': sample });
      expect(cm.state.doc.toString()).toBe(expected);
      // → the box's node
      const node = first.view.state.doc.firstChild!;
      expect(node.type.name).toBe('code_block');
      expect(node.textContent).toBe(expected);
      // → JSON, as saved and served
      const saved = JSON.parse(JSON.stringify(first.changes.at(-1))) as DocJSON;
      expect(codeText(saved)).toBe(expected);
      // → a node again, in a box opened from it → CodeMirror
      const second = boxWith(saved);
      expect(second.view.state.doc.firstChild!.textContent).toBe(expected);
      expect(cmIn(second.view.dom).state.doc.toString()).toBe(expected);
      expect(second.changes).toHaveLength(0);
    }
  });

  it('html+plain paste uses plain', () => {
    // Code copied from a docs site: coloured HTML beside the plain text
    const plain = 'kubectl get pods \\\n\t-n kube-system  \n# "quoted" -- and \'single\'\n';
    const html =
      '<pre style="background:#fff"><code><span style="color:#d73a49">kubectl</span> get pods \\\n' +
      '    -n kube-system\n<span style="color:#6a737d"># “quoted” — and ‘single’</span></code></pre>';
    const box = boxWith(doc(code('')));
    const cm = cmIn(box.view.dom);
    cm.focus();
    const event = paste(cm.contentDOM, { 'text/html': html, 'text/plain': plain });
    expect(event.defaultPrevented).toBe(true);
    expect(cm.state.doc.toString()).toBe(plain);
    expect(box.view.state.doc.firstChild!.textContent).toBe(plain);
    expect(codeText(box.changes.at(-1)!)).toBe(plain);
    // Pasted again in the middle: still only the plain text, nothing else in the box changes
    cm.dispatch({ selection: { anchor: 7 } });
    paste(cm.contentDOM, { 'text/html': '<b>bold</b>', 'text/plain': 'X\tY' });
    expect(box.view.state.doc.firstChild!.textContent).toBe(`kubectlX\tY${plain.slice(7)}`);
    expect(box.view.state.doc.childCount).toBe(1);
  });

  it('a stored block with CRLF opens LF-normalised, and its positions line up', () => {
    const box = boxWith(doc(code('a\r\nb\rc')));
    expect(box.view.state.doc.firstChild!.textContent).toBe('a\nb\nc');
    const cm = cmIn(box.view.dom);
    expect(cm.state.doc.toString()).toBe('a\nb\nc');
    cm.focus();
    cm.dispatch({ selection: { anchor: 5 }, changes: { from: 5, insert: '!' }, userEvent: 'input.type' });
    expect(box.view.state.doc.firstChild!.textContent).toBe('a\nb\nc!');
  });
});
