<!--
  Find on the page (Ctrl+F, ⌘F on a Mac): a bar in the sheet bar's row, in
  the insert tools' place (the sheet hides them while it is open) and before
  the page menu, so it covers neither the title nor a box. It holds "Find on
  page", the count ("2 of 7", or "No matches") and the previous, next and
  close buttons. The browser's own find can't see code lines
  CodeMirror hasn't drawn, so this one goes through the boxes' documents
  (find.ts): text and code alike, case-insensitive, in page order.

  - Typing finds as you go and brings the first match into view; Enter and
    Shift+Enter step to the next and previous match (round from the last to
    the first), stepping into a code block far down the page that is still a
    plain preview. Escape closes it: the marks go and focus goes back to where
    it was when it opened.
  - It opens on the text selected on the page, when that is a short piece of
    one line; else on what it last found on this page. From search (Ctrl+F
    there), it opens on search's query.
  - Matches follow the page while it is open: typing in a box, a box moved or
    a change from elsewhere finds again, keeping the current match's place.
  - Nothing it does changes a document or sends anything to be saved.
  - Opening a search result runs it too (jump.ts), on the result's box.
-->
<script lang="ts">
  import { tick, untrack } from 'svelte';
  import type { Id } from '@daedalus/shared';
  import type { BoxEditorHandle } from '../editor/createBoxEditor.ts';
  import type { PageBoxes } from '../page/boxes.svelte.ts';
  import type { Match } from '../types.ts';
  import Icon from '../ui/Icon.svelte';
  import IconButton from '../ui/IconButton.svelte';
  import { findPattern, findTerms, revealCode, showFind, type Findable } from './find.ts';
  import { scrollIntoPage } from './jump.ts';

  interface Props {
    model: PageBoxes;
    editors: Map<Id, BoxEditorHandle>;
    scroller: HTMLElement | null;
    /** Focus on the page itself, when what had it is gone. */
    onfocuspage: () => void;
    /** Where it goes in the document: the sheet bar's place before Page options, so the Tab order is the order it shows in. */
    host?: HTMLElement | null;
  }

  let { model, editors, scroller, onfocuspage, host = null }: Props = $props();

  /** Into its host while it has one. */
  function placeIn(node: HTMLElement, into: HTMLElement | null) {
    into?.append(node);
    return {
      update: (next: HTMLElement | null) => next?.append(node),
      destroy: () => node.remove(),
    };
  }

  /** How long typing (in the bar, or on the page) rests before finding again. */
  const TYPING_MS = 80;
  const PAGE_MS = 150;
  /** The longest selection that opens the bar on itself. */
  const PICK_MAX = 200;

  let isOpen = $state(false);
  let query = $state('');
  /** Words to find instead of the query as typed (a search result's), until the query is edited. */
  let terms = $state.raw<string[] | null>(null);
  let matches = $state.raw<Match[]>([]);
  let index = $state(0);
  let root = $state<HTMLDivElement>();
  let input = $state<HTMLInputElement>();
  /** Where focus goes when it closes. */
  let returnTo: HTMLElement | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  /** What the waiting find does once it runs: bring the first match into view (typing), or keep the current one's place. */
  let waiting: 'first' | 'keep' | null = null;

  const active = $derived(terms ?? (query ? [query] : []));
  const pattern = $derived(findPattern(active));
  const counter = $derived(!query ? '' : matches.length ? `${index + 1} of ${matches.length}` : 'No matches');

  function boxes(): Findable[] {
    return [...model.boxes.values()].map((b) => ({ id: b.id, x: b.x, y: b.y, doc: editors.get(b.id)?.view.state.doc ?? b.doc }));
  }

  /** Every box's marks as they are now, the current match among them. */
  function show() {
    const current = matches[index] ?? null;
    const byBox = new Map<Id, Match[]>();
    for (const m of matches) {
      const list = byBox.get(m.boxId);
      if (list) list.push(m);
      else byBox.set(m.boxId, [m]);
    }
    for (const [id, editor] of editors) showFind(editor, pattern, byBox.get(id) ?? [], current);
  }

  function clearMarks() {
    for (const editor of editors.values()) showFind(editor, null, [], null);
  }

  /** The current match in view: a code block's own scrolling, or the page's for text. */
  function revealCurrent() {
    const m = matches[index];
    const editor = m ? editors.get(m.boxId) : undefined;
    if (!m || !editor) return;
    if (m.kind === 'code') {
      revealCode(editor, m);
      return;
    }
    const el = editor.view.dom.querySelector('.find-hit.is-current');
    if (el && scroller) scrollIntoPage(scroller, el.getBoundingClientRect());
  }

  /** Find again now: the first match (typing), or the one at the current match's place (the page changed). */
  function find(how: 'first' | 'keep') {
    if (timer) clearTimeout(timer);
    timer = null;
    waiting = null;
    const was = matches[index] ?? null;
    const next = findTerms(boxes(), active);
    matches = next;
    if (how === 'first' || !was) index = 0;
    else {
      const same = next.findIndex((m) => m.boxId === was.boxId && m.from >= was.from);
      index = same >= 0 ? same : Math.min(index, Math.max(0, next.length - 1));
    }
    show();
    if (how === 'first') revealCurrent();
  }

  function later(how: 'first' | 'keep', ms: number) {
    // A find that brings a match into view isn't turned into one that doesn't
    waiting = waiting === 'first' ? 'first' : how;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => find(waiting ?? how), ms);
  }

  // The page changed while open (typing in a box, a box moved, a change from elsewhere): find again, in place
  $effect(() => {
    if (!isOpen) return;
    for (const box of model.boxes.values()) void box;
    untrack(() => later('keep', PAGE_MS));
  });

  $effect(() => () => {
    if (timer) clearTimeout(timer);
  });

  /** Text selected on the page, when it is a short piece of one line. */
  function picked(): string | null {
    const sel = document.getSelection();
    const text = sel?.toString() ?? '';
    if (!text || text.length > PICK_MAX || /[\r\n]/.test(text)) return null;
    return sel?.anchorNode && scroller?.contains(sel.anchorNode) ? text : null;
  }

  async function focusInput() {
    await tick();
    input?.focus();
    input?.select();
  }

  /**
   * Open (Ctrl+F): on `query` when given (search's), else on the text
   * selected on the page, else on what it last found. Open already, it
   * takes focus again. Focus goes back to `returnTo` (else to what had it)
   * when it closes.
   */
  export function open(opts: { query?: string; returnTo?: HTMLElement | null } = {}) {
    const from = document.activeElement;
    if (opts.returnTo !== undefined) returnTo = opts.returnTo;
    else if (from instanceof HTMLElement && from !== document.body && !root?.contains(from)) returnTo = from;
    else if (!isOpen) returnTo = null;
    const text = opts.query ? opts.query : picked();
    const fresh = text !== null && (text !== query || terms !== null);
    if (text !== null) {
      query = text;
      terms = null;
    }
    isOpen = true;
    void focusInput();
    find(fresh ? 'first' : 'keep');
  }

  /**
   * Opened on a search result: the query found in its box, word for word,
   * else the words its snippet marked; the first match in the box current.
   * False, and nothing changed, when the box shows neither.
   */
  export function jump(q: string, words: string[], boxId: Id, back: HTMLElement): boolean {
    const all = boxes();
    let use: string[] | null = null;
    let found = q ? findTerms(all, [q]) : [];
    if (!found.some((m) => m.boxId === boxId)) {
      found = words.length ? findTerms(all, words) : [];
      if (!found.some((m) => m.boxId === boxId)) return false;
      use = words;
    }
    if (timer) clearTimeout(timer);
    timer = null;
    waiting = null;
    query = q || words.join(' ');
    terms = use;
    matches = found;
    index = found.findIndex((m) => m.boxId === boxId);
    returnTo = back;
    isOpen = true;
    show();
    revealCurrent();
    void focusInput();
    return true;
  }

  /** Close: the marks go, focus goes back to where it was. */
  export function close() {
    if (!isOpen) return;
    if (timer) clearTimeout(timer);
    timer = null;
    waiting = null;
    isOpen = false;
    clearMarks();
    matches = [];
    const back = returnTo;
    returnTo = null;
    if (back?.isConnected) back.focus({ preventScroll: true });
    else onfocuspage();
  }

  function step(dir: 1 | -1) {
    // What waited to be found first, so the step is from the page as it is
    if (timer) find(waiting ?? 'keep');
    const n = matches.length;
    if (!n) return;
    index = (index + dir + n) % n;
    show();
    revealCurrent();
  }

  function typed() {
    query = input?.value ?? '';
    terms = null;
    later('first', TYPING_MS);
  }

  function keydown(e: KeyboardEvent) {
    if (e.isComposing) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === 'Enter' && e.target === input && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      step(e.shiftKey ? -1 : 1);
    }
  }
</script>

{#if isOpen}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div bind:this={root} use:placeIn={host} class="find-bar" role="search" aria-label="Find on page" data-enter onkeydown={keydown}>
    <Icon name="search" size={20} />
    <input
      bind:this={input}
      type="text"
      aria-label="Find on page"
      placeholder="Find on page"
      value={query}
      spellcheck="false"
      autocomplete="off"
      oninput={typed}
    />
    <span class="fb-count" class:is-none={!!query && !matches.length} aria-live="polite">{counter}</span>
    <span class="fb-rule" aria-hidden="true"></span>
    <IconButton size="sm" icon="keyboard_arrow_up" ariaLabel="Previous match" tip="Previous match" tipHint="Shift+Enter" onclick={() => step(-1)} />
    <IconButton size="sm" icon="keyboard_arrow_down" ariaLabel="Next match" tip="Next match" tipHint="Enter" onclick={() => step(1)} />
    <IconButton size="sm" icon="close" ariaLabel="Close find" tip="Close find" tipHint="Esc" onclick={close} />
  </div>
{/if}

<style>
  /* In the sheet bar's row (56 px high): its 12 px end padding, the page menu's 40 px button and the row's 8 px gap
     to the right, the panel button's room to the left */
  .find-bar {
    position: absolute;
    top: 4px;
    right: 60px;
    z-index: 5;
    display: flex;
    align-items: center;
    gap: 2px;
    width: min(440px, calc(100% - 120px));
    height: 48px;
    padding: 0 4px 0 16px;
    border-radius: var(--shape-full);
    background: var(--menu-bg);
    box-shadow: var(--elev-3);
    color: var(--md-sys-color-on-surface-variant);
    animation: fb-in var(--dur-short4) var(--ease-emphasized-decel);
  }

  .find-bar > :global(.i) {
    margin-right: 10px;
  }

  input {
    flex: 1 1 auto;
    min-width: 0;
    height: 100%;
    padding: 0;
    border: 0;
    outline: 0;
    background: transparent;
    font: 400 16px/24px var(--font-ui);
    color: var(--md-sys-color-on-surface);
  }

  input::placeholder {
    color: var(--md-sys-color-on-surface-3);
  }

  /* The bar shows keyboard focus as a ring, not the field inside it */
  .find-bar:has(input:focus-visible) {
    box-shadow: var(--elev-3), inset 0 0 0 2px var(--md-sys-color-primary);
  }

  .fb-count {
    flex: none;
    padding: 0 8px;
    font: 500 14px/20px var(--font-ui);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .fb-count.is-none {
    color: var(--md-sys-color-on-surface-3);
  }

  .fb-rule {
    flex: none;
    width: 1px;
    height: 24px;
    margin: 0 4px;
    background: var(--md-sys-color-outline-variant);
  }

  @keyframes fb-in {
    from {
      opacity: 0;
      transform: translateY(-8px);
    }
  }

  /* The matches, in text and in code: the match highlight, the current one a step stronger; the text's own
     colours (a highlight, a link, code tokens) give way to it so it reads at AA */
  :global(.find-hit) {
    border-radius: 2px;
    background: var(--mark-bg);
    color: var(--mark-fg);
  }

  :global(.find-hit.is-current) {
    background: var(--mark-cur-bg);
    color: var(--mark-cur-fg);
    box-shadow: 0 0 0 1px var(--mark-cur-fg);
  }

  :global(:is(.ProseMirror, .cm-content) .find-hit *) {
    background: transparent;
    color: inherit;
  }
</style>
