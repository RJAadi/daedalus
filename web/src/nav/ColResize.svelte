<!--
  A column's resize handle, at its right edge: drag it, or focus it and use
  the arrow keys (8 px a step; Home and End go to the narrowest and widest); a
  double-click puts the default width back. The width shows live while it is
  dragged and is kept (prefs) when it is let go. `line` draws the hairline at
  rest (between Sections and Pages); every handle shows a primary hairline
  while hovered or dragged.
-->
<script lang="ts">
  import { NAV_LIMITS, NAV_WIDTHS, type NavWidths } from '../lib/prefs.ts';

  interface Props {
    key: keyof NavWidths;
    width: number;
    /** The column's name, for "Resize …". */
    label: string;
    line?: boolean;
    /** Where it sits in its positioned parent. */
    left?: string;
    right?: string;
    /** While dragging (save false), and once let go or stepped (save true). */
    onresize: (key: keyof NavWidths, width: number, save: boolean) => void;
  }

  let { key, width, label, line = false, left, right, onresize }: Props = $props();

  const STEP = 8;
  const limits = $derived(NAV_LIMITS[key]);
  let drag = $state<{ pointerId: number; x0: number; w0: number } | null>(null);

  const clamp = (w: number) => Math.round(Math.min(limits[1], Math.max(limits[0], w)));

  function onpointerdown(e: PointerEvent) {
    if (e.button !== 0) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag = { pointerId: e.pointerId, x0: e.clientX, w0: width };
    document.documentElement.classList.add('is-resizing');
  }

  function onpointermove(e: PointerEvent) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    onresize(key, clamp(drag.w0 + e.clientX - drag.x0), false);
  }

  function onpointerup(e: PointerEvent) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const w = clamp(drag.w0 + e.clientX - drag.x0);
    drag = null;
    document.documentElement.classList.remove('is-resizing');
    onresize(key, w, true);
  }

  function onkeydown(e: KeyboardEvent) {
    const next =
      e.key === 'ArrowLeft' ? width - STEP : e.key === 'ArrowRight' ? width + STEP : e.key === 'Home' ? limits[0] : e.key === 'End' ? limits[1] : null;
    if (next === null) return;
    e.preventDefault();
    onresize(key, clamp(next), true);
  }
</script>

<!-- A focusable separator is the ARIA window splitter, an interactive widget the checker doesn't know -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
  class="col-resize"
  class:line
  class:is-active={!!drag}
  style:left
  style:right
  role="separator"
  aria-orientation="vertical"
  aria-label="Resize {label}"
  aria-valuenow={width}
  aria-valuemin={limits[0]}
  aria-valuemax={limits[1]}
  tabindex="0"
  {onpointerdown}
  {onpointermove}
  {onpointerup}
  onpointercancel={onpointerup}
  ondblclick={() => onresize(key, NAV_WIDTHS[key], true)}
  {onkeydown}
></div>

<style>
  .col-resize {
    position: absolute;
    top: 16px;
    bottom: 16px;
    z-index: 2;
    width: 8px;
    cursor: col-resize;
    touch-action: none;
    outline: 0;
  }

  .col-resize::after {
    content: '';
    position: absolute;
    top: 0;
    bottom: 0;
    left: 3.5px;
    width: 1px;
    background: transparent;
    transition:
      background-color var(--dur-short2) linear,
      transform var(--dur-short2) linear;
  }

  .col-resize.line::after {
    background: var(--md-sys-color-outline-variant);
  }

  .col-resize:hover::after,
  .col-resize.is-active::after,
  .col-resize:focus-visible::after {
    background: var(--md-sys-color-primary);
    transform: scaleX(2);
  }

  .col-resize:focus-visible {
    border-radius: var(--shape-full);
    box-shadow: 0 0 0 2px var(--md-sys-color-primary);
  }
</style>
