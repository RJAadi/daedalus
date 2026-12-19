<!--
  The open notebook's sections: 40 px pills with the section's colour dot;
  the open one takes its colour's container and ink. "New section" (the +
  in the head, or the button in an empty notebook) names one in place at the
  end. A row's menu (Rename, Colour, Delete) opens as the notebooks' do; F2
  renames; the list is one tab stop (the row focused last, else the open
  section) and Up, Down, Home and End move between rows. The column is a
  navigation landmark named "Sections". A section is reordered within
  its notebook by dragging it (`drag`), or with Alt+Shift+Up and Down. While
  a page is dragged, every other section is a drop target (`data-drop`): the
  page goes to its end.
-->
<script lang="ts">
  import type { FluentColorKey, Id, Section } from '@daedalus/shared';
  import type { RowMenuAt } from '../types.ts';
  import Button from '../ui/Button.svelte';
  import Icon from '../ui/Icon.svelte';
  import IconButton from '../ui/IconButton.svelte';
  import { dragReorder, type DragReorderOptions } from './dragReorder.ts';
  import InlineName from './InlineName.svelte';
  import { untrack } from 'svelte';
  import { rowKeys, tabStop } from './rowKeys.ts';

  interface Props {
    sections: Section[];
    currentId: Id | null;
    /** No notebook open (none left): nothing to add a section to. */
    disabled: boolean;
    editing: Id | 'new' | null;
    newColour: FluentColorKey;
    /** A page from this section is being dragged: the other sections take drops. */
    dragFrom: Id | null;
    onopen: (section: Section) => void;
    onmenu: (section: Section, at: RowMenuAt) => void;
    onrename: (section: Section) => void;
    oncreate: () => void;
    onsave: (id: Id | 'new', name: string) => void;
    oncancel: () => void;
    /** Reordering by drag. */
    drag: DragReorderOptions;
    /** One place up or down (Alt+Shift+Up/Down). */
    onstep: (section: Section, step: -1 | 1) => void;
  }

  let { sections, currentId, disabled, editing, newColour, dragFrom, onopen, onmenu, onrename, oncreate, onsave, oncancel, drag, onstep }: Props =
    $props();

  let list = $state<HTMLUListElement>();

  /** The row focused last; with the open section, it decides the list's one tab stop. */
  let focusedId = $state<Id | null>(null);
  const stop = $derived(tabStop(sections, focusedId, currentId));
  // Another notebook's sections: the stop starts again from its open section
  $effect(() => {
    void sections[0]?.notebookId;
    untrack(() => (focusedId = null));
  });

  function onrowkey(e: KeyboardEvent, section: Section) {
    rowKeys(e, list, '.sec-item[data-id]', { step: (step) => onstep(section, step), menu: (anchor) => onmenu(section, { anchor }), rename: () => onrename(section) });
  }
</script>

<nav class="sec-col" aria-labelledby="sec-title">
  <div class="col-head">
    <h2 class="col-title" id="sec-title">Sections</h2>
    {#if !disabled}
      <IconButton size="sm" icon="add" iconSize={20} ariaLabel="New section" tip="New section" onclick={oncreate} />
    {/if}
  </div>
  <ul class="sec-list" bind:this={list} use:dragReorder={drag}>
    {#each sections as section (section.id)}
      <li class="sec-row" data-tone={section.color}>
        {#if editing === section.id}
          <div class="sec-item is-editing" data-tone={section.color}>
            <span class="sec-dot" aria-hidden="true"></span>
            <InlineName value={section.name} label="Section name" onsave={(name) => onsave(section.id, name)} {oncancel} />
          </div>
        {:else}
          <button
            type="button"
            class="sec-item sl"
            data-id={section.id}
            data-drop={dragFrom && dragFrom !== section.id ? section.id : undefined}
            data-tone={section.color}
            aria-current={section.id === currentId ? 'true' : undefined}
            tabindex={section.id === stop ? 0 : -1}
            onfocus={() => (focusedId = section.id)}
            onclick={() => onopen(section)}
            oncontextmenu={(e) => {
              e.preventDefault();
              onmenu(section, { anchor: e.currentTarget, at: { x: e.clientX, y: e.clientY } });
            }}
            onkeydown={(e) => onrowkey(e, section)}
          >
            <span class="sec-dot" aria-hidden="true"></span>
            <span class="sec-name">{section.name}</span>
          </button>
          <button
            type="button"
            class="row-more"
            tabindex="-1"
            aria-label="More options for {section.name}"
            aria-haspopup="menu"
            onclick={(e) => onmenu(section, { anchor: e.currentTarget })}
          >
            <Icon name="more_vert" size={20} />
          </button>
        {/if}
      </li>
    {/each}
    {#if editing === 'new'}
      <li class="sec-row">
        <div class="sec-item is-editing" data-tone={newColour}>
          <span class="sec-dot" aria-hidden="true"></span>
          <InlineName value="" label="Section name" onsave={(name) => onsave('new', name)} {oncancel} />
        </div>
      </li>
    {/if}
  </ul>
  {#if !disabled && sections.length === 0 && editing !== 'new'}
    <div class="empty">
      <Button variant="text" small icon="add" onclick={oncreate}>New section</Button>
    </div>
  {/if}
</nav>

<style>
  .sec-col {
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

  .sec-list {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-height: 0;
    margin: 0;
    padding: 0 8px 12px;
    overflow-y: auto;
    list-style: none;
  }

  .sec-row {
    position: relative;
    flex: none;
  }

  .sec-item {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    height: 40px;
    padding: 0 12px;
    border: 0;
    border-radius: var(--shape-full);
    background-color: transparent;
    text-align: left;
    font: 500 14px/20px var(--font-ui);
    color: var(--md-sys-color-on-surface-variant);
    white-space: nowrap;
    user-select: none;
  }

  .sec-item[aria-current='true'],
  .sec-item.is-editing {
    background-color: var(--tn-c);
    color: var(--tn-ink);
    --sl-c: var(--tn-ink);
  }

  .sec-dot {
    flex: none;
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: var(--tn);
  }

  .sec-name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .sec-row:hover .sec-item:not(.is-editing),
  .sec-row:focus-within .sec-item:not(.is-editing) {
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
    color: inherit;
    opacity: 0;
    transition: opacity var(--dur-short2) linear;
  }

  .row-more:hover {
    background: color-mix(in srgb, var(--md-sys-color-on-surface) 8%, transparent);
  }

  .sec-row:hover .row-more,
  .sec-row:focus-within .row-more {
    opacity: 1;
  }

  :global(.is-dragging) .row-more {
    display: none;
  }

  /* The copy that follows the pointer (PageList styles it) */
  .sec-row:global(.drag-ghost) .sec-item {
    width: auto;
  }

  :global(html.is-dragging) .sec-item.sl:hover {
    --sl: 0%;
  }

  /* While a page is dragged: the sections it can go to, and the one it is over */
  .sec-item[data-drop]:global([data-drop-over]) {
    background-color: var(--tn-c);
    color: var(--tn-ink);
    box-shadow: inset 0 0 0 2px var(--tn);
  }

  .empty {
    padding: 0 8px;
  }
</style>
