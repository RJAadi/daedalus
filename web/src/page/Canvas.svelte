<!--
  The page's canvas: where boxes sit, in canvas pixels from its top-left
  corner (the snap grid's origin, where the dots and ruled lines start too).
  It is as large as its boxes plus 400 px right and down, and never smaller
  than the view, so the page grows and scrolls both ways as boxes go further.

  A press on an empty spot asks for a new box there. A drag on a box's grip
  moves it (with the other selected boxes), on the 8 px grid unless Alt is
  held or snapping is off in Settings (with the Ruled background, its top
  lands where its text sits on the rules); a drag on its right edge sets its
  width (120 px at least). Near the edge of the view during a drag the page
  scrolls along. Escape puts a drag back where it started. A press on the
  grip without a drag selects the box (Shift adds it).
-->
<script lang="ts">
  import { SvelteMap, SvelteSet } from 'svelte/reactivity';
  import type { Box, DocJSON, Id, Settings } from '@daedalus/shared';
  import type { BoxEditorHandle, EditorServices } from '../editor/createBoxEditor.ts';
  import Button from '../ui/Button.svelte';
  import type { Size } from '../types.ts';
  import BoxFrame from './BoxFrame.svelte';
  import type { PageBoxes } from './boxes.svelte.ts';
  import { canvasExtent, movedTo, resizedTo, stackOrder } from './geometry.ts';
  import type { Selection } from './selection.svelte.ts';

  interface Props {
    model: PageBoxes;
    selection: Selection;
    settings: Settings;
    services: EditorServices;
    /** The scrolling view the canvas sits in, and the part of it the canvas fills at least. */
    scroller: HTMLElement | null;
    viewport: Size;
    /** The box being typed in: drawn on top. */
    focusedId: Id | null;
    menuFor: Id | null;
    el?: HTMLDivElement;
    oncreate: (at: { x: number; y: number }, e: PointerEvent) => void;
    onready: (id: Id, editor: BoxEditorHandle | null) => void;
    onchange: (id: Id, doc: DocJSON, empty: boolean) => void;
    onfocus: (id: Id, focused: boolean, empty: boolean) => void;
    onmenu: (id: Id, anchor: HTMLElement, at?: { x: number; y: number }) => void;
    /** A press on a box's grip or edge: the box itself takes focus (out of its text). */
    onframe: (id: Id) => void;
    /** A conflict copy's Keep this copy and Delete copy. */
    onkeep: (id: Id) => void;
    ondeletecopy: (id: Id) => void;
  }

  let {
    model,
    selection,
    settings,
    services,
    scroller,
    viewport,
    focusedId,
    menuFor,
    el = $bindable(),
    oncreate,
    onready,
    onchange,
    onfocus,
    onmenu,
    onframe,
    onkeep,
    ondeletecopy,
  }: Props = $props();

  /** How far the pointer goes before a press on the grip becomes a drag. */
  const DRAG_START = 4;
  /** Within this far of the view's edge a drag scrolls the page, up to the top speed (px per frame). */
  const EDGE = 32;
  const EDGE_SPEED = 16;

  /** Each box's rendered size, as its frame reports it. */
  const sizes = new SvelteMap<Id, Size>();
  /** The boxes being dragged now. */
  const dragging = new SvelteSet<Id>();

  /** A box's rendered size (a box not measured yet counts as the narrowest). */
  export function sizeOf(id: Id): Size | null {
    return sizes.get(id) ?? null;
  }

  const list = $derived([...model.boxes.values()]);

  const extent = $derived(
    canvasExtent(
      list.map((b) => {
        const s = sizes.get(b.id);
        return { x: b.x, y: b.y, w: s?.w ?? b.width ?? 120, h: s?.h ?? 40 };
      }),
      viewport
    )
  );

  /** Stacking: by z, and the box being typed in or dragged above the rest. */
  const layers = $derived.by(() => {
    const order = stackOrder(list);
    const top = order.length + 1;
    const out = new Map<Id, number>();
    order.forEach((id, i) => out.set(id, dragging.has(id) || id === focusedId ? top : i + 1));
    return out;
  });

  // ---- New boxes ----

  function pressCanvas(e: PointerEvent) {
    if (e.button !== 0 || e.target !== el) return;
    const r = el.getBoundingClientRect();
    oncreate({ x: e.clientX - r.left, y: e.clientY - r.top }, e);
  }

  // ---- Drags ----

  interface Gesture {
    mode: 'move' | 'resize';
    id: Id;
    pointerId: number;
    x0: number;
    y0: number;
    scroll0: { left: number; top: number };
    x: number;
    y: number;
    alt: boolean;
    shift: boolean;
    moved: boolean;
    start: Box[];
    width0: number;
    frame: number;
    speed: { x: number; y: number };
  }

  let gesture: Gesture | null = null;

  function press(e: PointerEvent, id: Id, mode: 'move' | 'resize') {
    if (e.button !== 0 || gesture) return;
    e.stopPropagation();
    onframe(id);
    const box = model.boxes.get(id);
    if (!box) return;
    gesture = {
      mode,
      id,
      pointerId: e.pointerId,
      x0: e.clientX,
      y0: e.clientY,
      scroll0: { left: scroller?.scrollLeft ?? 0, top: scroller?.scrollTop ?? 0 },
      x: e.clientX,
      y: e.clientY,
      alt: e.altKey,
      shift: e.shiftKey,
      moved: false,
      start: [],
      width0: box.width ?? sizes.get(id)?.w ?? 120,
      frame: 0,
      speed: { x: 0, y: 0 },
    };
    (e.currentTarget as Element | null)?.setPointerCapture?.(e.pointerId);
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
    addEventListener('pointercancel', cancel);
    addEventListener('keydown', escape, true);
  }

  function stop() {
    removeEventListener('pointermove', move);
    removeEventListener('pointerup', up);
    removeEventListener('pointercancel', cancel);
    removeEventListener('keydown', escape, true);
    if (gesture?.frame) cancelAnimationFrame(gesture.frame);
    gesture = null;
    dragging.clear();
  }

  /** Where the boxes are for the pointer now (the page may have scrolled under it). */
  function follow(g: Gesture) {
    const dx = g.x - g.x0 + (scroller ? scroller.scrollLeft - g.scroll0.left : 0);
    const dy = g.y - g.y0 + (scroller ? scroller.scrollTop - g.scroll0.top : 0);
    const snapOn = settings.editor.snap && !g.alt;
    const ruled = snapOn && settings.page.background === 'ruled';
    if (g.mode === 'move') for (const s of g.start) model.place(s.id, movedTo(s, dx, dy, snapOn, ruled));
    else model.size(g.id, resizedTo(g.width0 + dx, snapOn));
  }

  function move(e: PointerEvent) {
    const g = gesture;
    if (!g || e.pointerId !== g.pointerId) return;
    g.x = e.clientX;
    g.y = e.clientY;
    g.alt = e.altKey;
    if (!g.moved) {
      if (Math.hypot(g.x - g.x0, g.y - g.y0) < DRAG_START) return;
      g.moved = true;
      if (g.mode === 'move') {
        if (!selection.has(g.id)) selection.pick(g.id, g.shift);
        g.start = model.hold(selection.has(g.id) ? selection.list() : [g.id]);
        for (const b of g.start) dragging.add(b.id);
      } else {
        g.start = model.hold([g.id]);
      }
    }
    follow(g);
    edgeScroll(g);
  }

  /** Near an edge of the view, the page scrolls along with the drag. */
  function edgeScroll(g: Gesture) {
    if (!scroller) return;
    const r = scroller.getBoundingClientRect();
    const pull = (p: number, lo: number, hi: number) =>
      p < lo + EDGE ? -Math.min(EDGE_SPEED, Math.ceil((lo + EDGE - p) / 2)) : p > hi - EDGE ? Math.min(EDGE_SPEED, Math.ceil((p - hi + EDGE) / 2)) : 0;
    g.speed = { x: pull(g.x, r.left, r.right), y: pull(g.y, r.top, r.bottom) };
    if ((g.speed.x || g.speed.y) && !g.frame) g.frame = requestAnimationFrame(() => tickScroll(g));
  }

  function tickScroll(g: Gesture) {
    g.frame = 0;
    if (gesture !== g || !scroller || (!g.speed.x && !g.speed.y)) return;
    const before = { left: scroller.scrollLeft, top: scroller.scrollTop };
    scroller.scrollBy(g.speed.x, g.speed.y);
    if (scroller.scrollLeft !== before.left || scroller.scrollTop !== before.top) follow(g);
    g.frame = requestAnimationFrame(() => tickScroll(g));
  }

  function up(e: PointerEvent) {
    const g = gesture;
    if (!g || e.pointerId !== g.pointerId) return;
    g.alt = e.altKey;
    if (g.moved) follow(g);
    stop();
    if (!g.moved) {
      if (g.mode === 'move') selection.pick(g.id, g.shift);
      return;
    }
    model.drop(g.mode, g.start);
  }

  function cancel() {
    const g = gesture;
    if (!g) return;
    stop();
    if (g.moved) model.cancel(g.start);
  }

  function escape(e: KeyboardEvent) {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    cancel();
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
  bind:this={el}
  class="canvas"
  role="region"
  aria-label="Page content"
  tabindex="-1"
  data-bg={settings.page.background}
  style:width="{extent.w}px"
  style:height="{extent.h}px"
  onpointerdown={pressCanvas}
  onmousedown={(e) => {
    // The new box's text takes focus, not the canvas
    if (e.target === el) e.preventDefault();
  }}
>
  {#each list as box (box.id)}
    <BoxFrame
      {box}
      selected={selection.has(box.id)}
      focused={focusedId === box.id}
      dragging={dragging.has(box.id)}
      layer={layers.get(box.id) ?? 1}
      menuOpen={menuFor === box.id}
      refused={model.saver.refusal(box.id) ?? null}
      editedAt={model.saver.copyEditedAt(box.id)}
      {settings}
      {services}
      onready={(editor) => onready(box.id, editor)}
      onchange={(doc, empty) => onchange(box.id, doc, empty)}
      onfocus={(focused, empty) => onfocus(box.id, focused, empty)}
      onpress={(e, mode) => press(e, box.id, mode)}
      onmenu={(anchor, at) => onmenu(box.id, anchor, at)}
      onsize={(size) => sizes.set(box.id, size)}
      onkeep={() => onkeep(box.id)}
      ondeletecopy={() => ondeletecopy(box.id)}
    />
  {/each}

  {#if model.failed}
    <div class="canvas-note" role="alert">
      <p>Couldn’t load this page.</p>
      <Button variant="tonal" onclick={() => void model.load()}>Retry</Button>
    </div>
  {:else if model.loaded && !list.length}
    <p class="canvas-hint">Click anywhere to start typing.</p>
  {/if}
</div>

<style>
  .canvas {
    position: relative;
    flex: none;
    /* Box stacking stays inside the canvas */
    isolation: isolate;
    outline: 0;
    cursor: text;
  }

  /* Page backgrounds: on the canvas only, from its origin, so a box on the grid sits on the pattern */
  .canvas[data-bg='dots'] {
    background-image: radial-gradient(circle at 1px 1px, var(--dot) 1px, transparent 1.6px);
    background-position: -1px -1px;
    background-size: var(--dot-pitch) var(--dot-pitch);
  }

  .canvas[data-bg='ruled'] {
    background-image: linear-gradient(to bottom, transparent calc(var(--rule-pitch) - 1px), var(--rule) calc(var(--rule-pitch) - 1px));
    background-size: 100% var(--rule-pitch);
  }

  .canvas-hint {
    position: absolute;
    top: 16px;
    left: 40px;
    font: 400 16px/24px var(--font-ui);
    color: var(--md-sys-color-on-surface-3);
    pointer-events: none;
  }

  .canvas-note {
    position: absolute;
    top: 16px;
    left: 40px;
    display: flex;
    align-items: center;
    gap: 16px;
    font: 400 16px/24px var(--font-ui);
    color: var(--md-sys-color-on-surface);
    cursor: auto;
  }
</style>
