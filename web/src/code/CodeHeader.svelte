<!--
  A code block's header: the language on the left ("Shell · detected" while
  the language is a guess, plain "Shell" once the user picked it), and the
  block's menu under it. Copy on the right puts the code on the clipboard
  and reads "Copied" for 2 s.

  The menu: a search field (by name, or another name: "tf", "bash", "yml"),
  the languages (the current one marked: "detected", or a check when picked),
  then "Line numbers" (the block's own, starting from Settings), "Detect
  again", and "Delete code block". Picking a language makes it the user's;
  detection won't change it again until "Detect again".

  Keys: the field takes focus and filters as it is typed; ArrowDown goes
  into the list, ArrowUp from its top goes back to the field; Home and End;
  Enter in the field picks the first match; Escape closes and returns to the
  language button. The menu renders at the end of <body>, so the box's
  editor and the page's keys never see its keys.
-->
<script lang="ts" module>
  import type { LanguageId } from '@daedalus/shared';

  /** What the header shows; the code block keeps it up to date. */
  export class CodeHeaderState {
    language = $state<LanguageId>('plain');
    source = $state<'auto' | 'user'>('auto');
    lineNumbers = $state(false);
  }

  export interface CodeHeaderActions {
    pick(id: LanguageId): void;
    detect(): void;
    toggleLineNumbers(): void;
    remove(): void;
    /** Put the code on the clipboard; whether it got there. */
    copy(): Promise<boolean>;
  }

  /** How long Copy reads "Copied". */
  export const COPIED_MS = 2000;
</script>

<script lang="ts">
  import { tick } from 'svelte';
  import { LANGUAGES } from '@daedalus/shared';
  import Icon from '../ui/Icon.svelte';
  import { languageLabel, languageMatches } from './languages.ts';

  interface Props {
    state: CodeHeaderState;
    actions: CodeHeaderActions;
  }

  let { state: header, actions }: Props = $props();

  const label = $derived(languageLabel(header.language));
  /** A guess shows as one; Plain text is no guess (nothing was found). */
  const detected = $derived(header.source === 'auto' && header.language !== 'plain');

  let pill: HTMLButtonElement;
  let menu = $state<HTMLDivElement | null>(null);
  let field = $state<HTMLInputElement | null>(null);
  let open = $state(false);
  let query = $state('');
  let pos = $state({ left: 0, top: 0, origin: 'top left' });

  const shown = $derived(LANGUAGES.filter((l) => languageMatches(l.id, query)));

  let copied = $state(false);
  let copiedTimer: ReturnType<typeof setTimeout> | undefined;

  async function copy() {
    if (!(await actions.copy())) return;
    copied = true;
    clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => (copied = false), COPIED_MS);
  }

  $effect(() => () => clearTimeout(copiedTimer));

  const EDGE = 8;

  /** Under the button, left-aligned to it; above it when there is no room below. */
  function place() {
    if (!menu) return;
    const r = pill.getBoundingClientRect();
    const w = menu.offsetWidth;
    const h = menu.offsetHeight;
    const left = Math.max(EDGE, Math.min(r.left, innerWidth - w - EDGE));
    const below = r.bottom + 4;
    const above = below + h > innerHeight - EDGE && r.top - h - 4 > EDGE;
    pos = { left, top: above ? r.top - h - 4 : Math.max(EDGE, Math.min(below, innerHeight - h - EDGE)), origin: above ? 'bottom left' : 'top left' };
  }

  async function show() {
    query = '';
    open = true;
    await tick();
    place();
    field?.focus({ preventScroll: true });
  }

  function close(focusBack: boolean) {
    if (!open) return;
    open = false;
    if (focusBack && pill.isConnected) pill.focus({ preventScroll: true });
  }

  function run(action: () => void) {
    close(true);
    action();
  }

  const items = () => (menu ? Array.from(menu.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]:not([hidden])')) : []);

  function onkeydown(e: KeyboardEvent) {
    const list = items();
    const active = document.activeElement as HTMLElement | null;
    const i = list.indexOf(active as HTMLButtonElement);
    const inField = active === field;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close(true);
    } else if (e.key === 'Tab') {
      close(false);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      (inField ? list[0] : (list[i + 1] ?? field))?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      (inField ? list[list.length - 1] : i <= 0 ? field : list[i - 1])?.focus();
    } else if ((e.key === 'Home' || e.key === 'End') && !inField) {
      e.preventDefault();
      (e.key === 'Home' ? list[0] : list[list.length - 1])?.focus();
    } else if (e.key === 'Enter' && inField) {
      e.preventDefault();
      const first = shown[0];
      if (first) run(() => actions.pick(first.id));
    }
  }

  function portal(node: HTMLElement) {
    document.body.appendChild(node);
    return { destroy: () => node.remove() };
  }

  // While open: a press elsewhere closes it, and so does the page scrolling or the window resizing
  $effect(() => {
    if (!open) return;
    const outside = (e: Event) => {
      const t = e.target as Node | null;
      if (t && (menu?.contains(t) || pill.contains(t))) return;
      close(false);
    };
    const scrolled = (e: Event) => {
      if (!(e.target instanceof Node) || !menu?.contains(e.target)) close(false);
    };
    const resized = () => close(false);
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('scroll', scrolled, true);
    window.addEventListener('resize', resized);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('scroll', scrolled, true);
      window.removeEventListener('resize', resized);
    };
  });

</script>

<div class="cb-head">
  <button
    bind:this={pill}
    type="button"
    class="cb-lang sl"
    aria-haspopup="menu"
    aria-expanded={open}
    aria-label="Language: {label}{detected ? ', detected' : ''}"
    onclick={() => (open ? close(true) : void show())}
  >
    <span class="cb-lang-t">{label}{#if detected}<span class="cb-det">{' · detected'}</span>{/if}</span>
    <Icon name="arrow_drop_down" size={20} />
  </button>
  <!-- The rest of the header, right of the pill: Copy keeps to this when it pins to the sheet's visible edge -->
  <span class="cb-end">
    <button type="button" class="cb-copy sl" class:is-done={copied} onclick={copy}>
      <Icon name={copied ? 'check' : 'content_copy'} size={18} />
      <span class="cb-copy-t" aria-live="polite">{copied ? 'Copied' : 'Copy'}</span>
    </button>
  </span>
</div>

{#if open}
  <div class="portal-home" hidden>
    <div
      bind:this={menu}
      use:portal
      class="menu lang-menu"
      role="menu"
      data-enter
      tabindex="-1"
      aria-label="Language"
      style:left="{pos.left}px"
      style:top="{pos.top}px"
      style:transform-origin={pos.origin}
      {onkeydown}
    >
      <label class="lm-field">
        <Icon name="search" size={18} />
        <input
          bind:this={field}
          bind:value={query}
          type="text"
          placeholder="Search languages"
          aria-label="Search languages"
          spellcheck="false"
          autocomplete="off"
        />
      </label>
      <div class="lm-list" role="group" aria-label="Languages">
        {#each LANGUAGES as lang (lang.id)}
          {@const current = lang.id === header.language}
          <button
            type="button"
            class="mi sl"
            class:is-current={current}
            role="menuitemradio"
            aria-checked={current}
            hidden={!shown.includes(lang)}
            onclick={() => run(() => actions.pick(lang.id))}
          >
            <span class="mi-t">{lang.label}</span>
            {#if current && detected}<span class="mi-k">detected</span>{:else if current}<Icon name="check" size={20} />{/if}
          </button>
        {/each}
        {#if !shown.length}
          <p class="lm-none" role="presentation">No language called “{query.trim()}”</p>
        {/if}
      </div>
      <div class="md" role="separator"></div>
      <button
        type="button"
        class="mi sl"
        role="menuitemcheckbox"
        aria-checked={header.lineNumbers}
        onclick={() => run(() => actions.toggleLineNumbers())}
      >
        <span class="mi-i"><Icon name="format_list_numbered" size={20} /></span>
        <span class="mi-t">Line numbers</span>
        {#if header.lineNumbers}<span class="mi-i"><Icon name="check" size={20} /></span>{/if}
      </button>
      <button type="button" class="mi sl" role="menuitem" onclick={() => run(() => actions.detect())}>
        <span class="mi-i"><Icon name="restart_alt" size={20} /></span>
        <span class="mi-t">Detect again</span>
      </button>
      <div class="md" role="separator"></div>
      <button type="button" class="mi sl is-danger" role="menuitem" onclick={() => run(() => actions.remove())}>
        <span class="mi-i"><Icon name="delete" size={20} /></span>
        <span class="mi-t">Delete code block</span>
      </button>
    </div>
  </div>
{/if}

<style>
  /* ---- The header: 40 px, the language pill on the left ---- */
  .cb-head {
    display: flex;
    align-items: center;
    gap: 4px;
    height: 40px;
    padding: 4px 4px 0;
    user-select: none;
    container-type: inline-size;
  }

  .cb-lang {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    height: 32px;
    padding: 0 4px 0 12px;
    border: 0;
    border-radius: var(--shape-full);
    background-color: transparent;
    white-space: nowrap;
    font: 500 13px/20px var(--font-ui);
    color: var(--md-sys-color-on-surface-variant);
    min-width: 0;
  }

  /* In a narrow box the name gives way (Copy keeps its place) */
  .cb-lang-t {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .cb-lang :global(.i) {
    color: var(--md-sys-color-on-surface-3);
  }

  .cb-det {
    font-weight: 400;
    color: var(--md-sys-color-on-surface-3);
  }

  .cb-lang[aria-expanded='true'] {
    --sl: 10%;
  }

  /* ---- Copy, at the right end; "Copied" in the success colour ----
     A block wider than the visible sheet: Copy pins inside the sheet's visible right edge (clear of
     its fade, --sheet-fade-r from the page), never further left than the pill's end, and is back at
     the header's end once that is in view. */
  .cb-end {
    display: flex;
    flex: 1 0 auto;
    justify-content: flex-end;
  }

  .cb-copy {
    position: sticky;
    right: var(--sheet-fade-r, 0px);
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 6px;
    height: 32px;
    padding: 0 14px 0 10px;
    border: 0;
    border-radius: var(--shape-full);
    background-color: transparent;
    white-space: nowrap;
    font: 500 13px/20px var(--font-ui);
    color: var(--md-sys-color-on-surface-variant);
  }

  .cb-copy.is-done {
    color: var(--ok-fg);
    --sl-c: var(--ok-fg);
  }

  /* A very narrow box: Copy is its icon (still named Copy, or Copied) */
  @container (max-width: 200px) {
    .cb-copy {
      gap: 0;
      padding: 0 7px;
    }

    .cb-copy-t {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
  }

  /* ---- The menu (248 px): the app's menu, with a search field and a scrolling list ---- */
  .menu {
    position: fixed;
    z-index: 85;
    width: 248px;
    max-height: calc(100vh - 16px);
    overflow-y: auto;
    padding: 6px;
    border-radius: var(--shape-lg);
    background: var(--menu-bg);
    color: var(--md-sys-color-on-surface);
    box-shadow: var(--elev-3);
    outline: 0;
    --md-sys-color-primary: var(--primary-raised);
    animation: menu-in var(--dur-short4) var(--ease-emphasized-decel);
  }

  @keyframes menu-in {
    from {
      opacity: 0;
      transform: scaleY(0.85);
    }
    to {
      opacity: 1;
      transform: none;
    }
  }

  .lm-field {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 40px;
    margin: 2px 2px 6px;
    padding: 0 12px;
    border-radius: var(--shape-full);
    background: var(--md-sys-color-surface-container);
    color: var(--md-sys-color-on-surface-3);
    cursor: text;
  }

  .lm-field:focus-within {
    outline: 2px solid var(--md-sys-color-primary);
    outline-offset: 0;
  }

  .lm-field input {
    flex: 1;
    min-width: 0;
    padding: 0;
    border: 0;
    outline: 0;
    background: transparent;
    font: 400 14px/20px var(--font-ui);
    color: var(--md-sys-color-on-surface);
  }

  .lm-field input::placeholder {
    color: var(--md-sys-color-on-surface-3);
    opacity: 1;
  }

  /* Seven and a half rows: the half row at the foot shows the list goes on */
  .lm-list {
    max-height: calc(7.5 * 40px);
    overflow-y: auto;
    overscroll-behavior: contain;
  }

  .lm-none {
    margin: 0;
    padding: 10px 12px;
    font: 400 14px/20px var(--font-ui);
    color: var(--md-sys-color-on-surface-3);
    overflow-wrap: anywhere;
  }

  .mi {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    height: 40px;
    padding: 0 12px;
    border: 0;
    border-radius: var(--shape-md);
    background-color: transparent;
    text-align: left;
    color: var(--md-sys-color-on-surface);
    font: 400 14px/20px var(--font-ui);
  }

  .mi[hidden] {
    display: none;
  }

  .mi:focus-visible {
    outline-offset: -2px;
  }

  .mi-i {
    display: contents;
    color: var(--md-sys-color-on-surface-variant);
  }

  .mi-t {
    flex: 1;
    white-space: nowrap;
  }

  .mi-k {
    font: 400 12px/16px var(--font-ui);
    color: var(--md-sys-color-on-surface-3);
  }

  .mi.is-current {
    background-color: var(--md-sys-color-secondary-container);
    color: var(--md-sys-color-on-secondary-container);
    --sl-c: var(--md-sys-color-on-secondary-container);
  }

  .mi.is-current .mi-k,
  .mi.is-current :global(.i) {
    color: var(--md-sys-color-on-secondary-container);
  }

  .mi.is-danger,
  .mi.is-danger .mi-i {
    color: var(--danger-text);
    --sl-c: var(--danger-text);
  }

  .md {
    height: 1px;
    margin: 6px 4px;
    background: var(--md-sys-color-outline-variant);
  }

  @media (pointer: coarse) {
    .mi {
      height: 48px;
    }

    .lm-list {
      max-height: calc(7.5 * 48px);
    }
  }
</style>
