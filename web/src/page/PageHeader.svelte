<!--
  The page head: the title, large and editable in place, and under it the
  page's date and time ("Fri 18 Dec 2026 · 09:41"), which opens a date and
  time field to change it.

  - The title saves as it is typed (a moment after each pause, and when it is
    left). Enter and Escape leave it; it takes no line breaks. Emptied, it
    shows "Untitled page" and is saved as "".
  - The title can also be renamed from the page list or another tab. While
    it is being typed in here, such a rename doesn't touch the field; when
    it is left, the field shows the title as the server has it (the rename,
    if nothing was typed meanwhile).
  - Title and date are written one at a time with the page's version; a
    stale write takes the server's copy (names are cheap to redo).
-->
<script lang="ts">
  import { onDestroy } from 'svelte';
  import type { Page } from '@daedalus/shared';
  import { api, ApiError } from '../lib/api.ts';
  import { formatPageDate } from '../lib/dates.ts';
  import { app } from '../lib/state.svelte.ts';
  import DateTimePicker from '../ui/DateTimePicker.svelte';
  import Popover from '../ui/Popover.svelte';
  import { snackbar } from '../ui/snackbar.svelte.ts';

  interface Props {
    page: Page;
    spellcheck: boolean;
  }

  let { page, spellcheck }: Props = $props();

  /** A pause this long in typing saves the title. */
  const TITLE_DEBOUNCE_MS = 300;

  let titleEl: HTMLHeadingElement;
  let dateButton = $state<HTMLButtonElement>();
  let dateOpen = $state(false);

  /** What the field holds, and whether it is being typed in. */
  let text = $state('');
  let editing = $state(false);

  /** Fields waiting to be written, and whether a write is out. */
  let pending: { title?: string; pageDate?: string } = {};
  let writing = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const dateText = $derived(formatPageDate(page.pageDate));

  /** The field shows the title as the server has it: unless it is being typed in, or a write of it is still to settle. */
  function show() {
    if (editing || writing || pending.title !== undefined) return;
    if (titleEl.textContent !== page.title) titleEl.textContent = page.title;
    text = page.title;
  }

  $effect(() => {
    void page.title;
    show();
  });

  function queue(fields: { title?: string; pageDate?: string }, wait: number) {
    pending = { ...pending, ...fields };
    if (timer) clearTimeout(timer);
    timer = wait ? setTimeout(write, wait) : null;
    if (!wait) void write();
  }

  async function write() {
    if (timer) clearTimeout(timer);
    timer = null;
    if (writing || (pending.title === undefined && pending.pageDate === undefined)) return;
    const body = pending;
    pending = {};
    writing = true;
    const row = app.pages.get(page.id) ?? page;
    try {
      app.accept('page', await app.track(api.pages.patch(page.id, { version: row.version, ...body })));
    } catch (error) {
      if (error instanceof ApiError && error.code === 'stale' && error.body.current) app.accept('page', error.body.current as Page);
      else if (!(error instanceof ApiError && error.status === 401)) {
        snackbar.show({ text: body.pageDate ? 'Couldn’t change the page date. Try again.' : 'Couldn’t save the title. Try again.' });
      }
    } finally {
      writing = false;
    }
    if (pending.title !== undefined || pending.pageDate !== undefined) void write();
    else show();
  }

  // ---- The title ----

  function typed() {
    // An emptied field can keep a stray <br>: truly empty, so the placeholder shows
    if (!titleEl.textContent && titleEl.childNodes.length) titleEl.replaceChildren();
    const value = (titleEl.textContent ?? '').replace(/\s*[\r\n]+\s*/g, ' ');
    text = value;
    queue({ title: value }, TITLE_DEBOUNCE_MS);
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
    if (pending.title !== undefined) void write();
    else show();
  }

  // ---- The date ----

  function dated(at: number | null) {
    if (at === null) return;
    const iso = new Date(at).toISOString();
    if (iso !== page.pageDate) queue({ pageDate: iso }, 0);
  }

  onDestroy(() => {
    if (pending.title !== undefined || pending.pageDate !== undefined) void write();
  });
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
    onclick={() => (dateOpen = !dateOpen)}
  >
    {dateText}
  </button>
</header>

{#if dateOpen && dateButton}
  <Popover anchor={dateButton} label="Page date" width={320} onclose={() => (dateOpen = false)}>
    <DateTimePicker value={Date.parse(page.pageDate)} {tz} now={Date.now()} future={false} label="Page date" onchange={dated} />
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
