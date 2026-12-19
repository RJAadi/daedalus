<!--
  A picture in a box's text (a diagram's preview, an image), shown through
  <img> at its display width, else its own size, and never wider than the
  box. Selected, it takes a 2 px primary outline 4 px out with a 12 px corner
  handle: drag it to resize (the aspect is kept; Escape puts it back). The
  drag goes as wide as the box lets the picture show, measured at the press:
  the box's set width, or the most a box without one grows to. Up to there
  the handle stays under the pointer, and the width kept is the width shown.
  Wider than that is the box's own right edge. A double-click on the picture
  opens it (`onopen`). A picture that can't be fetched shows as a quiet
  frame saying so (`failed`, figureWords.ts), with the kind's icon (`icon`),
  until its address changes; its accessible name keeps the picture's alt.

  `children` floats with it (the diagram's tools); the node view keeps
  `state` up to date and does what `onresize` and `onopen` ask.
-->
<script lang="ts" module>
  /** What the figure shows; the node view keeps it current. */
  export class FigureState {
    src = $state('');
    /** The picture's accessible name. */
    alt = $state('');
    /** The display width; null: the picture's own. */
    width = $state<number | null>(null);
    selected = $state(false);
  }

  /** The narrowest and widest a picture can be sized to. */
  export const MIN_DISPLAY_WIDTH = 48;
  export const MAX_DISPLAY_WIDTH = 4000;
</script>

<script lang="ts">
  import type { Snippet } from 'svelte';
  import Icon from '../ui/Icon.svelte';

  interface Props {
    state: FigureState;
    /** The kind's icon, for a picture that didn't load. */
    icon: string;
    /** What a picture that didn't load says (figureWords.ts). */
    failed: string;
    /** A new display width, from the corner handle. */
    onresize: (width: number) => void;
    /** A double-click on the picture. */
    onopen: () => void;
    children?: Snippet;
  }

  let { state: figure, icon, failed, onresize, onopen, children }: Props = $props();

  let img = $state<HTMLImageElement>();
  let broken = $state(false);
  /** The width while the corner is dragged. */
  let sizing = $state<number | null>(null);
  let drag: { pointer: number; x0: number; w0: number; most: number } | null = null;

  const shown = $derived(sizing ?? figure.width);

  /** A broken picture's name: what shows, then its alt, unless the alt is only the kind's name ("Image", "Diagram"). */
  const brokenName = $derived.by(() => {
    const alt = figure.alt.trim();
    return !alt || failed.toLowerCase().endsWith(` ${alt.toLowerCase()}.`) ? failed : `${failed} ${alt}`;
  });

  // A new picture (a save, another tab's): try again
  $effect(() => {
    void figure.src;
    broken = false;
  });

  // ---- The corner handle ----

  /**
   * The widest the picture can show where it is: asked for the most it can
   * be and measured, then put back in the same moment (nothing is drawn in
   * between). In a box without a set width, that is the box grown as far as
   * it goes, less its padding.
   */
  function room(el: HTMLImageElement): number {
    const was = el.style.width;
    el.style.width = `${MAX_DISPLAY_WIDTH}px`;
    const most = el.getBoundingClientRect().width;
    el.style.width = was;
    return most;
  }

  function press(e: PointerEvent) {
    if (e.button !== 0 || drag || !img) return;
    e.preventDefault();
    drag = { pointer: e.pointerId, x0: e.clientX, w0: img.getBoundingClientRect().width, most: Math.floor(room(img)) };
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    addEventListener('keydown', escape, true);
  }

  function move(e: PointerEvent) {
    if (!drag || e.pointerId !== drag.pointer) return;
    sizing = Math.round(Math.max(MIN_DISPLAY_WIDTH, Math.min(drag.most, drag.w0 + e.clientX - drag.x0)));
  }

  function stop(e: PointerEvent, keep: boolean) {
    if (!drag || e.pointerId !== drag.pointer) return;
    const width = sizing;
    end();
    if (keep && width !== null && width !== figure.width) onresize(width);
  }

  function end() {
    drag = null;
    sizing = null;
    removeEventListener('keydown', escape, true);
  }

  function escape(e: KeyboardEvent) {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    end();
  }

  $effect(() => () => removeEventListener('keydown', escape, true));
</script>

<div class="fig" class:is-selected={figure.selected} class:is-sizing={sizing !== null}>
  <div class="fig-frame">
    {#if broken}
      <p class="fig-broken" role="img" aria-label={brokenName}>
        <Icon name={icon} size={24} />
        <span>{failed}</span>
      </p>
    {:else}
      <img
        bind:this={img}
        class="fig-img"
        src={figure.src}
        alt={figure.alt}
        draggable="false"
        style:width={shown === null ? null : `${shown}px`}
        ondblclick={() => onopen()}
        onerror={() => (broken = true)}
      />
      <span
        class="fig-handle"
        aria-hidden="true"
        onpointerdown={press}
        onpointermove={move}
        onpointerup={(e) => stop(e, true)}
        onpointercancel={(e) => stop(e, false)}
      ></span>
    {/if}
  </div>
  {@render children?.()}
</div>

<style>
  /*
   * The node views' elements around a figure (DiagramView.ts, ImageView.ts):
   * not the box text's pre-wrap, under which the spaces between this markup's
   * elements would add lines below the picture; and never painted by the text
   * selection (the figure is selected as a whole).
   */
  :global(.ProseMirror .diagram),
  :global(.ProseMirror .image) {
    white-space: normal;
    user-select: none;
  }

  .fig {
    position: relative;
    width: fit-content;
    max-width: 100%;
    /* What floats below it doesn't move what follows; the gap keeps it off the picture */
    padding: 6px 0;
  }

  .fig-frame {
    position: relative;
    width: fit-content;
    max-width: 100%;
    border-radius: var(--shape-xs);
    outline: 2px solid transparent;
    outline-offset: 4px;
    transition: outline-color var(--dur-short2) linear;
  }

  .fig-img {
    display: block;
    max-width: 100%;
    height: auto;
    border-radius: var(--shape-xs);
    cursor: default;
  }

  /* No picture (it couldn't be fetched): a quiet hairline frame saying so */
  .fig-broken {
    display: grid;
    place-content: center;
    justify-items: center;
    gap: 4px;
    width: 200px;
    max-width: 100%;
    min-height: 96px;
    margin: 0;
    padding: 12px;
    border-radius: var(--shape-xs);
    box-shadow: inset 0 0 0 1px var(--md-sys-color-outline-variant);
    color: var(--md-sys-color-on-surface-3);
    font: 400 13px/20px var(--font-ui);
    text-align: center;
  }

  .fig.is-selected .fig-frame {
    outline-color: var(--md-sys-color-primary);
  }

  /* The corner handle: a 12 px primary dot on the outline's corner */
  .fig-handle {
    position: absolute;
    right: -11px;
    bottom: -11px;
    width: 12px;
    height: 12px;
    border-radius: 50%;
    background: var(--md-sys-color-primary);
    box-shadow: 0 0 0 2px var(--sheet);
    cursor: nwse-resize;
    touch-action: none;
    visibility: hidden;
  }

  .fig.is-selected .fig-handle {
    visibility: visible;
  }
</style>
