<!--
  The open page: its head (title and date) and its canvas of boxes, in the
  sheet's scrolling view. The page scrolls right and down to fit its boxes;
  when it is wider than the view, the clipped edge fades.

  Keys on the canvas (when no box is being typed in):
  - arrows nudge the selected boxes one grid step (8 px);
  - Delete (or Backspace) deletes them, with "Undo" in the snackbar;
  - Ctrl+Z / Ctrl+Shift+Z (Ctrl+Y) undo and redo page operations;
  - Enter types in the selected box; Shift+F10 or the menu key opens its menu;
  - Escape deselects.
  Inside a box, Escape leaves it (it stays selected), and Ctrl+Z is the
  text's own undo. The app's chords (Ctrl+Alt+N, Ctrl+\, Ctrl+E, …) are not
  taken here.
-->
<script lang="ts" module>
  import type { BoxEditorHandle } from '../editor/createBoxEditor.ts';
  import type { DocJSON, Id } from '@daedalus/shared';
  import type { InsertKind } from './InsertBar.svelte';

  /** Where an insert from the insert bar goes: the box being typed in (at its caret), or a new box. */
  export type InsertTarget =
    | { kind: 'box'; id: Id; editor: BoxEditorHandle }
    | { kind: 'new'; at: { x: number; y: number }; create: (doc: DocJSON) => Id };

  /** What each kind does with its target; filled in as the kinds are built. */
  export const INSERTERS: Partial<Record<InsertKind, (target: InsertTarget) => void>> = {};
</script>

<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
  import type { Page } from '@daedalus/shared';
  import type { EditorServices } from '../editor/createBoxEditor.ts';
  import { api } from '../lib/api.ts';
  import { isMac } from '../lib/keyboard.ts';
  import { app } from '../lib/state.svelte.ts';
  import { motion } from '../motion/motion.svelte.ts';
  import Menu, { type MenuEntry } from '../ui/Menu.svelte';
  import { snackbar } from '../ui/snackbar.svelte.ts';
  import Canvas from './Canvas.svelte';
  import PageHeader from './PageHeader.svelte';
  import { PageBoxes } from './boxes.svelte.ts';
  import { nudged, pointToBox } from './geometry.ts';
  import { centrePlacement } from './placement.ts';
  import { Selection } from './selection.svelte.ts';

  interface Props {
    page: Page;
    /** The view is scrolled down from the top (the sheet bar shows its edge). */
    onscrolled?: (scrolled: boolean) => void;
  }

  let { page, onscrolled }: Props = $props();

  const model = new PageBoxes(untrack(() => page.id));
  const selection = new Selection();
  const editors = new Map<Id, BoxEditorHandle>();

  let scroller = $state<HTMLDivElement | null>(null);
  let canvasEl = $state<HTMLDivElement>();
  let viewport = $state({ w: 0, h: 0 });
  let fade = $state({ left: false, right: false });
  /** The box being typed in. */
  let focusedId = $state<Id | null>(null);
  let menu = $state<{ id: Id; anchor: HTMLElement; at?: { x: number; y: number } } | null>(null);
  /** Where focus goes when the box menu closes: its box (read as the menu closes, after `menu` is cleared). */
  let menuReturn = $state.raw<HTMLElement | null>(null);
  /** A new box waiting for its editor, and where its caret goes. */
  let caret: { id: Id; x: number; y: number } | null = null;

  const snapOn = $derived(app.settings.editor.snap);

  model.onGone = (id) => {
    selection.remove(id);
    if (focusedId === id) focusedId = null;
    if (menu?.id === id) menu = null;
  };

  const services: EditorServices = {
    uploadImage: (file) => api.assets.upload(file, file.name),
    openDiagram: () => {},
    detect: async () => ({ id: 'plain', confidence: 0, by: 'none' }),
    snackbar,
  };

  onMount(() => {
    void model.load();
    const stop = app.onEvent((event) => {
      if (event.type === 'reset') void model.load();
      else model.apply(event);
    });
    const observer = new ResizeObserver(measure);
    if (scroller) observer.observe(scroller);
    if (canvasEl) observer.observe(canvasEl);
    return () => {
      stop();
      observer.disconnect();
      model.flush();
    };
  });

  // Back after the stream dropped: what changed meanwhile, and what didn't save
  let wasConnected = untrack(() => app.connected);
  $effect(() => {
    const connected = app.connected;
    untrack(() => {
      if (connected && !wasConnected) void model.load().then(() => model.retry());
      wasConnected = connected;
    });
  });

  // ---- The view ----

  function measure() {
    if (!scroller || !canvasEl) return;
    viewport = { w: scroller.clientWidth, h: Math.max(0, scroller.clientHeight - canvasEl.offsetTop) };
    edges();
  }

  /** Fade an edge that has more page past it. */
  function edges() {
    if (!scroller) return;
    const max = scroller.scrollWidth - scroller.clientWidth;
    const left = scroller.scrollLeft > 1;
    const right = scroller.scrollLeft < max - 1;
    if (left !== fade.left || right !== fade.right) fade = { left, right };
  }

  function scrolled() {
    edges();
    onscrolled?.((scroller?.scrollTop ?? 0) > 0);
  }

  const frameOf = (id: Id) => canvasEl?.querySelector<HTMLElement>(`.box[data-id="${CSS.escape(id)}"]`) ?? null;

  /** Focus fell off the page (a box it was on went): back to the canvas, so the keys keep working. */
  function keepFocus() {
    const active = document.activeElement;
    if (!active || active === document.body || !active.isConnected) canvasEl?.focus({ preventScroll: true });
  }

  // ---- Boxes ----

  function create(at: { x: number; y: number }, e: PointerEvent) {
    menu = null;
    selection.clear();
    const draft = model.draft(pointToBox(at, snapOn && !e.altKey));
    caret = { id: draft.id, x: e.clientX, y: e.clientY };
  }

  function ready(id: Id, editor: BoxEditorHandle | null) {
    if (!editor) {
      editors.delete(id);
      return;
    }
    editors.set(id, editor);
    if (caret?.id === id) {
      const { x, y } = caret;
      caret = null;
      editor.focusAt(x, y);
    }
  }

  function focusChange(id: Id, focused: boolean, empty: boolean) {
    if (focused) {
      focusedId = id;
      selection.clear();
      return;
    }
    if (focusedId === id) focusedId = null;
    // The window lost focus, not the box: it saves, and stays even when empty
    model.left(id, empty && document.hasFocus());
  }

  /** A press on a box's grip or edge: the box takes focus, out of its text. */
  function focusFrame(id: Id) {
    menu = null;
    frameOf(id)?.focus({ preventScroll: true });
  }

  /** Escape in a box: out of its text, and selected. */
  function leave(id: Id) {
    frameOf(id)?.focus({ preventScroll: true });
    if (model.boxes.has(id)) selection.only([id]);
    else void tick().then(keepFocus);
  }

  function deleteBoxes(ids: Id[]) {
    const op = model.remove(ids);
    void tick().then(keepFocus);
    if (!op) return;
    const n = op.before.length;
    snackbar.show({ text: n > 1 ? `${n} boxes deleted` : 'Box deleted', action: { label: 'Undo', run: () => model.undoOp(op) } });
  }

  // ---- The box menu ----

  function openMenu(id: Id, anchor: HTMLElement, at?: { x: number; y: number }) {
    if (!model.boxes.has(id)) return;
    menuReturn = frameOf(id);
    menu = { id, anchor, at };
  }

  const menuEntries = $derived.by((): MenuEntry[] => {
    const id = menu?.id;
    if (!id) return [];
    return [
      { kind: 'item', label: 'Bring to front', icon: 'flip_to_front', onselect: () => model.restack(id, 'front') },
      { kind: 'item', label: 'Send to back', icon: 'flip_to_back', onselect: () => model.restack(id, 'back') },
      { kind: 'separator' },
      { kind: 'item', label: 'Delete box', icon: 'delete', danger: true, hint: 'Delete', onselect: () => deleteBoxes([id]) },
    ];
  });

  // ---- Keys ----

  const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

  function keydown(e: KeyboardEvent) {
    if (e.isComposing) return;
    const target = e.target as Element;
    const id = target.closest<HTMLElement>('.box')?.dataset.id ?? null;
    if (target.closest('.ProseMirror')) {
      // The editor marks Escape handled (it keeps it from the browser), but leaves it to the page
      if (e.key === 'Escape' && id && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) leave(id);
      return;
    }
    if (e.defaultPrevented || !target.closest('.canvas')) return;

    const mac = isMac();
    const command = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
    const key = e.key.toLowerCase();
    if (command && !e.altKey && key === 'z') {
      e.preventDefault();
      if (e.shiftKey) model.redo();
      else model.undo();
      void tick().then(keepFocus);
      return;
    }
    if (command && !e.altKey && !e.shiftKey && key === 'y' && !mac) {
      e.preventDefault();
      model.redo();
      void tick().then(keepFocus);
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    const selected = selection.list().filter((s) => model.boxes.has(s));
    const arrow = ARROWS[e.key];
    if (arrow && !e.shiftKey) {
      if (!selected.length) return;
      e.preventDefault();
      model.nudge(selected, (b) => nudged(b, arrow[0], arrow[1]));
      return;
    }
    switch (e.key) {
      case 'Delete':
      case 'Backspace':
        if (!selected.length) return;
        e.preventDefault();
        deleteBoxes(selected);
        return;
      case 'Escape':
        if (!selected.length) return;
        e.preventDefault();
        selection.clear();
        canvasEl?.focus({ preventScroll: true });
        return;
      case 'Enter':
        if (!id || !model.boxes.has(id)) return;
        e.preventDefault();
        editors.get(id)?.view.focus();
        return;
      case 'ContextMenu':
      case 'F10':
        if (!id || (e.key === 'F10' && !e.shiftKey)) return;
        e.preventDefault();
        {
          const button = frameOf(id)?.querySelector<HTMLElement>('.grip-menu');
          if (button) openMenu(id, button);
        }
        return;
    }
  }

  // ---- Inserting (the insert bar) ----

  /** Where an insert goes now: the box being typed in, or a new box in the middle of the view. */
  export function insertTarget(): InsertTarget {
    const editor = focusedId ? editors.get(focusedId) : undefined;
    if (focusedId && editor) return { kind: 'box', id: focusedId, editor };
    const at = centrePlacement(
      { left: scroller?.scrollLeft ?? 0, top: scroller?.scrollTop ?? 0 },
      { w: scroller?.clientWidth ?? 0, h: scroller?.clientHeight ?? 0 },
      canvasEl?.offsetTop ?? 0,
      snapOn
    );
    return {
      kind: 'new',
      at,
      create: (doc) => {
        const box = model.make(at, doc);
        caret = { id: box.id, x: -1, y: -1 };
        return box.id;
      },
    };
  }

  export function insert(kind: InsertKind) {
    INSERTERS[kind]?.(insertTarget());
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  bind:this={scroller}
  class="sheet-scroll"
  class:more-l={fade.left}
  class:more-r={fade.right}
  onscroll={scrolled}
  onkeydown={keydown}
>
  <div class="page">
    <PageHeader {page} spellcheck={app.settings.editor.spellcheck} />
    <Canvas
      bind:el={canvasEl}
      {model}
      {selection}
      settings={app.settings}
      {services}
      {scroller}
      {viewport}
      {focusedId}
      menuFor={menu?.id ?? null}
      oncreate={create}
      onready={ready}
      onchange={(id, doc, empty) => model.typed(id, doc, empty)}
      onfocus={focusChange}
      onmenu={openMenu}
      onframe={focusFrame}
    />
  </div>
</div>

{#if menu}
  <Menu
    anchor={menu?.at ? null : (menu?.anchor ?? null)}
    at={menu?.at ?? null}
    entries={menuEntries}
    label="Box options"
    reduced={motion.reduced}
    returnFocus={menuReturn}
    onclose={() => (menu = null)}
  />
{/if}

<style>
  .sheet-scroll {
    position: relative;
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    overscroll-behavior: contain;
  }

  /* The page goes on past the clipped edge: it fades rather than cutting a box off */
  .sheet-scroll.more-r {
    mask-image: linear-gradient(to right, #000 calc(100% - 72px), transparent calc(100% - 4px));
  }

  .sheet-scroll.more-l {
    mask-image: linear-gradient(to left, #000 calc(100% - 48px), transparent calc(100% - 4px));
  }

  .sheet-scroll.more-l.more-r {
    mask-image: linear-gradient(to right, transparent 4px, #000 48px, #000 calc(100% - 48px), transparent calc(100% - 4px));
  }

  .page {
    position: relative;
    display: flex;
    flex-direction: column;
    width: max-content;
    min-width: 100%;
    min-height: 100%;
  }
</style>
