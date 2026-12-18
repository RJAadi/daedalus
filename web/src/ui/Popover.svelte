<!--
  A small floating panel anchored to a control, for editors that need more room
  than their spot (a date, a colour), or a menu-like panel whose
  rows hold their own buttons (`menu`: the menu's 6 px padding, no gap). It
  hangs from the anchor's left edge, or its right (`align="end"`). It renders
  at the end of the body, keeps Tab inside itself, and closes on Escape or a press outside. However it closes (Escape,
  or its owner's Cancel, Done or a pick), focus that was inside it goes back to
  `opener` (the anchor by default, or the anchor once the opener is gone).
  Inside a dialog it renders into the dialog, so it shows above it.
  It takes focus when it opens, unless `autofocus` is off (search results,
  whose field keeps the caret and the keys).
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import { onMount, tick } from 'svelte';
  import { trapTab } from './focus.ts';

  interface Props {
    anchor: HTMLElement;
    label: string;
    width?: number;
    /** Line up with the anchor's left edge (start) or its right (end). */
    align?: 'start' | 'end';
    /** The menu look: 6 px padding and no gap between rows. */
    menu?: boolean;
    /** Focus its first control on opening (off: focus stays where it is). */
    autofocus?: boolean;
    /** Where focus goes back to when it closes, when not the anchor (a second button that opens it). */
    opener?: HTMLElement | null;
    onclose: () => void;
    children: Snippet;
  }

  let { anchor, label, width = 320, align = 'start', menu = false, autofocus = true, opener = null, onclose, children }: Props = $props();

  let panel: HTMLDivElement;
  let pos = $state({ left: 0, top: 0 });

  const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), select, textarea, a[href], [tabindex="0"]';

  function portal(node: HTMLElement) {
    (anchor.closest('.dialog') ?? document.body).appendChild(node);
    return { destroy: () => node.remove() };
  }

  function place() {
    const r = anchor.getBoundingClientRect();
    const w = panel.offsetWidth;
    const h = panel.offsetHeight;
    const left = Math.max(8, Math.min(align === 'end' ? r.right - w : r.left, innerWidth - w - 8));
    const below = r.bottom + 6;
    const top = below + h > innerHeight - 8 && r.top - h - 6 > 8 ? r.top - h - 6 : Math.min(below, innerHeight - h - 8);
    pos = { left, top: Math.max(8, top) };
  }

  /** Whether focus is in the panel: then closing gives it back, rather than leaving it on <body>. */
  let focusInside = false;

  function onfocusout(e: FocusEvent) {
    // No related target: the focused control is going away (or the window lost focus), so focus is still ours
    if (e.relatedTarget) focusInside = panel.contains(e.relatedTarget as Node);
  }

  function restoreFocus() {
    const to = opener?.isConnected ? opener : anchor;
    if (to.isConnected) to.focus({ preventScroll: true });
  }

  function close() {
    onclose();
    restoreFocus();
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (trapTab(e, panel, FOCUSABLE, (el) => !!el.offsetParent)) {
      e.stopPropagation();
    }
  }

  onMount(() => {
    place();
    if (autofocus) tick().then(() => panel.querySelector<HTMLElement>(FOCUSABLE)?.focus({ preventScroll: true }));
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!panel.contains(target) && !anchor.contains(target)) onclose();
    };
    const ro = new ResizeObserver(place);
    ro.observe(panel);
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('resize', place);
    return () => {
      ro.disconnect();
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('resize', place);
      // Closed by its owner (Cancel, Done, a pick): the control that had focus is gone, so focus goes back
      if (focusInside) {
        void tick().then(() => {
          const active = document.activeElement;
          if (!active || active === document.body || !active.isConnected) restoreFocus();
        });
      }
    };
  });
</script>

<!-- Moved to the dialog or the body; the hidden placeholder keeps this component's place, so a block holding it never loses track of its own nodes -->
<div class="portal-home" hidden>
  <div
    bind:this={panel}
    use:portal
    class="pop"
    class:menu
    class:end={align === 'end'}
    role="dialog"
    aria-label={label}
    tabindex="-1"
    style:left="{pos.left}px"
    style:top="{pos.top}px"
    style:width="{width}px"
    {onkeydown}
    onfocusin={() => (focusInside = true)}
    {onfocusout}
  >
    {@render children()}
  </div>
</div>

<style>
  .pop {
    position: fixed;
    z-index: 75;
    display: flex;
    flex-direction: column;
    gap: 12px;
    max-width: calc(100vw - 16px);
    padding: 14px;
    border-radius: var(--shape-lg);
    background: var(--menu-bg);
    color: var(--md-sys-color-on-surface);
    box-shadow: var(--elev-3);
    outline: 0;
    /* Primary text that reads at AA on this lighter surface (theme/roles.ts raisedPrimary) */
    --md-sys-color-primary: var(--primary-raised);
    transform-origin: top left;
    animation: pop-in var(--dur-short4) var(--ease-emphasized-decel);
  }

  .pop.menu {
    gap: 0;
    padding: 6px;
  }

  .pop.end {
    transform-origin: top right;
  }

  @keyframes pop-in {
    from {
      opacity: 0;
      transform: scaleY(0.85);
    }
  }

  :global(:root[data-motion='reduced']) .pop {
    animation-duration: 1ms;
  }
</style>
