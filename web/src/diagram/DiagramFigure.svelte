<!--
  A diagram in a box: its SVG preview, shown only through <img>, at its
  display width (else its own size), never wider than the box. Selected, it
  takes a 2 px primary outline 4 px out with a 12 px corner handle (drag it
  to resize; the aspect is kept, Escape puts it back), and a floating pill
  below it with "Edit" and the diagram's menu: Edit, Download (.drawio, .svg,
  .png) and Delete. A double-click on the picture edits it too. The pill
  shows while the box has focus (and while its menu is open).

  DiagramView.ts keeps `state` up to date and does what `actions` ask.
-->
<script lang="ts" module>
  import type { DownloadFormat } from './download.ts';

  /** What the figure shows; the node view keeps it current. */
  export class DiagramFigureState {
    src = $state('');
    /** The display width; null: the diagram's own. */
    width = $state<number | null>(null);
    selected = $state(false);
  }

  export interface DiagramFigureActions {
    edit(): void;
    download(format: DownloadFormat): void;
    remove(): void;
    /** A new display width, from the corner handle. */
    resize(width: number): void;
  }

  /** The narrowest and widest a diagram can be sized to. */
  export const MIN_DISPLAY_WIDTH = 48;
  export const MAX_DISPLAY_WIDTH = 4000;
</script>

<script lang="ts">
  import { motion } from '../motion/motion.svelte.ts';
  import Button from '../ui/Button.svelte';
  import Icon from '../ui/Icon.svelte';
  import Menu, { type MenuEntry } from '../ui/Menu.svelte';

  interface Props {
    state: DiagramFigureState;
    actions: DiagramFigureActions;
  }

  let { state: figure, actions }: Props = $props();

  let img: HTMLImageElement;
  let more = $state<HTMLButtonElement>();
  let menuOpen = $state(false);
  let broken = $state(false);
  /** The width while the corner is dragged. */
  let sizing = $state<number | null>(null);
  let drag: { pointer: number; x0: number; w0: number } | null = null;

  const shown = $derived(sizing ?? figure.width);

  // A new picture (a save, another tab's): try again
  $effect(() => {
    void figure.src;
    broken = false;
  });

  const entries: MenuEntry[] = [
    { kind: 'item', label: 'Edit', icon: 'edit', onselect: () => actions.edit() },
    {
      kind: 'item',
      label: 'Download',
      icon: 'download',
      submenu: [
        { kind: 'item', label: '.drawio', onselect: () => actions.download('drawio') },
        { kind: 'item', label: '.svg', onselect: () => actions.download('svg') },
        { kind: 'item', label: '.png', onselect: () => actions.download('png') },
      ],
    },
    { kind: 'separator' },
    { kind: 'item', label: 'Delete', icon: 'delete', danger: true, onselect: () => actions.remove() },
  ];

  // ---- The corner handle ----

  const clamp = (w: number) => Math.round(Math.min(MAX_DISPLAY_WIDTH, Math.max(MIN_DISPLAY_WIDTH, w)));

  function press(e: PointerEvent) {
    if (e.button !== 0 || drag) return;
    e.preventDefault();
    drag = { pointer: e.pointerId, x0: e.clientX, w0: img.getBoundingClientRect().width };
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    addEventListener('keydown', escape, true);
  }

  function move(e: PointerEvent) {
    if (!drag || e.pointerId !== drag.pointer) return;
    sizing = clamp(drag.w0 + e.clientX - drag.x0);
  }

  function stop(e: PointerEvent, keep: boolean) {
    if (!drag || e.pointerId !== drag.pointer) return;
    const width = sizing;
    end();
    if (keep && width !== null && width !== figure.width) actions.resize(width);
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

<div class="dg" class:is-selected={figure.selected} class:is-open={menuOpen} class:is-sizing={sizing !== null}>
  <div class="dg-frame">
    <img
      bind:this={img}
      class="dg-img"
      class:is-broken={broken}
      src={figure.src}
      alt="Diagram"
      draggable="false"
      style:width={shown === null ? null : `${shown}px`}
      ondblclick={() => actions.edit()}
      onerror={() => (broken = true)}
    />
    <span
      class="dg-handle"
      aria-hidden="true"
      onpointerdown={press}
      onpointermove={move}
      onpointerup={(e) => stop(e, true)}
      onpointercancel={(e) => stop(e, false)}
    ></span>
  </div>
  <div class="dg-tools" role="toolbar" aria-label="Diagram">
    <Button variant="tonal" small icon="edit" onclick={() => actions.edit()}>Edit</Button>
    <button
      bind:this={more}
      type="button"
      class="dg-more sl"
      aria-label="Diagram options"
      aria-haspopup="menu"
      aria-expanded={menuOpen}
      onclick={() => (menuOpen = !menuOpen)}
    >
      <Icon name="more_vert" size={20} />
    </button>
  </div>
</div>

{#if menuOpen}
  <Menu anchor={more ?? null} {entries} label="Diagram options" reduced={motion.reduced} onclose={() => (menuOpen = false)} />
{/if}

<style>
  /*
   * The node view's element around the figure (DiagramView.ts): not the box
   * text's pre-wrap, under which the spaces between this markup's elements
   * would add lines below the picture; and never painted by the text
   * selection (the figure is selected as a whole).
   */
  :global(.ProseMirror .diagram) {
    white-space: normal;
    user-select: none;
  }

  .dg {
    position: relative;
    width: fit-content;
    max-width: 100%;
    /* The pill floats below without moving what follows; the gap keeps it off the picture */
    padding: 6px 0;
  }

  .dg-frame {
    position: relative;
    width: fit-content;
    max-width: 100%;
    border-radius: var(--shape-xs);
    outline: 2px solid transparent;
    outline-offset: 4px;
    transition: outline-color var(--dur-short2) linear;
  }

  .dg-img {
    display: block;
    max-width: 100%;
    height: auto;
    border-radius: var(--shape-xs);
    cursor: default;
  }

  /* No preview (the diagram couldn't be fetched): a quiet frame, the alt text inside */
  .dg-img.is-broken {
    min-width: 160px;
    min-height: 80px;
    box-shadow: inset 0 0 0 1px var(--md-sys-color-outline-variant);
    color: var(--md-sys-color-on-surface-3);
    font: 400 13px/20px var(--font-ui);
  }

  .dg.is-selected .dg-frame {
    outline-color: var(--md-sys-color-primary);
  }

  /* The corner handle: a 12 px primary dot on the outline's corner */
  .dg-handle {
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

  .dg.is-selected .dg-handle {
    visibility: visible;
  }

  /* The tools: a pill below the picture's right end, raised (level 2) over whatever follows */
  .dg-tools {
    position: absolute;
    top: calc(100% + 4px);
    right: -6px;
    z-index: 2;
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 4px;
    border-radius: var(--shape-full);
    background: var(--menu-bg);
    box-shadow: var(--elev-2);
    visibility: hidden;
    opacity: 0;
    transform: translateY(-4px);
    transition:
      opacity var(--dur-short4) linear,
      transform var(--dur-short4) var(--ease-standard),
      visibility 0s linear var(--dur-short4);
  }

  :global(.box:focus-within) .dg.is-selected:not(.is-sizing) .dg-tools,
  .dg.is-open .dg-tools {
    visibility: visible;
    opacity: 1;
    transform: none;
    transition:
      opacity var(--dur-short4) linear,
      transform var(--dur-short4) var(--ease-emphasized-decel);
  }

  .dg-more {
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background-color: transparent;
    color: var(--md-sys-color-on-surface-variant);
  }

  .dg-more[aria-expanded='true'] {
    --sl: 10%;
  }

  .dg-more:focus-visible {
    outline: 2px solid var(--md-sys-color-primary);
    outline-offset: 2px;
  }
</style>
