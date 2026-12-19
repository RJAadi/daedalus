<!--
  Search (Ctrl+E, ⌘E on a Mac, or the top bar's search bar): a docked panel
  that opens out of the search bar, over all notes, page titles, text, code
  and diagram labels alike. It holds the field ("Search notes"), the scope
  chips ("All notebooks", "This notebook", "This section"), the results and
  a footer naming the keys.

  - Nothing typed, it lists the recent pages (in the scope), the most
    recently changed first. A query with nothing found says so, naming it
    ("No matches for “zephyr”"), with "Search all notebooks" while a scope
    chip narrows it. Once an answer has rested a moment, a polite status
    says the count ("3 results") or that nothing matched. A search that
    fails says so alone, without the rows of the one before.
  - A result whose page is no longer in the tree (gone to Trash, deleted,
    also while the results show) isn't listed.
  - Each result shows its page's title, "Notebook › Section" and a snippet
    with what matched marked (the server's markers become <mark> elements
    through text, never as HTML). Its icon says what matched: text (or the
    title), code or a diagram's labels. Code shows in the code font on the
    code surface, the line that matched; labels follow "Diagram labels:".
  - All keys: Up and Down move through the results, Enter opens the one
    shown active (its page, scrolled to its box, with the matches marked:
    jump.ts), Ctrl+F (⌘F) finds the query on the open page instead, Tab
    goes round the panel's controls (the chips are one stop, the arrows
    move along them), Escape closes it and focus goes back to where it was.
    A press outside closes it too. Closed, it drops any answer still on its
    way, so an Enter that waited for one opens nothing.
-->
<script lang="ts">
  import { onMount, tick } from 'svelte';
  import type { Page, SearchHit, SearchHitKind } from '@daedalus/shared';
  import { api, ApiError } from '../lib/api.ts';
  import { isMac, shortcutLabel } from '../lib/keyboard.ts';
  import { app } from '../lib/state.svelte.ts';
  import Chip from '../ui/Chip.svelte';
  import Icon from '../ui/Icon.svelte';
  import IconButton from '../ui/IconButton.svelte';
  import { trapTab } from '../ui/focus.ts';
  import { openHit, openPage, snippetParts, type SnippetPart } from './jump.ts';

  interface Props {
    /** A page is open: Ctrl+F from here finds the query on it. */
    canFind: boolean;
    onclose: () => void;
    /** Ctrl+F from here: find the query on the open page; focus goes back to `back` when find closes. */
    onfind: (query: string, back: HTMLElement | null) => void;
  }

  let { canFind, onclose, onfind }: Props = $props();

  type Scope = 'all' | 'notebook' | 'section';
  type Row =
    | { id: string; kind: 'hit'; hit: SearchHit }
    | { id: string; kind: 'page'; page: Page; path: string };

  /** Each result's icon: what matched. */
  const KIND_ICON: Record<SearchHitKind, string> = { title: 'description', text: 'description', code: 'code', diagram: 'schema' };

  /** How long typing rests before searching. */
  const TYPING_MS = 120;
  /** How many recent pages show. */
  const RECENT = 8;
  const CONTROLS = 'button:not([disabled]):not([tabindex="-1"]), input';

  const uid = $props.id();
  let panel: HTMLDivElement;
  let input: HTMLInputElement;
  let list = $state<HTMLUListElement>();
  let query = $state('');
  let scope = $state<Scope>('all');
  /** The results shown, and the query and scope they answer; null before the first answer. */
  let answer = $state.raw<{ key: string; hits: SearchHit[] } | null>(null);
  let failed = $state(false);
  let active = $state(0);
  /** Enter pressed before the results for the query came: the first opens once they do. */
  let enterWaits = false;
  /** Escape or the back button: focus goes back to what had it. */
  let restore = false;
  let invoker: HTMLElement | null = null;
  /** Each search asked counts up; an answer to an older one, or one after search closed, is dropped. */
  let asks = 0;

  const q = $derived(query.trim());
  const where = $derived(app.current);
  const scopeArgs = $derived(
    scope === 'section' && where.sectionId ? { sectionId: where.sectionId } : scope === 'notebook' && where.notebookId ? { notebookId: where.notebookId } : {}
  );
  const key = $derived(`${scope}\u0000${q}`);

  const pathOf = (page: Page) => {
    const section = app.sections.get(page.sectionId);
    const notebook = section ? app.notebooks.get(section.notebookId) : undefined;
    return [notebook?.name, section?.name].filter(Boolean).join(' › ');
  };

  const recent = $derived.by(() => {
    const pages = [...app.pages.values()].filter((p) => {
      if (scope === 'section') return p.sectionId === where.sectionId;
      if (scope === 'notebook') return app.sections.get(p.sectionId)?.notebookId === where.notebookId;
      return true;
    });
    return pages.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0)).slice(0, RECENT);
  });

  const rows = $derived.by((): Row[] => {
    if (!q) return recent.map((page) => ({ id: `${uid}-r-${page.id}`, kind: 'page', page, path: pathOf(page) }));
    if (failed) return [];
    // A page gone from the tree (to Trash, or deleted) has nothing to open
    return (answer?.hits ?? []).flatMap((hit, i) => (app.pages.has(hit.pageId) ? [{ id: `${uid}-h-${i}`, kind: 'hit' as const, hit }] : []));
  });

  const answered = $derived(!q || answer?.key === key);
  /** The query the results shown answer (typing on, the next answer is still to come). */
  const answeredQuery = $derived(answer ? answer.key.slice(answer.key.indexOf('\u0000') + 1) : '');
  // No label over "No matches": it says it already
  const label = $derived(!rows.length ? '' : !q ? 'Recent pages' : rows.length === 1 ? '1 result' : `${rows.length} results`);
  const activeId = $derived(rows[active]?.id);

  // A row gone from under the active one (its page went to Trash): the last one left is active
  $effect(() => {
    if (active > 0 && active >= rows.length) active = Math.max(0, rows.length - 1);
  });

  /** What the status reads once the answer has rested: the count, or that nothing matched ("Couldn't search" is an alert). */
  const ANNOUNCE_MS = 500;
  const outcome = $derived(!q || failed || !answer ? '' : label || `No matches for “${answeredQuery}”`);
  let announced = $state('');
  $effect(() => {
    const text = outcome;
    const timer = setTimeout(() => (announced = text), ANNOUNCE_MS);
    return () => clearTimeout(timer);
  });

  // Typing rests, or the scope changes: search (an answer to an older query is dropped)
  $effect(() => {
    const ask = ++asks;
    const text = q;
    const args = scopeArgs;
    const answerKey = key;
    if (!text) {
      failed = false;
      active = 0;
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const hits = await api.search(text, args);
        if (ask !== asks) return;
        answer = { key: answerKey, hits };
        failed = false;
        active = 0;
        if (enterWaits) {
          enterWaits = false;
          if (rows[0]) choose(rows[0]);
        }
      } catch (error) {
        if (ask !== asks) return;
        enterWaits = false;
        if (!(error instanceof ApiError && error.status === 401)) failed = true;
      }
    }, TYPING_MS);
    return () => clearTimeout(timer);
  });

  onMount(() => {
    invoker = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    input.focus();
    // A press outside closes it; focus goes where the press put it
    const outside = (e: PointerEvent) => {
      if (!panel.contains(e.target as Node)) shut();
    };
    document.addEventListener('pointerdown', outside, true);
    return () => {
      drop();
      document.removeEventListener('pointerdown', outside, true);
      if (restore && invoker?.isConnected) invoker.focus({ preventScroll: true });
    };
  });

  /** No answer still on its way acts any more (an Enter that waited for one opens nothing). */
  function drop() {
    asks++;
    enterWaits = false;
  }

  /** Search closes: what it asked is dropped, then the app takes it away. */
  function shut() {
    drop();
    onclose();
  }

  function close() {
    restore = true;
    shut();
  }

  /** Open a result (its page, at its box) or a recent page. */
  function choose(row: Row) {
    shut();
    if (row.kind === 'page') openPage(row.page.id);
    else openHit(row.hit, q);
  }

  async function move(to: number) {
    if (!rows.length) return;
    active = Math.max(0, Math.min(rows.length - 1, to));
    await tick();
    list?.querySelector<HTMLElement>(`[id="${CSS.escape(rows[active].id)}"]`)?.scrollIntoView({ block: 'nearest' });
  }

  function inputKeys(e: KeyboardEvent) {
    if (e.isComposing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      void move(active + (e.key === 'ArrowDown' ? 1 : -1));
    } else if (e.key === 'Enter' && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      if (!answered) enterWaits = true;
      else if (rows[active]) choose(rows[active]);
    }
  }

  /** The panel's own keys: Escape, Tab kept inside, and the app's chords that mean something here. */
  function panelKeys(e: KeyboardEvent) {
    if (e.isComposing) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
      return;
    }
    if (trapTab(e, panel, CONTROLS)) return;
    const command = isMac() ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
    if (!command || e.altKey || e.shiftKey) return;
    const letter = e.key.toLowerCase();
    if (letter === 'e') {
      e.preventDefault();
      input.focus();
      input.select();
    } else if (letter === 'f' && canFind) {
      e.preventDefault();
      shut();
      onfind(q, invoker);
    }
  }

  // ---- The scope chips: one Tab stop, the arrows move along them ----

  const SCOPES: { value: Scope; label: string }[] = [
    { value: 'all', label: 'All notebooks' },
    { value: 'notebook', label: 'This notebook' },
    { value: 'section', label: 'This section' },
  ];
  const chips: HTMLButtonElement[] = $state([]);
  const usable = (s: Scope) => s === 'all' || (s === 'notebook' ? !!where.notebookId : !!where.sectionId);

  function chipKeys(e: KeyboardEvent, i: number) {
    const dir = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!dir) return;
    e.preventDefault();
    for (let n = 1; n <= SCOPES.length; n++) {
      const j = (i + dir * n + SCOPES.length) % SCOPES.length;
      if (!usable(SCOPES[j].value)) continue;
      scope = SCOPES[j].value;
      chips[j]?.focus();
      return;
    }
  }

  const mac = isMac();
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
  bind:this={panel}
  class="search-view"
  role="dialog"
  data-enter
  aria-modal="true"
  aria-label="Search"
  tabindex="-1"
  style:--pill-w="min(560px, 40vw)"
  onkeydown={panelKeys}
>
  <div class="sv-field">
    <IconButton icon="arrow_back" ariaLabel="Close search" tip="Close search" tipHint="Esc" onclick={close} />
    <input
      bind:this={input}
      bind:value={query}
      type="text"
      role="combobox"
      aria-label="Search notes"
      aria-expanded="true"
      aria-controls="{uid}-list"
      aria-autocomplete="list"
      aria-activedescendant={activeId}
      placeholder="Search notes"
      spellcheck="false"
      autocomplete="off"
      onkeydown={inputKeys}
    />
    {#if query}
      <IconButton
        icon="close"
        ariaLabel="Clear search"
        tip="Clear search"
        onclick={() => {
          query = '';
          input.focus();
        }}
      />
    {/if}
  </div>

  <div class="sv-scope" role="radiogroup" aria-label="Search in">
    {#each SCOPES as option, i (option.value)}
      <Chip
        role="radio"
        selected={scope === option.value}
        disabled={!usable(option.value)}
        tabindex={scope === option.value ? 0 : -1}
        bind:el={chips[i]}
        onclick={() => (scope = option.value)}
        onkeydown={(e) => chipKeys(e, i)}
      >
        {option.label}
      </Chip>
    {/each}
  </div>

  <div class="sv-body">
    <p class="vh" role="status" aria-live="polite">{announced}</p>
    {#if label}<p class="sv-label">{label}</p>{/if}
    {#if failed}
      <p class="sv-note" role="alert">Couldn’t search. Try again.</p>
    {:else if q && answer && !rows.length}
      <div class="sv-empty">
        <p class="sv-note">No matches for “{answeredQuery}”</p>
        {#if scope !== 'all'}
          <button type="button" class="sv-wider sl" onclick={() => (scope = 'all')}>Search all notebooks</button>
        {/if}
      </div>
    {/if}
    <!-- A snippet's runs: what matched as <mark>, all of it as text -->
    {#snippet marked(parts: SnippetPart[])}{#each parts as part, k (k)}{#if part.mark}<mark>{part.text}</mark>{:else}{part.text}{/if}{/each}{/snippet}
    <ul bind:this={list} id="{uid}-list" class="sv-list" role="listbox" aria-label={q ? 'Results' : 'Recent pages'}>
      {#each rows as row, i (row.id)}
        <!-- svelte-ignore a11y_click_events_have_key_events (the field's keys choose it: aria-activedescendant) -->
        <li
          id={row.id}
          class="sv-row"
          class:is-active={i === active}
          role="option"
          aria-selected={i === active}
          onpointermove={() => (active = i)}
          onclick={() => choose(row)}
        >
          {#if row.kind === 'page'}
            <span class="sv-icon" aria-hidden="true"><Icon name="description" size={20} /></span>
            <span class="sv-text">
              <span class="sv-title">{row.page.title || 'Untitled page'}</span>
              <span class="sv-path">{row.path}</span>
            </span>
          {:else}
            {@const hit = row.hit}
            <span class="sv-icon" aria-hidden="true"><Icon name={KIND_ICON[hit.kind]} size={20} /></span>
            <span class="sv-text">
              {#if hit.boxId}
                <span class="sv-title">{hit.title || 'Untitled page'}</span>
                <span class="sv-path">{hit.path.join(' › ')}</span>
                {#if hit.kind === 'code'}
                  <code class="sv-code">{@render marked(snippetParts(hit.snippet, 'code'))}</code>
                {:else}
                  <span class="sv-snippet"
                    >{#if hit.kind === 'diagram'}{'Diagram labels: '}{/if}{@render marked(snippetParts(hit.snippet, hit.kind))}</span
                  >
                {/if}
              {:else}
                <span class="sv-title">{@render marked(snippetParts(hit.snippet, 'title'))}</span>
                <span class="sv-path">{hit.path.join(' › ')}</span>
              {/if}
            </span>
          {/if}
        </li>
      {/each}
    </ul>
  </div>

  {#if rows.length || canFind}
    <div class="sv-keys" aria-hidden="true">
      {#if rows.length}<span><kbd>Enter</kbd> opens the result</span>{/if}
      {#if canFind}<span><kbd>{shortcutLabel('find', mac)}</kbd> finds on this page</span>{/if}
    </div>
  {/if}
</div>

<style>
  .search-view {
    position: fixed;
    top: 8px;
    left: calc(var(--nb-w) + 16px);
    z-index: 80;
    display: flex;
    flex-direction: column;
    width: min(720px, calc(100vw - var(--nb-w) - 24px));
    max-height: calc(100vh - 16px);
    overflow: hidden;
    border-radius: var(--shape-xl);
    background: var(--menu-bg);
    box-shadow: var(--elev-5);
    color: var(--md-sys-color-on-surface);
    /* Primary that reads at AA on this raised surface (theme/roles.ts raisedPrimary) */
    --md-sys-color-primary: var(--primary-raised);
    outline: 0;
    clip-path: inset(0 round var(--shape-xl));
    /* It opens out of the top bar's search bar: from the bar's own shape to the whole panel */
    animation: sv-open var(--dur-medium2) var(--ease-emphasized-decel);
  }

  @keyframes sv-open {
    from {
      clip-path: inset(0 calc(100% - 8px - var(--pill-w)) calc(100% - 48px) 8px round 24px);
    }
  }

  .sv-field {
    display: flex;
    flex: none;
    align-items: center;
    gap: 4px;
    height: 56px;
    padding: 0 4px;
    border-bottom: 1px solid var(--md-sys-color-outline-variant);
  }

  .sv-field input {
    flex: 1 1 auto;
    min-width: 0;
    height: 100%;
    padding: 0 4px;
    border: 0;
    outline: 0;
    background: transparent;
    font: 400 16px/24px var(--font-ui);
    color: var(--md-sys-color-on-surface);
  }

  .sv-field input::placeholder {
    color: var(--md-sys-color-on-surface-3);
  }

  .sv-scope {
    display: flex;
    flex: none;
    flex-wrap: wrap;
    gap: 8px;
    padding: 12px 16px 8px;
  }

  .sv-body {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    padding: 4px 8px 8px;
  }

  .sv-label {
    padding: 8px 16px 4px;
    font: 500 12px/16px var(--font-ui);
    color: var(--md-sys-color-on-surface-variant);
  }

  .sv-list {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .sv-row {
    display: flex;
    align-items: flex-start;
    gap: 16px;
    padding: 10px 16px;
    border-radius: var(--shape-lg);
    cursor: pointer;
  }

  .sv-row.is-active {
    background: var(--md-sys-color-secondary-container);
    color: var(--md-sys-color-on-secondary-container);
  }

  .sv-icon {
    display: grid;
    flex: none;
    place-items: center;
    width: 40px;
    height: 40px;
    border-radius: var(--shape-md);
    background: var(--md-sys-color-surface-container);
    color: var(--md-sys-color-on-surface-variant);
  }

  .sv-text {
    display: grid;
    flex: 1 1 auto;
    min-width: 0;
    gap: 0;
  }

  .sv-title,
  .sv-path,
  .sv-snippet {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .sv-title {
    font: 500 16px/24px var(--font-ui);
  }

  .sv-path {
    font: 400 12px/16px var(--font-ui);
    color: var(--md-sys-color-on-surface-variant);
  }

  .sv-row.is-active .sv-path {
    color: inherit;
  }

  .sv-snippet {
    margin-top: 6px;
    font: 400 14px/20px var(--font-ui);
  }

  /* Code as it is written, one line, on the code surface: the code font is for code only */
  .sv-code {
    display: block;
    margin-top: 8px;
    padding: 6px 12px;
    overflow: hidden;
    border-radius: var(--shape-sm);
    background: var(--code-bg);
    color: var(--md-sys-color-on-surface);
    font: 400 13px/20px var(--font-code);
    font-variant-ligatures: none;
    text-overflow: ellipsis;
    white-space: pre;
    tab-size: 2;
  }

  mark {
    border-radius: 2px;
    background: var(--mark-bg);
    color: var(--mark-fg);
  }

  .sv-empty {
    display: grid;
    justify-items: start;
    gap: 8px;
    padding: 8px 16px 12px;
  }

  .sv-note {
    padding: 8px 16px;
    font: 400 16px/24px var(--font-ui);
    color: var(--md-sys-color-on-surface-variant);
  }

  .sv-empty .sv-note {
    padding: 0;
  }

  .sv-wider {
    height: 32px;
    padding: 0 12px;
    margin-left: -12px;
    border: 0;
    border-radius: var(--shape-full);
    background-color: transparent;
    font: 500 14px/20px var(--font-ui);
    color: var(--md-sys-color-primary);
    --sl-c: var(--md-sys-color-primary);
  }

  .sv-keys {
    display: flex;
    flex: none;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 24px;
    padding: 12px 24px;
    border-top: 1px solid var(--md-sys-color-outline-variant);
    font: 400 13px/20px var(--font-ui);
    color: var(--md-sys-color-on-surface-variant);
  }

  .sv-keys span {
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }

  kbd {
    display: inline-grid;
    place-items: center;
    height: 20px;
    padding: 0 6px;
    border-radius: var(--shape-xs);
    background: var(--md-sys-color-surface-container);
    color: var(--md-sys-color-on-surface-variant);
  }
</style>
