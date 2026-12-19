<!--
  The notebooks: an M3 navigation drawer on the frame, or a rail when
  collapsed. Each notebook is a pill with its colour's disc and initial; the
  open one takes the container fill. "New notebook" sits at the foot; its name
  is typed in place in a row at the end of the list. Under it, "Trash" with
  how many items are in it opens the Trash view (current while it is open).

  A row's menu (Rename, Colour, Delete) opens with a right-click, the row's
  more button (on hover, in the drawer), Shift+F10 or the menu key. F2
  renames. The list is one tab stop (the row focused last, else the open
  notebook); Up, Down, Home and End move between rows. A notebook is reordered by
  dragging it (`drag`), or with Alt+Shift+Up and Down. While a page is
  dragged, resting on a notebook opens its sections (`data-spring`).
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { FluentColorKey, Id, Notebook } from '@daedalus/shared';
  import type { NavMode } from '../lib/prefs.ts';
  import type { RowMenuAt } from '../types.ts';
  import Icon from '../ui/Icon.svelte';
  import { dragReorder, type DragReorderOptions } from './dragReorder.ts';
  import InlineName from './InlineName.svelte';
  import { rowKeys, tabStop } from './rowKeys.ts';

  interface Props {
    notebooks: Notebook[];
    currentId: Id | null;
    mode: NavMode;
    /** The notebook being renamed, or 'new' while one is being named. */
    editing: Id | 'new' | null;
    /** The colour a new notebook will take, for its disc while it is named. */
    newColour: FluentColorKey;
    onopen: (nb: Notebook) => void;
    onmenu: (nb: Notebook, at: RowMenuAt) => void;
    onrename: (nb: Notebook) => void;
    oncreate: () => void;
    onsave: (id: Id | 'new', name: string) => void;
    oncancel: () => void;
    /** Reordering by drag. */
    drag: DragReorderOptions;
    /** One place up or down (Alt+Shift+Up/Down). */
    onstep: (nb: Notebook, step: -1 | 1) => void;
    /** The column's resize handle, at its right edge. */
    edge?: Snippet;
    /** How many items are in Trash; whether the Trash view is open; open it. */
    trashCount?: number;
    trashOpen?: boolean;
    ontrash?: () => void;
  }

  let {
    notebooks,
    currentId,
    mode,
    editing,
    newColour,
    onopen,
    onmenu,
    onrename,
    oncreate,
    onsave,
    oncancel,
    drag,
    onstep,
    edge,
    trashCount = 0,
    trashOpen = false,
    ontrash,
  }: Props = $props();

  const trashLabel = $derived(trashCount ? `Trash, ${trashCount} ${trashCount === 1 ? 'item' : 'items'}` : 'Trash');

  const rail = $derived(mode === 'rail');
  let draft = $state('');

  const initial = (name: string) => ([...name.trim()][0] ?? '·').toLocaleUpperCase();

  let list: HTMLUListElement;

  /** The row focused last; with the open notebook, it decides the list's one tab stop. */
  let focusedId = $state<Id | null>(null);
  const stop = $derived(tabStop(notebooks, focusedId, currentId));

  function onrowkey(e: KeyboardEvent, nb: Notebook) {
    rowKeys(e, list, '.nb-item[data-id]', { step: (step) => onstep(nb, step), menu: (anchor) => onmenu(nb, { anchor }), rename: () => onrename(nb) });
  }
</script>

<nav class="nb-col" class:rail class:hidden={mode === 'hidden'} aria-label="Notebooks" data-nav-col>
  <div class="col-head nb-head"><h2 class="col-title">Notebooks</h2></div>
  <ul class="nb-list" bind:this={list} use:dragReorder={drag}>
    {#each notebooks as nb (nb.id)}
      <li class="nb-row">
        {#if editing === nb.id}
          <div class="nb-item is-editing" data-tone={nb.color}>
            <span class="nb-ind"><span class="nb-disc" aria-hidden="true">{initial(nb.name)}</span></span>
            <InlineName value={nb.name} label="Notebook name" onsave={(name) => onsave(nb.id, name)} {oncancel} />
          </div>
        {:else}
          <button
            type="button"
            class="nb-item sl"
            data-id={nb.id}
            data-spring={nb.id}
            data-tone={nb.color}
            aria-current={nb.id === currentId ? 'true' : undefined}
            tabindex={nb.id === stop ? 0 : -1}
            data-tip={rail ? nb.name : undefined}
            onfocus={() => (focusedId = nb.id)}
            onclick={() => onopen(nb)}
            oncontextmenu={(e) => {
              e.preventDefault();
              onmenu(nb, { anchor: e.currentTarget, at: { x: e.clientX, y: e.clientY } });
            }}
            onkeydown={(e) => onrowkey(e, nb)}
          >
            <span class="nb-ind"><span class="nb-disc" aria-hidden="true">{initial(nb.name)}</span></span>
            <span class="nb-name">{nb.name}</span>
          </button>
          {#if !rail}
            <button
              type="button"
              class="row-more"
              tabindex="-1"
              aria-label="More options for {nb.name}"
              aria-haspopup="menu"
              onclick={(e) => onmenu(nb, { anchor: e.currentTarget })}
            >
              <Icon name="more_vert" size={20} />
            </button>
          {/if}
        {/if}
      </li>
    {/each}
    {#if editing === 'new'}
      <li class="nb-row">
        <div class="nb-item is-editing" data-tone={newColour}>
          <span class="nb-ind"><span class="nb-disc" aria-hidden="true">{initial(draft)}</span></span>
          <InlineName
            value=""
            label="Notebook name"
            oninput={(text) => (draft = text)}
            onsave={(name) => {
              draft = '';
              onsave('new', name);
            }}
            oncancel={() => {
              draft = '';
              oncancel();
            }}
          />
        </div>
      </li>
    {/if}
  </ul>
  <div class="nb-foot">
    <button
      type="button"
      class="nb-item nb-action sl"
      aria-label="New notebook"
      data-tip={rail ? 'New notebook' : undefined}
      onclick={oncreate}
    >
      <span class="nb-ico"><Icon name="add" size={20} /></span>
      <span class="nb-name" aria-hidden="true">New notebook</span>
    </button>
    <button
      type="button"
      class="nb-item nb-trash sl"
      aria-label={trashLabel}
      aria-current={trashOpen ? 'page' : undefined}
      data-tip={rail ? 'Trash' : undefined}
      data-tip-hint={rail && trashCount ? String(trashCount) : undefined}
      onclick={() => ontrash?.()}
    >
      <span class="nb-ico"><Icon name="delete" size={20} /></span>
      <span class="nb-name" aria-hidden="true">Trash</span>
      {#if trashCount && !rail}<span class="nb-count" aria-hidden="true">{trashCount}</span>{/if}
    </button>
  </div>
  {@render edge?.()}
</nav>

<style>
  /* Notebooks: an M3 navigation drawer on the frame, a rail when collapsed */
  .nb-col {
    position: relative;
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    padding: 0 8px 8px;
    overflow: hidden;
  }

  /* Hidden: the track is an 8 px gutter */
  .nb-col.hidden {
    visibility: hidden;
  }

  .nb-col.rail {
    padding: 0 0 8px;
  }

  .col-head {
    display: flex;
    flex: none;
    align-items: center;
    height: 56px;
    padding: 0 8px 0 12px;
  }

  .col-title {
    font: 500 14px/20px var(--font-ui);
    color: var(--md-sys-color-on-surface-variant);
    white-space: nowrap;
    transition: opacity var(--dur-short4) linear;
  }

  .rail .col-title {
    opacity: 0;
  }

  .nb-list {
    display: flex;
    flex: 0 1 auto;
    flex-direction: column;
    gap: 2px;
    min-height: 0;
    margin: 0;
    padding: 0;
    overflow-y: auto;
    list-style: none;
    scrollbar-width: none;
  }

  .nb-row {
    position: relative;
    flex: none;
  }

  .nb-item {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    height: 48px;
    padding: 0 16px 0 10px;
    border: 0;
    border-radius: var(--shape-full);
    background-color: transparent;
    text-align: left;
    font: 500 14px/20px var(--font-ui);
    color: var(--md-sys-color-on-surface-variant);
    white-space: nowrap;
    user-select: none;
  }

  .nb-item[aria-current='true'],
  .nb-trash[aria-current='page'] {
    background-color: var(--md-sys-color-secondary-container);
    color: var(--md-sys-color-on-secondary-container);
    --sl-c: var(--md-sys-color-on-secondary-container);
  }

  .nb-item.is-editing {
    padding-right: 12px;
    background-color: var(--md-sys-color-secondary-container);
  }

  .nb-ind {
    display: contents;
  }

  .nb-disc {
    display: grid;
    flex: none;
    place-items: center;
    width: 28px;
    height: 28px;
    border-radius: 50%;
    background: var(--tn);
    color: var(--tn-on);
    font: 600 13px/1 var(--font-ui);
  }

  .nb-ico {
    display: grid;
    flex: none;
    place-items: center;
    width: 28px;
    height: 28px;
  }

  .nb-name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .nb-row:hover .nb-item:not(.is-editing),
  .nb-row:focus-within .nb-item:not(.is-editing) {
    padding-right: 44px;
  }

  /* The more button: on hover or focus in the drawer, at the row's end */
  .row-more {
    position: absolute;
    top: 8px;
    right: 8px;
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

  .nb-row:hover .row-more,
  .nb-row:focus-within .row-more {
    opacity: 1;
  }

  :global(.is-dragging) .row-more {
    display: none;
  }

  .nb-count {
    margin-left: auto;
    font: 500 12px/16px var(--font-ui);
    font-variant-numeric: tabular-nums;
  }

  .nb-foot {
    display: flex;
    flex-direction: column;
    gap: 2px;
    margin-top: auto;
    padding-top: 8px;
  }

  /* The copy that follows the pointer (PageList styles it): disc and name, as in the drawer */
  .nb-row:global(.drag-ghost) .nb-item {
    width: auto;
  }

  /* While a row is dragged, a notebook it passes over shows nothing (a page resting on it opens its sections) */
  :global(html.is-dragging) .nb-item.sl:hover {
    --sl: 0%;
  }

  /* ---- Rail: an M3 navigation rail (80 px); a 56 × 32 indicator pill over a 12 px label ---- */
  .rail .nb-list,
  .rail .nb-foot {
    gap: 4px;
  }

  .rail .nb-item {
    flex-direction: column;
    justify-content: center;
    gap: 4px;
    height: 60px;
    padding: 0 4px;
    border-radius: 0;
    background-color: transparent;
    background-image: none;
    font-size: 12px;
    line-height: 16px;
    text-align: center;
  }

  .rail .nb-ind {
    display: grid;
    place-items: center;
    width: 56px;
    height: 32px;
    border-radius: var(--shape-full);
  }

  .rail .nb-item:hover .nb-ind,
  .rail .nb-item:focus-visible .nb-ind {
    background: color-mix(in srgb, var(--md-sys-color-on-surface) 8%, transparent);
  }

  .rail .nb-item[aria-current='true'] .nb-ind {
    background: var(--md-sys-color-secondary-container);
  }

  .rail .nb-item[aria-current='true'] {
    color: var(--md-sys-color-on-surface);
  }

  .rail .nb-item:focus-visible {
    outline: 0;
  }

  .rail .nb-item:focus-visible .nb-ind {
    outline: 2px solid var(--md-sys-color-primary);
    outline-offset: 2px;
  }

  .rail .nb-disc {
    width: 24px;
    height: 24px;
    font-size: 12px;
  }

  .rail .nb-name {
    max-width: 72px;
  }

  .rail .nb-action .nb-name {
    display: none;
  }

  .rail .nb-action .nb-ico {
    width: 56px;
    height: 32px;
    border-radius: var(--shape-full);
  }

  .rail .nb-action:hover .nb-ico,
  .rail .nb-action:focus-visible .nb-ico,
  .rail .nb-trash:hover .nb-ico,
  .rail .nb-trash:focus-visible .nb-ico {
    background: color-mix(in srgb, var(--md-sys-color-on-surface) 8%, transparent);
  }

  /* Trash in the rail: its icon in an indicator over its label, as a notebook's disc */
  .rail .nb-trash .nb-ico {
    width: 56px;
    height: 32px;
    border-radius: var(--shape-full);
  }

  .rail .nb-trash[aria-current='page'] {
    color: var(--md-sys-color-on-surface);
  }

  .rail .nb-trash[aria-current='page'] .nb-ico {
    background: var(--md-sys-color-secondary-container);
    color: var(--md-sys-color-on-secondary-container);
  }

  .rail .nb-trash:focus-visible {
    outline: 0;
  }

  .rail .nb-trash:focus-visible .nb-ico {
    outline: 2px solid var(--md-sys-color-primary);
    outline-offset: 2px;
  }

  .rail .nb-item.is-editing {
    height: auto;
    padding: 8px 4px;
  }
</style>
