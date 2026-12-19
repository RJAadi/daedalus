/**
 * Going to what search found: a result's page opened, scrolled to its box,
 * the box flashed, and the words that matched marked on the page by find
 * (search/find.ts, through the find bar).
 *
 * - A result whose page is open is shown at once; otherwise its page opens
 *   and, once its boxes are there, the page view takes the jump waiting for
 *   it (`attachPage`). A jump waits only for its own page: another page
 *   opened first drops it.
 * - On the page, find runs with the query as typed when the box holds it
 *   word for word, else with the words the server marked in the result's
 *   snippet (search matches words in any order); when the box shows neither
 *   (a diagram's label matched), the box is scrolled into view and flashed.
 * - A title match opens the page at its top.
 *
 * Also here: a snippet's marks (`\u0002…\u0003`) as parts to draw as text,
 * laid out for what matched (text, code or diagram labels).
 */

import type { Id, SearchHit, SearchHitKind } from '@daedalus/shared';
import { router, type Route } from '../lib/router.svelte.ts';
import { app } from '../lib/state.svelte.ts';

/** A result to show on its page: the box (null: the title matched), the query, and the words its snippet marked. */
export interface Jump {
  pageId: Id;
  boxId: Id | null;
  query: string;
  terms: string[];
}

/** What the open page offers a jump. */
export interface PageHost {
  pageId: Id;
  scroller(): HTMLElement | null;
  frame(boxId: Id): HTMLElement | null;
  /**
   * Find on the page with `query` (or, when the box doesn't hold it word for
   * word, `terms`), its first match in the box current and in view, the find
   * bar focused, and focus going back to `returnTo` when it closes. False
   * when the box shows neither: nothing changes then.
   */
  find(query: string, terms: string[], boxId: Id, returnTo: HTMLElement): boolean;
  /** Focus on the page itself (its canvas), for its keys. */
  focusPage(): void;
}

let host: PageHost | null = null;
let pending: Jump | null = null;

/** The route that opens a page: in its section, in its notebook; null when the page isn't known here. */
export function pageRoute(pageId: Id): Route | null {
  const page = app.pages.get(pageId);
  const section = page ? app.sections.get(page.sectionId) : undefined;
  if (!page || !section) return null;
  return { name: 'page', notebookId: section.notebookId, sectionId: section.id, pageId: page.id };
}

/** Open a page from the recent pages. */
export function openPage(pageId: Id): void {
  const route = pageRoute(pageId);
  if (route) router.go(route);
}

/** Open a search result: its page, scrolled to its box, which flashes, with the query's matches marked. */
export function openHit(hit: SearchHit, query = ''): void {
  const jump: Jump = { pageId: hit.pageId, boxId: hit.boxId, query: query.trim(), terms: markedTerms(hit.snippet) };
  if (host?.pageId === hit.pageId) {
    pending = null;
    reveal(host, jump);
    return;
  }
  const route = pageRoute(hit.pageId);
  if (!route) return;
  pending = jump;
  router.go(route);
}

/** The open page, with its boxes there: it takes the jump waiting for it. Returns the function that lets it go. */
export function attachPage(page: PageHost): () => void {
  host = page;
  const waiting = pending;
  pending = null;
  if (waiting?.pageId === page.pageId) reveal(page, waiting);
  return () => {
    if (host === page) host = null;
  };
}

function reveal(page: PageHost, jump: Jump): void {
  const scroller = page.scroller();
  const frame = jump.boxId ? page.frame(jump.boxId) : null;
  if (!jump.boxId || !frame) {
    // The title matched (or the box went meanwhile): the page from its top
    scroller?.scrollTo({ top: 0, left: 0 });
    page.focusPage();
    return;
  }
  if (!page.find(jump.query, jump.terms, jump.boxId, frame)) {
    if (scroller) scrollIntoPage(scroller, frame.getBoundingClientRect(), true);
    frame.focus({ preventScroll: true });
  }
  flash(frame);
}

/** How long a found box's ring shows. */
const FLASH_MS = 1600;
const flashes = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();

/** The box's ring shows for a moment (with motion, it pulses; reduced, it just shows and goes). */
function flash(frame: HTMLElement): void {
  const was = flashes.get(frame);
  if (was) clearTimeout(was);
  frame.classList.remove('is-found');
  // Restarted: the class off and on again in one frame doesn't replay an animation without a style read between
  void frame.offsetWidth;
  frame.classList.add('is-found');
  flashes.set(
    frame,
    setTimeout(() => {
      frame.classList.remove('is-found');
      flashes.delete(frame);
    }, FLASH_MS)
  );
}

/** Room kept clear at the top of the view, under the find bar. */
const TOP_ROOM = 72;
const EDGE_ROOM = 32;

/**
 * Scroll the page so a rectangle (client coordinates) is in view: left
 * alone when it already is, else centred; a box taller than the view
 * (`box`) is brought in at its top.
 */
export function scrollIntoPage(scroller: HTMLElement, rect: { top: number; bottom: number; left: number; right: number }, box = false): void {
  const view = scroller.getBoundingClientRect();
  const top = view.top + TOP_ROOM;
  const bottom = view.bottom - EDGE_ROOM;
  let dy = 0;
  if (rect.top < top || rect.bottom > bottom) {
    const tall = rect.bottom - rect.top > bottom - top;
    dy = box && tall ? rect.top - top : (rect.top + rect.bottom) / 2 - (view.top + view.bottom) / 2;
  }
  let dx = 0;
  if (rect.left < view.left + EDGE_ROOM || rect.right > view.right - EDGE_ROOM) {
    const wide = rect.right - rect.left > view.width - 2 * EDGE_ROOM;
    dx = wide ? rect.left - view.left - EDGE_ROOM : (rect.left + rect.right) / 2 - (view.left + view.right) / 2;
  }
  if (dx || dy) scroller.scrollBy({ left: dx, top: dy });
}

// ---- Snippets ----

const MARK_START = '\u0002';
const MARK_END = '\u0003';

export type SnippetPart = { text: string; mark: boolean };

/** Between one diagram label and the next, on one line. */
const LABEL_GAP = ' · ';

const count = (text: string, ch: string) => text.split(ch).length - 1;

/**
 * Code on one line: the line with the most matches, the first of them on a
 * tie (and the next lines, while a match runs on), its spacing kept, tabs as
 * two spaces.
 */
function codeLine(snippet: string): string {
  const lines = snippet.split('\n');
  let first = 0;
  lines.forEach((line, i) => {
    if (count(line, MARK_START) > count(lines[first], MARK_START)) first = i;
  });
  const taken: string[] = [];
  let open = 0;
  for (const line of lines.slice(first)) {
    taken.push(line);
    open += count(line, MARK_START) - count(line, MARK_END);
    if (open <= 0) break;
  }
  return taken.join(' ').replace(/\t/g, '  ').trimEnd();
}

/**
 * A snippet as parts to draw, each a run of plain or marked text, its
 * markers gone. Text and titles run on with white space as single spaces;
 * code shows the line that matched, as it is written; diagram labels run
 * on one line, a dot between labels. More than `lead` characters before the
 * first mark are cut to their end, behind an ellipsis, so the mark shows in
 * a one-line snippet.
 */
export function snippetParts(snippet: string, kind: SearchHitKind = 'text', lead = 48): SnippetPart[] {
  const flat =
    kind === 'code'
      ? codeLine(snippet)
      : kind === 'diagram'
        ? snippet
            .split('\n')
            .map((label) => label.replace(/\s+/g, ' ').trim())
            .filter(Boolean)
            .join(LABEL_GAP)
        : snippet.replace(/\s+/g, ' ');
  const parts: SnippetPart[] = [];
  let mark = false;
  let run = '';
  const push = () => {
    if (run) parts.push({ text: run, mark });
    run = '';
  };
  for (const ch of flat) {
    if (ch === MARK_START || ch === MARK_END) {
      push();
      mark = ch === MARK_START;
    } else {
      run += ch;
    }
  }
  push();
  const first = parts[0];
  if (first && !first.mark && parts.length > 1 && first.text.length > lead) {
    parts[0] = { text: `…${first.text.slice(-lead).replace(/^\S*\s/, '')}`, mark: false };
  }
  return parts;
}

/** The words a snippet marks, each once. */
export function markedTerms(snippet: string): string[] {
  return [...new Set(snippetParts(snippet, 'text', Infinity).filter((p) => p.mark).map((p) => p.text))];
}
