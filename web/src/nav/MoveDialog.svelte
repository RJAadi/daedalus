<!--
  "Move to…": pick a section in any notebook for a page; it goes to the end of
  that section with its subpages. The page's own section is shown but can't
  be picked. Enter or Move moves; Escape or Cancel closes.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import type { Id, Notebook, Page, Section } from '@daedalus/shared';
  import Button from '../ui/Button.svelte';
  import Dialog from '../ui/Dialog.svelte';

  interface Props {
    page: Page;
    /** How many subpages go with it. */
    subpages: number;
    notebooks: Notebook[];
    sectionsOf: (notebookId: Id) => Section[];
    reduced?: boolean;
    onmove: (sectionId: Id) => void;
    onclose: () => void;
  }

  let { page: given, subpages, notebooks, sectionsOf, reduced = false, onmove, onclose }: Props = $props();

  // The page as the dialog opened for it: it stays the same while the dialog closes
  const page = untrack(() => given);
  const uid = $props.id();
  let choice = $state<Id | null>(null);
  const title = $derived(page.title || 'Untitled page');
  const groups = $derived(notebooks.map((nb) => ({ nb, sections: sectionsOf(nb.id) })).filter((g) => g.sections.length));

  function submit(e: SubmitEvent) {
    e.preventDefault();
    if (choice) onmove(choice);
  }
</script>

<Dialog labelledby="move-title-{uid}" describedby="move-text-{uid}" width={400} {reduced} {onclose}>
  <form class="move" onsubmit={submit}>
    <h2 id="move-title-{uid}">Move to…</h2>
    <p id="move-text-{uid}">
      Pick a section for <strong>{title}</strong>.{#if subpages}
        {' '}{subpages === 1 ? 'Its subpage goes with it.' : `Its ${subpages} subpages go with it.`}{/if}
    </p>
    <div class="mv-list">
      {#each groups as { nb, sections } (nb.id)}
        <div class="mv-group" role="group" aria-labelledby="mv-nb-{uid}-{nb.id}">
          <div class="mv-nb" id="mv-nb-{uid}-{nb.id}" data-tone={nb.color}>
            <span class="mv-disc" aria-hidden="true">{([...nb.name.trim()][0] ?? '·').toLocaleUpperCase()}</span>
            <span class="mv-name">{nb.name}</span>
          </div>
          {#each sections as section (section.id)}
            {@const here = section.id === page.sectionId}
            <label class="mv-opt sl" class:here data-tone={section.color}>
              <input type="radio" name="move-to-{uid}" value={section.id} disabled={here} bind:group={choice} />
              <span class="mv-dot" aria-hidden="true"></span>
              <span class="mv-name">{section.name}</span>
            </label>
          {/each}
        </div>
      {/each}
    </div>
    <div class="actions">
      <Button variant="text" onclick={onclose}>Cancel</Button>
      <Button variant="filled" type="submit" disabled={!choice}>Move</Button>
    </div>
  </form>
</Dialog>

<style>
  .move {
    display: flex;
    flex-direction: column;
    min-height: 0;
  }

  h2 {
    font: 400 24px/32px var(--font-ui);
    color: var(--md-sys-color-on-surface);
  }

  p {
    margin: 16px 0 16px;
    font: 400 14px/20px var(--font-ui);
    color: var(--md-sys-color-on-surface-variant);
  }

  strong {
    font-weight: 500;
    color: var(--md-sys-color-on-surface);
  }

  .mv-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
    max-height: min(360px, 50vh);
    margin: 0 -12px;
    padding: 0 12px;
    overflow-y: auto;
  }

  .mv-group {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .mv-nb {
    display: flex;
    align-items: center;
    gap: 10px;
    height: 36px;
    padding: 0 4px;
    font: 500 12px/16px var(--font-ui);
    color: var(--md-sys-color-on-surface-3);
  }

  .mv-disc {
    display: grid;
    flex: none;
    place-items: center;
    width: 20px;
    height: 20px;
    border-radius: 50%;
    background: var(--tn);
    color: var(--tn-on);
    font: 600 11px/1 var(--font-ui);
  }

  .mv-name {
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .mv-opt {
    display: flex;
    align-items: center;
    gap: 12px;
    height: 40px;
    padding: 0 12px 0 8px;
    border-radius: var(--shape-full);
    font: 500 14px/20px var(--font-ui);
    color: var(--md-sys-color-on-surface-variant);
    cursor: pointer;
  }

  .mv-opt:has(input:checked) {
    background-color: var(--tn-c);
    color: var(--tn-ink);
    --sl-c: var(--tn-ink);
  }

  .mv-opt:has(input:focus-visible) {
    outline: 2px solid var(--md-sys-color-primary);
    outline-offset: -2px;
  }

  .mv-opt.here {
    cursor: default;
    opacity: 0.38;
    --sl: 0% !important;
  }

  input {
    flex: none;
    width: 18px;
    height: 18px;
    margin: 0;
    accent-color: var(--md-sys-color-primary);
    cursor: inherit;
  }

  input:focus-visible {
    outline: 0;
  }

  .mv-dot {
    flex: none;
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: var(--tn);
  }

  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 24px;
  }
</style>
