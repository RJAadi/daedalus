import { describe, expect, it } from 'vitest';
import type { Node as PmNode } from 'prosemirror-model';
import { validateDoc } from '@daedalus/shared';
import {
  bold,
  caretAtEnd,
  code,
  doc,
  editorWith,
  h,
  highlight,
  hr,
  inlineCode,
  italic,
  json,
  li,
  link,
  ol,
  p,
  pasteEvent,
  quote,
  select,
  strike,
  task,
  tasks,
  text,
  ul,
  underline,
} from './editorKit.ts';
import { paste } from './cmKit.ts';

/** Paste HTML into a new, empty box. */
function pastedHTML(html: string) {
  const { view, editor } = editorWith(doc(p()));
  caretAtEnd(view);
  view.pasteHTML(html, pasteEvent());
  const result = json(view);
  editor.destroy();
  return result;
}

/** Every link mark's href in a document. */
function hrefs(node: PmNode): string[] {
  const out: string[] = [];
  node.descendants((n) => {
    for (const m of n.marks) if (m.type.name === 'link') out.push(m.attrs.href);
  });
  return out;
}

describe('paste', () => {
  it('HTML from a web page maps to schema nodes', () => {
    const html = [
      '<meta charset="utf-8">',
      '<h1>Title</h1>',
      '<h2>Part</h2>',
      '<h5>Small print</h5>',
      '<p>Some <b>bold</b>, <strong>strong</strong>, <i>slanted</i>, <em>stressed</em>, <u>under</u>, <del>gone</del>, ',
      '<code>kubectl</code> and <a href=" HTTPS://Example.com/docs ">a link</a>.</p>',
      '<p><span style="font-weight: 700">styled</span> <span style="font-style: italic">styles</span> ',
      '<span style="text-decoration: line-through">struck</span></p>',
      '<ul><li>one</li><li>two<ul><li>nested</li></ul></li></ul>',
      '<ol start="3"><li>three</li></ol>',
      '<ul class="contains-task-list"><li class="task-list-item"><input type="checkbox" checked disabled> done</li>',
      '<li class="task-list-item"><input type="checkbox" disabled> to do</li></ul>',
      '<blockquote><p>quoted</p></blockquote>',
      '<hr>',
      '<pre><code class="language-yaml">key: value\n  nested:\n\t- 1</code></pre>',
      '<pre>line one<br>line two</pre>',
      '<p><mark>marked</mark> <mark data-color="lightBlue">blue</mark> <mark data-color="red">bad colour</mark></p>',
      '<div>A div of text</div>',
    ].join('');
    const result = pastedHTML(html);
    expect(result).toEqual(
      doc(
        h(1, 'Title'),
        h(2, 'Part'),
        h(3, 'Small print'),
        p(
          'Some ',
          text('bold', bold),
          ', ',
          text('strong', bold),
          ', ',
          text('slanted', italic),
          ', ',
          text('stressed', italic),
          ', ',
          text('under', underline),
          ', ',
          text('gone', strike),
          ', ',
          text('kubectl', inlineCode),
          ' and ',
          text('a link', link('https://Example.com/docs')),
          '.'
        ),
        p(text('styled', bold), ' ', text('styles', italic), ' ', text('struck', strike)),
        ul(li(p('one')), li(p('two'), ul(li(p('nested'))))),
        ol(3, li(p('three'))),
        tasks(task(true, p('done')), task(false, p('to do'))),
        quote(p('quoted')),
        hr(),
        code('key: value\n  nested:\n\t- 1'),
        code('line one\nline two'),
        p(text('marked', highlight('yellow')), ' ', text('blue', highlight('lightBlue')), ' ', text('bad colour', highlight('yellow'))),
        p('A div of text')
      )
    );
    expect(() => validateDoc(result)).not.toThrow();
  });

  it('a Google Docs wrapper is not bold, and a copy from a box comes back as it was', () => {
    expect(pastedHTML('<b style="font-weight:normal;" id="docs-internal-guid-1"><p>plain</p></b>')).toEqual(doc(p('plain')));

    // Copied from a box: the editor's own HTML (task lists, highlights, code block languages)
    const own = editorWith(
      doc(
        tasks(task(true, p('shipped')), task(false, p('next'))),
        p(text('note', highlight('pink'))),
        code('a: 1', 'yaml', 'user')
      )
    );
    const { dom } = own.view.serializeForClipboard(own.view.state.doc.slice(0, own.view.state.doc.content.size));
    expect(pastedHTML(dom.innerHTML)).toEqual(
      doc(tasks(task(true, p('shipped')), task(false, p('next'))), p(text('note', highlight('pink'))), code('a: 1', 'yaml', 'user'))
    );
    // A language name the app doesn't have is not kept
    expect(pastedHTML('<pre data-language="python3" data-language-source="user">x</pre>')).toEqual(doc(code('x')));
  });

  it('a table becomes one paragraph per row, cells separated by tabs', () => {
    const probe =
      '<table><thead><tr><th>Name</th><th>Value</th></tr></thead><tbody><tr><td>foo</td><td>1</td></tr><tr><td>bar</td><td>2</td></tr></tbody></table>';
    const result = pastedHTML(probe);
    expect(result).toEqual(doc(p('Name\tValue'), p('foo\t1'), p('bar\t2')));
    expect(() => validateDoc(result)).not.toThrow();

    // As pages write them: whitespace between cells, blocks in a cell (flattened to its text, marks kept), an empty cell
    const written = [
      '<p>Before</p>',
      '<table>\n  <tr>\n    <td><p>multi</p><p>line</p></td>\n    <td> <b>bold</b>  cell\t </td>\n  </tr>\n',
      '  <tr><td><ul><li>a</li><li>b</li></ul></td><td></td><td><a href="https://example.com/x">3</a></td></tr>\n</table>',
      '<p>After</p>',
    ].join('');
    const rows = pastedHTML(written);
    expect(rows).toEqual(
      doc(p('Before'), p('multi line\t', text('bold', bold), ' cell'), p('a b\t\t', text('3', link('https://example.com/x'))), p('After'))
    );
    expect(() => validateDoc(rows)).not.toThrow();
  });

  it('strips scripts and unsafe links (javascript:, data:)', () => {
    const html = [
      '<p>before<script>alert(1)</script> ',
      '<a href="javascript:alert(2)">js</a> ',
      '<a href="JaVaScRiPt:alert(3)">js2</a> ',
      '<a href="  javascript:alert(4)">js3</a> ',
      '<a href="java&#x09;script:alert(5)">js4</a> ',
      '<a href="data:text/html;base64,PHNjcmlwdD5hbGVydCg2KTwvc2NyaXB0Pg==">data</a> ',
      '<a href="vbscript:alert(7)">vb</a> ',
      '<a href="/relative">rel</a> ',
      '<img src="https://images.example/x.png" onerror="alert(8)">',
      '<a href="https://ok.example/" onclick="alert(9)">ok</a></p>',
      '<style>p { color: red }</style>',
      '<iframe src="https://frames.example/"></iframe>',
      '<p onmouseover="alert(10)">after</p>',
    ].join('');
    const { view, editor } = editorWith(doc(p()));
    caretAtEnd(view);
    view.pasteHTML(html, pasteEvent());
    const result = json(view);
    expect(view.state.doc.textBetween(0, view.state.doc.content.size, '\n')).toBe('before js js2 js3 js4 data vb rel ok\nafter');
    expect(hrefs(view.state.doc)).toEqual(['https://ok.example/']);
    expect(JSON.stringify(result)).not.toMatch(/alert|script|onerror|onclick|images\.example|frames\.example|color: red/i);
    expect(() => validateDoc(result)).not.toThrow();
    // Nothing from the paste reached the page's DOM: no script, image or frame
    expect(document.querySelector('script, img, iframe')).toBeNull();
    editor.destroy();
  });

  it('multi-line plain text becomes paragraphs and calls onPlainPaste with the exact text', () => {
    const calls: Array<{ text: string; from: number; to: number }> = [];
    const { view } = editorWith(doc(p('Intro: ')), { onPlainPaste: (t, from, to) => calls.push({ text: t, from, to }) });
    caretAtEnd(view);
    const pasted = 'kubectl get pods \\\r\n\t-n kube-system   \n\n  done  ';
    view.pasteText(pasted, pasteEvent());
    expect(json(view)).toEqual(doc(p('Intro: kubectl get pods \\'), p('\t-n kube-system   '), p(), p('  done  ')));
    expect(calls).toHaveLength(1);
    expect(calls[0].text).toBe(pasted);
    // The range it went into
    expect(view.state.doc.textBetween(calls[0].from, calls[0].to, '\n')).toBe('kubectl get pods \\\n\t-n kube-system   \n\n  done  ');
    expect(calls[0].to).toBe(view.state.selection.head);

    // One line goes into the paragraph it is pasted in
    view.pasteText(' and more', pasteEvent());
    expect(json(view)).toEqual(doc(p('Intro: kubectl get pods \\'), p('\t-n kube-system   '), p(), p('  done   and more')));
    expect(calls).toHaveLength(2);
    expect(calls[1].text).toBe(' and more');
  });

  it('a paste into a code block is not reported, nor is HTML with no plain text', () => {
    const calls: string[] = [];
    const inCode = editorWith(doc(code('')), { onPlainPaste: (t) => calls.push(t) });
    caretAtEnd(inCode.view);
    inCode.view.pasteText('a\r\nb', pasteEvent());
    expect(json(inCode.view)).toEqual(doc(code('a\nb')));

    const inText = editorWith(doc(p()), { onPlainPaste: (t) => calls.push(t) });
    caretAtEnd(inText.view);
    inText.view.pasteHTML('<p>html</p>', pasteEvent());
    expect(json(inText.view)).toEqual(doc(p('html')));
    expect(calls).toEqual([]);
  });

  it('an HTML paste pastes as HTML and reports its text/plain flavour exactly, with the range it went into', () => {
    const calls: Array<{ text: string; from: number; to: number }> = [];
    const { view } = editorWith(doc(p('Intro: '), p('after')), { onPlainPaste: (t, from, to) => calls.push({ text: t, from, to }) });
    select(view, 8);
    // As VS Code copies: coloured HTML lines with no <pre>, and the plain text beside it
    const html = '<div style="color:#ccc"><div><span style="color:#569cd6">kubectl</span>&nbsp;get&nbsp;pods</div><div>&nbsp;&nbsp;-n&nbsp;demo</div></div>';
    const plain = 'kubectl get pods\r\n  -n demo';
    paste(view.dom, { 'text/html': html, 'text/plain': plain });
    expect(json(view)).toEqual(doc(p('Intro: kubectl get pods'), p('  -n demo'), p('after')));
    expect(calls).toEqual([{ text: plain, from: 8, to: view.state.selection.head }]);
    expect(view.state.doc.textBetween(calls[0].from, calls[0].to, '\n')).toBe('kubectl get pods\n  -n demo');

    // One node on its own (a code block from a web page) goes in as ProseMirror puts single nodes
    const one = editorWith(doc(p()), { onPlainPaste: (t, from, to) => calls.push({ text: t, from, to }) });
    caretAtEnd(one.view);
    paste(one.view.dom, { 'text/html': '<pre>ls -la\n\tcd /tmp</pre>', 'text/plain': 'ls -la\n\tcd /tmp' });
    expect(json(one.view)).toEqual(doc(code('ls -la\n\tcd /tmp')));
    expect(calls[1]).toEqual({ text: 'ls -la\n\tcd /tmp', from: 0, to: one.view.state.doc.content.size });
  });
});
