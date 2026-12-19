<!--
  The page head: the title, large and editable in place, and under it the
  page's date and time ("Fri 18 Dec 2026 · 09:41"), which opens a date and
  time field to change it (so does the sheet bar's page menu: `openDate`).

  - The title saves as it is typed (a moment after each pause, and when it is
    left). Enter and Escape leave it; it takes no line breaks. Emptied, it
    shows "Untitled page" and is saved as "".
  - The title can also be renamed from the page list or another tab. While
    it is being typed in here, such a rename doesn't touch the field; when
    it is left, the field shows the title as the server has it (the rename,
    if nothing was typed meanwhile).
  - Title and date go through the saver, in one write with the page's
    version: a write that can't reach the server is kept and sent again, and
    the field keeps showing it until then. A stale write takes the server's
    copy (names are cheap to redo).
-->
<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import type { Page } from '@daedalus/shared';
  import { formatPageDate } from '../lib/dates.ts';
  import { app } from '../lib/state.svelte.ts';
  import { saver } from '../sync/saver.svelte.ts';
  import DateTimePicker from '../ui/DateTimePicker.svelte';
  import Popover from '../ui/Popover.svelte';

  interface Props {
    page: Page;
    spellcheck: boolean;
  }

  let { page, spellcheck }: Props = $props();

  let titleEl: HTMLHeadingElement;
  let dateButton = $state<HTMLButtonElement>();
  let dateOpen = $state(false);
  /** Where focus goes back to when the date field closes: the date, or the control that opened it. */
  let dateOpener = $state<HTMLElement | null>(null);

  /** The date and time field, opened from elsewhere (the page menu); focus goes back to `opener` when it closes. */
  export function openDate(opener: HTMLElement | null = null) {
    dateOpener = opener;
    dateOpen = true;
  }

  /** What the field holds, and whether it is being typed in. */
  let text = $state('');
  let editing = $state(false);

  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  /** The date set here until it is saved, else the server's. */
  const pageDate = $derived(saver.dateOf(page.id) ?? page.pageDate);
  const dateText = $derived(formatPageDate(pageDate));

  /** The field shows the title typed here until it is saved, else the server's; not while it is being typed in. */
  function show(title: string) {
    if (editing) return;
    if (titleEl.textContent !== title) titleEl.textContent = title;
    text = title;
  }

  $effect(() => {
    show(saver.titleOf(page.id) ?? page.title);
  });

  /** The newest row the tree has (its version), else the one handed down. */
  const row = () => app.pages.get(page.id) ?? page;

  // ---- The title ----

  function typed() {
    // An emptied field can keep a stray <br>: truly empty, so the placeholder shows
    if (!titleEl.textContent && titleEl.childNodes.length) titleEl.replaceChildren();
    const value = (titleEl.textContent ?? '').replace(/\s*[\r\n]+\s*/g, ' ');
    text = value;
    saver.queueTitle(row(), value);
  }

  function beforeinput(e: InputEvent) {
    if (e.inputType === 'insertParagraph' || e.inputType === 'insertLineBreak') e.preventDefault();
  }

  function paste(e: ClipboardEvent) {
    e.preventDefault();
    const plain = (e.clipboardData?.getData('text/plain') ?? '').replace(/\s*[\r\n]+\s*/g, ' ');
    if (plain) document.execCommand('insertText', false, plain);
  }

  function keydown(e: KeyboardEvent) {
    if ((e.key === 'Enter' || e.key === 'Escape') && !e.isComposing) {
      e.preventDefault();
      titleEl.blur();
    }
  }

  function focused() {
    editing = true;
  }

  function left() {
    editing = false;
    show(saver.titleOf(page.id) ?? page.title);
    void saver.flushTitle(page.id);
  }

  // ---- The date ----

  function dated(at: number | null) {
    if (at === null) return;
    const iso = new Date(at).toISOString();
    if (iso !== pageDate) saver.queueDate(row(), iso);
  }

  // The id as the header was made for it (the page view is made again for another page): by the time the header
  // goes, `page` may be gone with it (the open page deleted from the list)
  const pageId = untrack(() => page.id);
  onDestroy(() => void saver.flushTitle(pageId));
</script>

<header class="page-head">
  <h1
    bind:this={titleEl}
    class="page-title"
    class:is-empty={!text}
    contenteditable="plaintext-only"
    spellcheck={spellcheck ? 'true' : 'false'}
    data-placeholder="Untitled page"
    aria-label={text ? undefined : 'Untitled page'}
    oninput={typed}
    onbeforeinput={beforeinput}
    onpaste={paste}
    onkeydown={keydown}
    onfocus={focused}
    onblur={left}
  ></h1>
  <button
    bind:this={dateButton}
    type="button"
    class="page-date tnum sl"
    aria-haspopup="dialog"
    aria-expanded={dateOpen}
    data-tip="Change date and time"
    onclick={() => {
      dateOpener = null;
      dateOpen = !dateOpen;
    }}
  >
    {dateText}
  </button>
</header>

{#if dateOpen && dateButton}
  <Popover anchor={dateButton} label="Page date" width={320} opener={dateOpener} onclose={() => (dateOpen = false)}>
    <DateTimePicker value={Date.parse(pageDate)} {tz} now={Date.now()} future={false} label="Page date" onchange={dated} />
  </Popover>
{/if}

<style>
  .page-head {
    flex: none;
    height: var(--head-h);
    padding: 12px 40px 0;
  }

  /* As wide as its text (the edit outline hugs it), one line */
  .page-title {
    width: fit-content;
    min-width: 160px;
    max-width: min(100%, 960px);
    margin: 0 -8px;
    padding: 0 8px;
    overflow: hidden;
    border-radius: var(--shape-sm);
    outline: 0;
    font: 500 32px/40px var(--font-ui);
    color: var(--md-sys-color-on-surface);
    white-space: nowrap;
    transition: box-shadow var(--dur-short2) linear;
  }

  .page-title:hover {
    box-shadow: inset 0 0 0 1px var(--md-sys-color-outline-variant);
  }

  /* The edit outline: 8 px corners */
  .page-title:focus {
    overflow: auto hidden;
    text-overflow: clip;
    box-shadow: inset 0 0 0 1px var(--md-sys-color-outline);
    scrollbar-width: none;
  }

  .page-title:not(:focus) {
    text-overflow: ellipsis;
  }

  .page-title.is-empty::before {
    content: attr(data-placeholder);
    color: var(--md-sys-color-on-surface-3);
    pointer-events: none;
  }

  .page-date {
    display: inline-flex;
    align-items: center;
    height: 24px;
    margin: 2px -8px 0;
    padding: 0 8px;
    border: 0;
    border-radius: var(--shape-sm);
    background-color: transparent;
    font: 400 14px/20px var(--font-ui);
    color: var(--md-sys-color-on-surface-3);
  }

  .page-date[aria-expanded='true'] {
    --sl: 10%;
  }
</style>
