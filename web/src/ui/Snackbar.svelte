<!--
  M3 snackbar on the inverse surface (ui/snackbar.svelte.ts): the message, an
  optional action (Undo) in inverse primary, and Dismiss. A page's title shows
  in bold. It stays in the page as a polite live region, so each new message
  is announced, and is centred on the Settings sheet while that is open, else
  on the page sheet. While it is pointed at or has focus it is held, so its
  time doesn't run out under the pointer or the keyboard.

  Once it goes, the message still sliding away is hidden from assistive tech
  and its buttons can't take focus (`inert`). Focus that was in it goes back
  to what had it before (else to the page: `fallback`), unless its action
  put focus somewhere itself.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import Icon from './Icon.svelte';
  import RichText from './RichText.svelte';
  import { snackbar, type Snack, type SnackbarStore } from './snackbar.svelte.ts';

  /** Where focus goes when it closes with focus in it and what had focus before is gone: the page. */
  const pageFocus = () => document.querySelector<HTMLElement>('.canvas') ?? document.querySelector<HTMLElement>('main');

  let { store = snackbar, fallback = pageFocus }: { store?: SnackbarStore; fallback?: () => HTMLElement | null } = $props();

  let bar: HTMLDivElement;
  let pointed = $state(false);
  let focused = $state(false);
  const snack = $derived(store.current);
  const held = $derived(!!snack && (pointed || focused));
  $effect(() => store.hold(held));

  // The last message stays rendered while the snackbar slides away
  let last: Snack | null = null;
  const shown = $derived.by(() => (snack ? (last = snack) : last));

  /** What had focus before focus came into the snackbar. */
  let returnTo: HTMLElement | null = null;

  function focusIn(e: FocusEvent) {
    focused = true;
    const from = e.relatedTarget;
    if (from instanceof HTMLElement && !bar.contains(from)) returnTo = from;
  }

  // Gone with focus in it (before its buttons go inert): focus goes back, unless its action put it elsewhere
  $effect.pre(() => {
    if (snack) return;
    untrack(() => {
      const back = returnTo;
      returnTo = null;
      if (!bar?.contains(document.activeElement)) return;
      const to = back?.isConnected ? back : fallback();
      if (to) to.focus({ preventScroll: true });
      else (document.activeElement as HTMLElement | null)?.blur();
    });
  });

  /** Centred on the sheet, measured as each message comes up, and kept 16 px inside the window. */
  const EDGE = 16;
  let centre = $state<string | null>(null);
  $effect(() => {
    if (!snack) return;
    // The Settings sheet while it is open, else the page sheet
    const sheet = (document.querySelector('.st-sheet') ?? document.querySelector('.sheet'))?.getBoundingClientRect();
    if (!sheet || sheet.width <= 0) {
      centre = null;
      return;
    }
    // Its width is its content's, wherever it sits (max-content), so it can be measured here
    const half = bar.offsetWidth / 2;
    const x = sheet.left + sheet.width / 2;
    centre = `${Math.max(EDGE + half, Math.min(x, innerWidth - EDGE - half))}px`;
  });

  function act() {
    const current = snack;
    if (!current?.action) return;
    store.dismiss(current.id);
    current.action.run();
  }
</script>

<div
  bind:this={bar}
  class="snackbar"
  class:is-on={!!snack}
  role="status"
  aria-live="polite"
  style:--snack-x={centre}
  onpointerenter={() => (pointed = true)}
  onpointerleave={() => (pointed = false)}
  onfocusin={focusIn}
  onfocusout={(e) => (focused = bar.contains(e.relatedTarget as Node | null))}
>
  {#if shown}
    {@const gone = !snack}
    {#key shown.id}
      <span class="snackbar-text" aria-hidden={gone ? 'true' : undefined} inert={gone}><RichText text={shown.parts} /></span>
      {#if shown.action}
        <button type="button" class="snackbar-act sl" aria-hidden={gone ? 'true' : undefined} inert={gone} onclick={act}>{shown.action.label}</button>
      {/if}
      <button
        type="button"
        class="snackbar-close"
        aria-label="Dismiss"
        aria-hidden={gone ? 'true' : undefined}
        inert={gone}
        onclick={() => store.dismiss(shown.id)}
      >
        <Icon name="close" size={20} />
      </button>
    {/key}
  {/if}
</div>

<style>
  .snackbar {
    position: fixed;
    left: var(--snack-x, 50%);
    bottom: 24px;
    z-index: 75;
    display: flex;
    align-items: center;
    gap: 4px;
    width: max-content;
    max-width: min(600px, calc(100vw - 32px));
    min-height: 48px;
    padding: 4px 4px 4px 16px;
    border-radius: var(--shape-md);
    background: var(--md-sys-color-inverse-surface);
    color: var(--md-sys-color-inverse-on-surface);
    box-shadow: var(--elev-3);
    font: 400 14px/20px var(--font-ui);
    opacity: 0;
    pointer-events: none;
    transform: translate(-50%, 12px);
    transition:
      transform var(--dur-medium2) var(--ease-emphasized),
      opacity var(--dur-short4) linear;
  }

  .snackbar.is-on {
    opacity: 1;
    pointer-events: auto;
    transform: translate(-50%, 0);
  }

  .snackbar-text {
    padding: 10px 8px 10px 0;
  }

  .snackbar-text :global(b) {
    font-weight: 600;
  }

  .snackbar-act {
    flex: none;
    height: 40px;
    padding: 0 12px;
    border: 0;
    border-radius: var(--shape-full);
    background-color: transparent;
    color: var(--md-sys-color-inverse-primary);
    font: 500 14px/20px var(--font-ui);
    white-space: nowrap;
    --sl-c: var(--md-sys-color-inverse-primary);
  }

  .snackbar-close {
    position: relative;
    display: grid;
    flex: none;
    place-items: center;
    width: 40px;
    height: 40px;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: transparent;
    color: var(--md-sys-color-inverse-on-surface);
  }

  .snackbar-close::before {
    content: '';
    position: absolute;
    inset: 2px;
    border-radius: 50%;
    background: var(--md-sys-color-inverse-on-surface);
    opacity: 0;
    transition: opacity var(--dur-short2) linear;
  }

  .snackbar-close:hover::before {
    opacity: 0.08;
  }

  .snackbar-close:focus-visible::before,
  .snackbar-close:active::before {
    opacity: 0.1;
  }

  .snackbar-close :global(.i) {
    position: relative;
  }

  .snackbar-act:focus-visible,
  .snackbar-close:focus-visible {
    outline-color: var(--md-sys-color-inverse-primary);
  }
</style>
