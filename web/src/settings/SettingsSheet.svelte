<!--
  Settings: an M3 modal side sheet from the right (960 px), with a rail of
  sections beside the section shown, under a title row. The page stays live
  behind it. Escape, the close button or a press on the scrim closes it, and
  focus goes back to the Settings button; Tab stays inside. The rail's
  arrow keys (Up, Down, Home, End) move between sections, Enter or a click
  opens one. Edits save as they are made, so there is no Save.
-->
<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { motion } from '../motion/motion.svelte.ts';
  import { cubicBezier, decelerateEase } from '../motion/tokens.ts';
  import Icon from '../ui/Icon.svelte';
  import IconButton from '../ui/IconButton.svelte';
  import { trapTab } from '../ui/focus.ts';
  import { SECTIONS, sectionFor, type SectionId } from './sections.ts';
  import About from './sections/About.svelte';
  import Appearance from './sections/Appearance.svelte';
  import Backup from './sections/Backup.svelte';
  import Editor from './sections/Editor.svelte';
  import Security from './sections/Security.svelte';
  import Trash from './sections/Trash.svelte';
  import './settings.css';

  interface Props {
    open: boolean;
    /** The section shown (kept while the sheet is closed, so it opens where it was). */
    section: SectionId;
    /** Motion reduced: the sheet fades in and out rather than sliding (with motion off, it shows and goes at once). */
    reduced?: boolean;
    /** The Settings button, which focus goes back to. */
    returnFocus?: HTMLElement | null;
    onclose: () => void;
  }

  let { open, section = $bindable(), reduced = false, returnFocus = null, onclose }: Props = $props();

  const CONTROLS =
    'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

  const current = $derived(sectionFor(section));

  let sheet = $state<HTMLDivElement>();
  let body = $state<HTMLElement>();
  let rail = $state<HTMLElement>();

  const accelerate = cubicBezier(0.3, 0, 0.8, 0.15);

  /** With motion off: no transition at all. */
  const STILL = { duration: 0 };

  function slideIn(_node: Element) {
    if (motion.off) return STILL;
    return reduced
      ? { duration: 150, css: (t: number) => `opacity: ${t}` }
      : { duration: 450, easing: decelerateEase, css: (_t: number, u: number) => `transform: translateX(${u * 100}%)` };
  }

  function slideOut(_node: Element) {
    if (motion.off) return STILL;
    return reduced
      ? { duration: 150, css: (t: number) => `opacity: ${t}` }
      : { duration: 200, easing: accelerate, css: (_t: number, u: number) => `transform: translateX(${u * 100}%)` };
  }

  function fade(_node: Element, { duration }: { duration: number }) {
    if (motion.off) return STILL;
    return { duration: reduced ? 150 : duration, css: (t: number) => `opacity: ${t}` };
  }

  function close() {
    // A field being typed in saves as it loses focus
    const active = document.activeElement;
    if (active instanceof HTMLElement && sheet?.contains(active)) active.blur();
    onclose();
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.key === 'Escape' && !e.defaultPrevented) {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === 'Tab') {
      trapTab(e, sheet!, CONTROLS, (el) => !!el.offsetParent);
    }
  }

  /** The rail: Up and Down step through the sections (wrapping), Home and End go to the ends; Enter opens. */
  function onRailKey(e: KeyboardEvent, i: number) {
    const last = SECTIONS.length - 1;
    const to = e.key === 'ArrowDown' ? (i === last ? 0 : i + 1) : e.key === 'ArrowUp' ? (i === 0 ? last : i - 1) : e.key === 'Home' ? 0 : e.key === 'End' ? last : -1;
    if (to < 0) return;
    e.preventDefault();
    rail?.querySelectorAll<HTMLElement>('.st-nav')[to]?.focus();
  }

  function choose(id: SectionId) {
    if (id === section) return;
    section = id;
    if (body) body.scrollTop = 0;
  }

  /** A modal layer above the sheet (a confirm): the focus is that layer's business. */
  const layerAbove = () => !!document.querySelector('.dialog');

  /**
   * While the sheet is open and nothing is above it, focus that falls to
   * <body> comes back to the sheet: the button it was on went disabled while
   * its action ran (Back up now, a restore) or went away. The keys and a
   * screen reader stay in the modal, and the page's shortcuts don't act behind it.
   */
  function onFocusOut(e: FocusEvent) {
    if (!open || e.relatedTarget) return;
    queueMicrotask(() => {
      const active = document.activeElement;
      if (open && sheet?.isConnected && (!active || active === document.body) && !layerAbove()) sheet.focus({ preventScroll: true });
    });
  }

  /**
   * Some engines drop the focus to <body> without a focusout when the focused
   * control is removed. The next key then comes to the sheet, before the
   * page's shortcuts can see it, and the sheet handles it (Escape, Tab).
   */
  function onKeyCapture(e: KeyboardEvent) {
    if (!open || !sheet?.isConnected || layerAbove()) return;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    e.stopPropagation();
    sheet.focus({ preventScroll: true });
    onkeydown(e);
  }

  // Opening puts focus on the current section in the rail; closing (any way) sends it to the Settings button
  let wasOpen = false;
  $effect(() => {
    const now = open;
    untrack(() => {
      if (now && !wasOpen) {
        void tick().then(() => sheet?.querySelector<HTMLElement>('.st-nav[aria-current="page"]')?.focus({ preventScroll: true }));
      } else if (!now && wasOpen) {
        const active = document.activeElement;
        const lost = !active || active === document.body || !!sheet?.contains(active);
        if (lost && returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
      }
      wasOpen = now;
    });
  });
</script>

<svelte:document onfocusout={onFocusOut} onkeydowncapture={onKeyCapture} />

{#if open}
  <div class="st-layer">
    <div class="st-scrim" role="presentation" onclick={close} transition:fade={{ duration: 300 }}></div>
    <div
      bind:this={sheet}
      class="st-sheet"
      role="dialog"
      aria-modal="true"
      aria-labelledby="st-title"
      tabindex="-1"
      in:slideIn
      out:slideOut
      {onkeydown}
    >
      <header class="st-top">
        <h1 id="st-title">Settings</h1>
        <IconButton icon="close" ariaLabel="Close settings" onclick={close} />
      </header>

      <nav class="st-rail" aria-label="Settings sections" bind:this={rail}>
        <ul>
          {#each SECTIONS as s, i (s.id)}
            <li>
              <button
                type="button"
                class="st-nav sl"
                aria-current={s.id === current.id ? 'page' : undefined}
                onclick={() => choose(s.id)}
                onkeydown={(e) => onRailKey(e, i)}
              >
                <Icon name={s.icon} size={20} />
                <span>{s.label}</span>
              </button>
            </li>
          {/each}
        </ul>
      </nav>

      <main class="st-body" bind:this={body} aria-label={current.label}>
        {#if current.id === 'appearance'}
          <Appearance />
        {:else if current.id === 'editor'}
          <Editor />
        {:else if current.id === 'security'}
          <Security />
        {:else if current.id === 'backup'}
          <Backup onrestored={close} />
        {:else if current.id === 'trash'}
          <Trash onopen={close} />
        {:else if current.id === 'about'}
          <About />
        {/if}
      </main>
    </div>
  </div>
{/if}

<style>
  /* While the sheet is open, the snackbar centres on it */
  :global(:root:has(.st-layer)) {
    --st-w: min(960px, calc(100vw - 48px));
  }

  .st-layer {
    position: fixed;
    inset: 0;
    z-index: 70;
    pointer-events: none;
  }

  .st-scrim {
    position: absolute;
    inset: 0;
    background: var(--md-sys-color-scrim);
    pointer-events: auto;
  }

  .st-sheet {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    display: grid;
    grid-template-columns: 232px minmax(0, 1fr);
    grid-template-rows: 72px minmax(0, 1fr);
    width: var(--st-w);
    border-radius: var(--shape-xl) 0 0 var(--shape-xl);
    background: var(--menu-bg);
    color: var(--md-sys-color-on-surface);
    box-shadow: var(--elev-5);
    outline: 0;
    pointer-events: auto;
  }

  .st-top {
    grid-column: 1 / -1;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 12px 0 28px;
  }

  h1 {
    margin: 0;
    font: 400 24px/32px var(--font-ui);
  }

  .st-rail {
    overflow-y: auto;
    padding: 0 12px 20px;
  }

  .st-rail ul {
    display: flex;
    flex-direction: column;
    gap: 2px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .st-nav {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    height: 48px;
    padding: 0 16px;
    border: 0;
    border-radius: var(--shape-full);
    background-color: transparent;
    font: 500 14px/20px var(--font-ui);
    color: var(--md-sys-color-on-surface-variant);
    text-align: left;
    white-space: nowrap;
  }

  .st-nav[aria-current='page'] {
    background-color: var(--md-sys-color-secondary-container);
    color: var(--md-sys-color-on-secondary-container);
    --sl-c: var(--md-sys-color-on-secondary-container);
  }

  .st-nav:focus-visible {
    outline-offset: -2px;
  }

  .st-body {
    overflow-y: auto;
    padding: 0 40px 40px 24px;
    scrollbar-gutter: stable;
  }
</style>
