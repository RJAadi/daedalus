<!--
  The Trash view, in the page sheet (/trash): what was deleted, newest first,
  each row with its kind (a page's document icon, a section's colour dot, a
  notebook's letter disc), its name, where it was and what went with it,
  when it was deleted and how long it has left, then Restore and Delete
  forever (which asks first). A row that goes passes the focus to the next
  row (or the one before, or the heading), so the keys stay in the list.
-->
<script lang="ts">
  import { onMount, tick } from 'svelte';
  import type { TrashEntry } from '@daedalus/shared';
  import { app } from '../lib/state.svelte.ts';
  import Button from '../ui/Button.svelte';
  import Icon from '../ui/Icon.svelte';
  import { deleteForever, restoreEntry, trash } from './trash.svelte.ts';
  import { daysLeft, deletedWords, leftWords, locationLine, nameOf } from './words.ts';

  const retention = $derived(app.settings.trash.retentionDays);
  const entries = $derived(trash.entries);

  /** Now, on the server's clock, a minute at a time (the days left). */
  let now = $state(Date.now() + app.clockOffset);
  onMount(() => {
    const timer = setInterval(() => (now = Date.now() + app.clockOffset), 60_000);
    return () => clearInterval(timer);
  });

  let heading: HTMLHeadingElement;
  let list = $state<HTMLUListElement>();

  const initial = (name: string) => ([...name.trim()][0] ?? '·').toLocaleUpperCase();
  const keyOf = (e: TrashEntry) => `${e.kind}:${e.id}`;

  /** Run a row's action; if the row went, the focus goes to the row now in its place, or the one before, or the heading. */
  async function act(entry: TrashEntry, action: () => Promise<boolean>) {
    const before = entries ?? [];
    const at = before.findIndex((e) => keyOf(e) === keyOf(entry));
    const hadFocus = !!list?.contains(document.activeElement);
    if (!(await action()) || !hadFocus) return;
    await tick();
    const rows = list?.querySelectorAll<HTMLElement>('.tr-row');
    const next = rows?.[Math.min(at, rows.length - 1)];
    (next?.querySelector<HTMLElement>('button') ?? heading).focus();
  }
</script>

<div class="trash-view">
  <header class="tr-head">
    <h1 bind:this={heading} tabindex="-1">Trash</h1>
    <p>Deleted notebooks, sections and pages stay here for {retention} days, then they are deleted for good.</p>
  </header>

  {#if entries === null}
    {#if trash.failed}
      <div class="tr-note" role="alert">
        <p>Couldn’t load Trash.</p>
        <Button variant="tonal" onclick={() => void trash.load()}>Retry</Button>
      </div>
    {/if}
  {:else if entries.length === 0}
    <p class="tr-empty">Trash is empty.</p>
  {:else}
    <ul class="tr-list" bind:this={list} aria-label="In Trash">
      {#each entries as entry (keyOf(entry))}
        <li class="tr-row">
          <span class="tr-ico" aria-hidden="true">
            {#if entry.kind === 'notebook'}
              <span class="tr-disc" data-tone={entry.color}>{initial(entry.name)}</span>
            {:else if entry.kind === 'section'}
              <span class="tr-dot" data-tone={entry.color}></span>
            {:else}
              <Icon name="description" size={20} />
            {/if}
          </span>
          <span class="tr-text">
            <span class="tr-name">{nameOf(entry)}</span>
            <span class="tr-meta">{locationLine(entry)}</span>
          </span>
          <span class="tr-when">
            {deletedWords(entry.deletedAt)}
            <b>{leftWords(daysLeft(entry.deletedAt, retention, now))}</b>
          </span>
          <span class="tr-actions">
            <Button
              variant="tonal"
              icon="restore_from_trash"
              small
              ariaLabel="Restore {nameOf(entry)}"
              onclick={() => void act(entry, () => restoreEntry(trash, app, entry))}
            >
              Restore
            </Button>
            <Button
              variant="danger"
              small
              ariaLabel="Delete forever {nameOf(entry)}"
              onclick={() => void act(entry, () => deleteForever(trash, entry))}
            >
              Delete forever
            </Button>
          </span>
        </li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .trash-view {
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    padding: 24px 40px 40px;
  }

  .tr-head {
    max-width: 960px;
  }

  h1 {
    margin: 0;
    font: 400 24px/32px var(--font-ui);
    color: var(--md-sys-color-on-surface);
    outline: 0;
  }

  /* A measure that reads: about 72 characters, not the list's 960 px */
  .tr-head p {
    max-width: 72ch;
    margin: 4px 0 0;
    font: 400 14px/20px var(--font-ui);
    color: var(--md-sys-color-on-surface-variant);
  }

  .tr-list {
    display: flex;
    flex-direction: column;
    gap: 4px;
    max-width: 960px;
    margin: 24px 0 0;
    padding: 0;
    list-style: none;
  }

  .tr-row {
    display: grid;
    grid-template-columns: 40px minmax(0, 1fr) auto auto;
    align-items: center;
    gap: 16px;
    padding: 12px 12px 12px 16px;
    border-radius: var(--shape-lg);
  }

  .tr-ico {
    display: grid;
    place-items: center;
    width: 40px;
    height: 40px;
    border-radius: var(--shape-md);
    background: var(--md-sys-color-surface-container);
    color: var(--md-sys-color-on-surface-variant);
  }

  /* A notebook's mark: a 28 px disc with its initial; a section's: a 10 px dot, both in its colour */
  .tr-disc {
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    border-radius: 50%;
    background: var(--tn, var(--md-sys-color-outline));
    color: var(--tn-on, var(--md-sys-color-surface));
    font: 600 14px/1 var(--font-ui);
  }

  .tr-dot {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: var(--tn, var(--md-sys-color-outline));
  }

  .tr-text {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .tr-name {
    overflow: hidden;
    font: 500 16px/24px var(--font-ui);
    color: var(--md-sys-color-on-surface);
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .tr-meta {
    overflow: hidden;
    font: 400 14px/20px var(--font-ui);
    color: var(--md-sys-color-on-surface-3);
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .tr-when {
    font: 400 12px/16px var(--font-ui);
    color: var(--md-sys-color-on-surface-3);
    font-variant-numeric: tabular-nums;
    text-align: right;
    white-space: nowrap;
  }

  .tr-when b {
    display: block;
    font-weight: 500;
    color: var(--md-sys-color-on-surface-variant);
  }

  .tr-actions {
    display: flex;
    gap: 4px;
  }

  .tr-empty {
    margin: 48px 0 0;
    font: 400 16px/24px var(--font-ui);
    color: var(--md-sys-color-on-surface-3);
  }

  .tr-note {
    display: flex;
    align-items: center;
    gap: 16px;
    margin-top: 24px;
    font: 400 16px/24px var(--font-ui);
    color: var(--md-sys-color-on-surface);
  }

  .tr-note p {
    margin: 0;
  }
</style>
