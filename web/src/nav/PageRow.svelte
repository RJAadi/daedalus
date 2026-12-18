<!--
  One page in the pages list, a tree item: indented 16 px a level, with a
  twisty when it has subpages (they fold away and back), the title (or
  "Untitled page"), and a more button on hover. The open page sits on the
  sheet's white in primary text, as if it were part of the sheet. While being
  renamed, the title is a field in place.
-->
<script lang="ts">
  import type { Page } from '@daedalus/shared';
  import Icon from '../ui/Icon.svelte';
  import InlineName from './InlineName.svelte';
  import type { FlatRow } from './tree.ts';

  interface Props {
    row: FlatRow;
    current: boolean;
    expanded: boolean;
    /** The tree's one tab stop. */
    focusable: boolean;
    editing: boolean;
    onopen: (page: Page) => void;
    ontoggle: (page: Page) => void;
    onmenu: (page: Page, anchor: HTMLElement, at?: { x: number; y: number }) => void;
    onkey: (e: KeyboardEvent, row: FlatRow) => void;
    onfocus: (page: Page) => void;
    onsave: (page: Page, title: string) => void;
    oncancel: () => void;
  }

  let { row, current, expanded, focusable, editing, onopen, ontoggle, onmenu, onkey, onfocus, onsave, oncancel }: Props = $props();

  const page = $derived(row.page);
  const title = $derived(page.title || 'Untitled page');
</script>

<li
  class="pg-row"
  role="treeitem"
  data-id={page.id}
  data-depth={row.depth}
  aria-label={title}
  aria-level={row.depth + 1}
  aria-expanded={row.children ? expanded : undefined}
  aria-selected={current}
  tabindex={focusable ? 0 : -1}
  onclick={() => !editing && onopen(page)}
  oncontextmenu={(e) => {
    if (editing) return;
    e.preventDefault();
    onmenu(page, e.currentTarget, { x: e.clientX, y: e.clientY });
  }}
  onkeydown={(e) => e.target === e.currentTarget && onkey(e, row)}
  onfocus={(e) => e.target === e.currentTarget && onfocus(page)}
>
  <div class="pg-item sl" class:is-editing={editing} class:untitled={!page.title} style:--depth={row.depth}>
    <span
      class="pg-tw"
      class:is-leaf={!row.children}
      aria-hidden="true"
      data-no-drag
      onclick={(e) => {
        if (!row.children) return;
        e.stopPropagation();
        ontoggle(page);
      }}
    >
      <Icon name="keyboard_arrow_down" size={18} />
    </span>
    {#if editing}
      <InlineName value={page.title} label="Page title" allowEmpty onsave={(text) => onsave(page, text)} {oncancel} />
    {:else}
      <span class="pg-t">{title}</span>
    {/if}
  </div>
  {#if !editing}
    <button
      type="button"
      class="row-more"
      tabindex="-1"
      aria-label="More options for {title}"
      aria-haspopup="menu"
      onclick={(e) => {
        e.stopPropagation();
        onmenu(page, e.currentTarget);
      }}
    >
      <Icon name="more_vert" size={20} />
    </button>
  {/if}
</li>

<style>
  .pg-row {
    position: relative;
    flex: none;
    border-radius: var(--shape-full);
    outline: 0;
    user-select: none;
    list-style: none;
  }

  .pg-item {
    display: flex;
    align-items: center;
    gap: 4px;
    height: 40px;
    padding: 0 12px 0 calc(8px + var(--depth, 0) * 16px);
    border-radius: var(--shape-full);
    background-color: transparent;
    font: 400 14px/20px var(--font-ui);
    color: var(--md-sys-color-on-surface);
    white-space: nowrap;
    cursor: pointer;
  }

  .pg-row[aria-selected='true'] > .pg-item {
    background-color: var(--sheet);
    color: var(--md-sys-color-primary);
    font-weight: 500;
    --sl-c: var(--md-sys-color-primary);
  }

  .pg-item.untitled {
    color: var(--md-sys-color-on-surface-variant);
  }

  .pg-item.is-editing {
    cursor: auto;
    background-color: var(--sheet);
  }

  .pg-row:focus-visible > .pg-item {
    outline: 2px solid var(--md-sys-color-primary);
    outline-offset: -2px;
    --sl: 10%;
  }

  .pg-tw {
    display: grid;
    flex: none;
    place-items: center;
    width: 20px;
    height: 20px;
    border-radius: 50%;
    color: var(--md-sys-color-on-surface-3);
    transition: transform var(--dur-short4) var(--ease-emphasized);
  }

  .pg-tw:not(.is-leaf):hover {
    background: color-mix(in srgb, var(--md-sys-color-on-surface) 8%, transparent);
  }

  .pg-tw.is-leaf {
    visibility: hidden;
  }

  .pg-row[aria-expanded='false'] .pg-tw {
    transform: rotate(-90deg);
  }

  .pg-t {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .pg-row:hover > .pg-item:not(.is-editing) {
    padding-right: 40px;
  }

  .row-more {
    position: absolute;
    top: 4px;
    right: 4px;
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: transparent;
    color: var(--md-sys-color-on-surface-variant);
    opacity: 0;
    transition: opacity var(--dur-short2) linear;
  }

  .row-more:hover {
    background: color-mix(in srgb, var(--md-sys-color-on-surface) 8%, transparent);
  }

  .pg-row:hover > .row-more {
    opacity: 1;
  }

  /* The row being dragged, and its subpages, wait dimmed in place */
  .pg-row:global([data-drag-src]) {
    opacity: 0.38;
  }

  /* The copy that follows the pointer: the title alone, as wide as it needs */
  .pg-row:global(.drag-ghost) {
    position: fixed;
    width: max-content;
    margin: 0;
    background: var(--sheet);
    box-shadow: var(--elev-2);
    pointer-events: none;
    transition: box-shadow var(--dur-short4) var(--ease-standard);
  }

  .pg-row:global(.drag-ghost) .pg-item {
    padding: 0 16px;
  }

  .pg-row:global(.drag-ghost) .pg-tw {
    display: none;
  }

  .pg-row:global(.drag-ghost.is-up) {
    box-shadow: var(--elev-4);
  }

  .pg-row:global(.drag-ghost) .row-more {
    display: none;
  }

  /* While dragging, rows don't answer the pointer passing over them: the line says where the drop goes */
  :global(html.is-dragging) .pg-item.sl:hover {
    --sl: 0%;
  }

  :global(html.is-dragging) .pg-row:hover > .row-more {
    opacity: 0;
  }
</style>
