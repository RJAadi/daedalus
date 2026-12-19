import { afterEach, describe, expect, it, vi } from 'vitest';
import { searchPanelOpen } from '@codemirror/search';
import type { DocJSON } from '@daedalus/shared';
import type { BoxEditorHandle } from '../src/editor/createBoxEditor.ts';
import { findMatches, findPattern, findTerms, revealCode, showFind, type Findable } from '../src/search/find.ts';
import { cmIn } from './cmKit.ts';
import { bold, code, doc, editorWith, h, json, li, p, text, ul } from './editorKit.ts';

const open: BoxEditorHandle[] = [];
afterEach(() => {
  for (const e of open.splice(0)) {
    e.view.dom.parentElement?.remove();
    e.destroy();
  }
  vi.unstubAllGlobals();
});

const box = (id: string, x: number, y: number, d: DocJSON): Findable => ({ id, x, y, doc: d });

describe('find on the page', () => {
  it('orders matches by box position and finds inside code', () => {
    const boxes = [
      box('low', 40, 400, doc(p('Needle in text'))),
      box('right', 400, 40, doc(code('echo needle\nNEEDLE', 'shell', 'user'))),
      box('left', 40, 40, doc(p('a needle and a NeEdLe'))),
    ];
    // Top to bottom, then left to right; case-insensitive; text and code alike
    expect(findMatches(boxes, 'needle')).toEqual([
      { boxId: 'left', kind: 'text', from: 3, to: 9 },
      { boxId: 'left', kind: 'text', from: 16, to: 22 },
      { boxId: 'right', kind: 'code', from: 6, to: 12 },
      { boxId: 'right', kind: 'code', from: 13, to: 19 },
      { boxId: 'low', kind: 'text', from: 1, to: 7 },
    ]);
    expect(findMatches(boxes, '')).toEqual([]);
    expect(findMatches(boxes, 'haystack')).toEqual([]);
  });

  it('positions are the document’s: across marks and nesting, never across blocks', () => {
    const d = doc(h(1, 'Title'), ul(li(p('one ', text('nee', bold), 'dle'))), p('nee'), p('dle'));
    const matches = findMatches([box('b', 0, 0, d)], 'needle');
    expect(matches).toHaveLength(1);
    const { from, to } = matches[0];
    // heading 0–7, list 7, item 8, paragraph 9, text from 10: "one " then "needle"
    expect([from, to]).toEqual([14, 20]);
  });

  it('what is typed is literal: code-like queries find themselves', () => {
    const d = doc(code('aws eks describe-cluster --output text\nls a*b (x) "q"'), p('cluster.identity.oidc.issuer'));
    const boxes = [box('b', 0, 0, d)];
    const found = (q: string) => findMatches(boxes, q).map((m) => [m.kind, m.to - m.from]);
    expect(found('--output text')).toEqual([['code', 13]]);
    expect(found('a*b')).toEqual([['code', 3]]);
    expect(found('(')).toEqual([['code', 1]]);
    expect(found('"')).toEqual([['code', 1], ['code', 1]]);
    expect(found('.identity.')).toEqual([['text', 10]]);
    expect(found('a.b')).toEqual([]);
  });

  it('several terms: each found, the longest first where they overlap', () => {
    const boxes = [box('b', 0, 0, doc(p('The OIDC issuer issues tokens')))];
    expect(findTerms(boxes, ['issu', 'issuer', 'oidc']).map((m) => [m.from, m.to])).toEqual([
      [5, 9],
      [10, 16],
      [17, 21],
    ]);
    expect(findPattern([])).toBeNull();
    expect(findPattern(['', ''])).toBeNull();
  });

  it('matches show as decorations and through the code block’s search query; the document is untouched', () => {
    const start = doc(p('Find the needle'), code('grep needle app.log', 'shell', 'user'));
    const { editor, view, changes } = editorWith(start);
    open.push(editor);
    const boxes = [box('b', 0, 0, start)];
    const matches = findMatches(boxes, 'needle');
    expect(matches.map((m) => m.kind)).toEqual(['text', 'code']);

    showFind(editor, findPattern(['needle']), matches, matches[0]);
    const text = view.dom.querySelectorAll(':scope > p .find-hit');
    expect(Array.from(text).map((e) => [e.textContent, e.classList.contains('is-current')])).toEqual([['needle', true]]);
    const cm = cmIn(view.dom);
    expect(Array.from(cm.contentDOM.querySelectorAll('.find-hit')).map((e) => [e.textContent, e.classList.contains('is-current')])).toEqual([['needle', false]]);

    // The code match current: its block marks it, the text one is a plain match again
    showFind(editor, findPattern(['needle']), matches, matches[1]);
    expect(view.dom.querySelector(':scope > p .find-hit.is-current')).toBeNull();
    expect(cm.contentDOM.querySelector('.find-hit.is-current')?.textContent).toBe('needle');

    // Closed: nothing marked; no panel ever opened; nothing changed or was sent to be saved
    showFind(editor, null, [], null);
    expect(view.dom.querySelectorAll('.find-hit')).toHaveLength(0);
    expect(searchPanelOpen(cm.state)).toBe(false);
    expect(view.dom.querySelector('.cm-panels')).toBeNull();
    expect(changes).toEqual([]);
    expect(json(view)).toEqual(start);
  });

  it('stepping to a match in a block not yet an editor makes it one and selects the match, focus staying put', async () => {
    class FakeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
      takeRecords() {
        return [];
      }
    }
    vi.stubGlobal('IntersectionObserver', FakeObserver);
    const start = doc(p('top'), code('first line\nfind me here', 'plain', 'user'));
    const { editor, view, changes } = editorWith(start);
    open.push(editor);
    await Promise.resolve();
    expect(view.dom.querySelector('.cm-editor')).toBeNull();

    const outside = document.createElement('input');
    document.body.append(outside);
    outside.focus();
    const matches = findMatches([box('b', 0, 0, start)], 'FIND ME');
    expect(matches).toEqual([{ boxId: 'b', kind: 'code', from: 17, to: 24 }]);
    showFind(editor, findPattern(['FIND ME']), matches, matches[0]);
    expect(revealCode(editor, matches[0])).toBe(true);

    const cm = cmIn(view.dom);
    const { from, to } = cm.state.selection.main;
    expect(cm.state.sliceDoc(from, to)).toBe('find me');
    expect(cm.contentDOM.querySelector('.find-hit.is-current')?.textContent).toBe('find me');
    expect(document.activeElement).toBe(outside);
    expect(changes).toEqual([]);
    expect(json(view)).toEqual(start);
    outside.remove();
  });
});
