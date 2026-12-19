<!--
  The open section's pages as a tree: subpages indented under their page and
  folding away with its twisty. "New page" (the + in the head, or the button
  in an empty section) adds one at the end.

  Keys, as a tree: Up and Down move, Home and End go to the ends, Right opens
  a page's subpages (then goes to the first), Left folds them (or goes to the
  page above it), Enter opens. Alt+Shift+Up and Down move the page among its
  siblings; F2 renames; Shift+F10 or the menu key opens its menu. The
  column is a navigation landmark named "Pages".

  Rows are dragged with the pointer (dragReorder.ts) to reorder, a step right
  or left to nest or un-nest, or onto another section.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import type { Id, Page } from '@daedalus/shared';
  import { keyShortcuts, shortcutLabel } from '../lib/keyboard.ts';
  import type { RowMenuAt } from '../types.ts';
  import Button from '../ui/Button.svelte';
  import IconButton from '../ui/IconButton.svelte';
  import { dragReorder, type DragReorderOptions } from './dragReorder.ts';
  import PageRow from './PageRow.svelte';
  import type { FlatRow } from './tree.ts';

  interface Props {
    /** The open section, whose pages these are. */
    sectionId: Id | null;
    rows: FlatRow[];
    currentId: Id | null;
    collapsed: Set<Id>;
    /** No section open: nothing to add a page to. */
    disabled: boolean;
    editing: Id | null;
    drag: DragReorderOptions;
    onopen: (page: Page) => void;
    ontoggle: (page: Page, open?: boolean) => void;
    onmenu: (page: Page, at: RowMenuAt) => void;
    onrename: (page: Page) => void;
    onsibling: (page: Page, step: -1 | 1) => void;
    oncreate: () => void;
    onsave: (page: Page, title: string) => void;
    oncancel: () => void;
  }

  let { sectionId, rows, currentId, collapsed, disabled, editing, drag, onopen, ontoggle, onmenu, onrename, onsibling, oncreate, onsave, oncancel }: Props =
    $props();

  let list = $state<HTMLUListElement>();

  /** The row that takes Tab into the tree: the one last focused, else the open page, else the first. */
  let focusId = $state<Id | null>(null);
  const tabStop = $derived(
    rows.some((r) => r.page.id === focusId) ? focusId : rows.some((r) => r.page.id === currentId) ? currentId : (rows[0]?.page.id ?? null)
  );

  // A new section's list starts again from its open page (a move within the list keeps the tab stop)
  $effect(() => {
    void sectionId;
    untrack(() => (focusId = null));
  });

  function focusRow(id: Id | undefined) {
    if (!id) return;
    focusId = id;
    list?.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`)?.focus();
  }

  function parentRow(row: FlatRow): FlatRow | undefined {
    return rows.find((r) => r.page.id === row.page.parentPageId);
  }

  function onkey(e: KeyboardEvent, row: FlatRow) {
    const i = rows.indexOf(row);
    const open = row.children > 0 && !collapsed.has(row.page.id);
    const plain = !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey;
    if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      onsibling(row.page, e.key === 'ArrowUp' ? -1 : 1);
    } else if ((e.key === 'F10' && e.shiftKey) || e.key === 'ContextMenu') {
      e.preventDefault();
      onmenu(row.page, { anchor: e.currentTarget as HTMLElement });
    } else if (!plain) {
      return;
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      focusRow(rows[i + 1]?.page.id);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      focusRow(rows[i - 1]?.page.id);
    } else if (e.key === 'Home') {
      e.preventDefault();
      focusRow(rows[0]?.page.id);
    } else if (e.key === 'End') {
      e.preventDefault();
      focusRow(rows.at(-1)?.page.id);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      if (row.children && !open) ontoggle(row.page, true);
      else if (open) focusRow(rows[i + 1]?.page.id);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      if (open) ontoggle(row.page, false);
      else focusRow(parentRow(row)?.page.id);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onopen(row.page);
    } else if (e.key === 'F2') {
      e.preventDefault();
      onrename(row.page);
    }
  }
</script>

<nav class="pg-col" aria-labelledby="pg-title">
  <div class="col-head">
    <h2 class="col-title" id="pg-title">Pages</h2>
    {#if !disabled}
      <IconButton
        size="sm"
        icon="add"
        iconSize={20}
        ariaLabel="New page"
        tip="New page"
        tipHint={shortcutLabel('newPage')}
        keyshortcuts={keyShortcuts('newPage')}
        onclick={oncreate}
      />
    {/if}
  </div>
  <ul class="pg-list" role="tree" aria-label="Pages" bind:this={list} use:dragReorder={drag}>
    {#each rows as row (row.page.id)}
      <PageRow
        {row}
        current={row.page.id === currentId}
        expanded={!collapsed.has(row.page.id)}
        focusable={row.page.id === tabStop}
        editing={row.page.id === editing}
        {onopen}
        ontoggle={(page) => ontoggle(page)}
        onmenu={(page, anchor, at) => onmenu(page, { anchor, at })}
        {onkey}
        onfocus={(page) => (focusId = page.id)}
        {onsave}
        {oncancel}
      />
    {/each}
  </ul>
  {#if !disabled && rows.length === 0}
    <div class="empty">
      <Button variant="text" small icon="add" onclick={oncreate}>New page</Button>
    </div>
  {/if}
</nav>

<style>
  .pg-col {
    position: relative;
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
  }

  .col-head {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: space-between;
    height: 56px;
    padding: 0 8px 0 20px;
  }

  .col-title {
    font: 500 14px/20px var(--font-ui);
    color: var(--md-sys-color-on-surface-variant);
    white-space: nowrap;
  }

  .pg-list {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-height: 0;
    margin: 0;
    padding: 0 8px 12px;
    overflow-y: auto;
    list-style: none;
  }

  .pg-list:global([data-dragging]) {
    cursor: grabbing;
  }

  .empty {
    padding: 0 8px;
  }

  /* ---- While dragging a page, notebook or section (the layer lives at the end of <body>) ---- */
  :global(.drag-layer) {
    position: fixed;
    inset: 0;
    z-index: 95;
    pointer-events: none;
  }

  /* The copy of the row that follows the pointer, lifted (a list item out of its list: no marker) */
  :global(.drag-ghost) {
    display: block;
    list-style: none;
    border-radius: var(--shape-full);
    background: var(--sheet);
    box-shadow: var(--elev-2);
    transition: box-shadow var(--dur-short4) var(--ease-standard);
  }

  :global(.drag-ghost.is-up) {
    box-shadow: var(--elev-4);
  }

  :global(.drag-ghost .row-more) {
    display: none;
  }

  /* The row being dragged, and its subpages, wait dimmed in place */
  :global([data-drag-src]) {
    opacity: 0.38;
  }

  /* Where the row would drop: a primary line from the depth it would land at, with a ring at its start */
  :global(.drop-line) {
    position: fixed;
    height: 2px;
    margin-top: -1px;
    border-radius: 1px;
    background: var(--md-sys-color-primary);
    transition:
      left var(--dur-short2) var(--ease-standard),
      width var(--dur-short2) var(--ease-standard);
  }

  :global(.drop-line)::before {
    content: '';
    position: absolute;
    top: -3px;
    left: -8px;
    width: 8px;
    height: 8px;
    box-sizing: border-box;
    border: 2px solid var(--md-sys-color-primary);
    border-radius: 50%;
  }

  /* A drop that would go past two levels: the line in the danger colour, broken */
  :global(.drop-line.is-refused) {
    background: repeating-linear-gradient(90deg, var(--danger-text) 0 6px, transparent 6px 10px);
  }

  :global(.drop-line.is-refused)::before {
    border-color: var(--danger-text);
  }

  :global(html.is-dragging),
  :global(html.is-dragging *) {
    cursor: grabbing !important;
  }

  :global(html.is-resizing),
  :global(html.is-resizing *) {
    cursor: col-resize !important;
    user-select: none;
  }
</style>
