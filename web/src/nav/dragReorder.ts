/**
 * Pointer drag for a list of rows: reorder, and (the pages list) a step
 * sideways to nest or un-nest. A Svelte action: `use:dragReorder={opts}`.
 *
 * - **Rows:** the list's children that carry a `data-id`, or hold the element
 *   that does (a notebook's row holds its button).
 * - **Start:** a press on a row (not on what `ignore` matches: by default
 *   a button, a field or `[data-no-drag]`) drags once the pointer has moved
 *   6 px with the primary button down.
 * - **While dragging:** a copy of the row (the ghost) rides just below and
 *   right of the pointer at level 4, clear of the line; the row, and the rows
 *   that travel with it (its subpages), stay in place dimmed. A line shows the
 *   gap the row would drop into, indented to the depth it would land at: from
 *   where the drag started, 24 px right is a step in (nest), 24 px left a step
 *   out. A drop that `project` refuses (too deep) shows the line in the error
 *   colour. The list scrolls near its top and bottom edges. Over a drop target
 *   outside the list (a section) the line goes and the target lights up;
 *   resting on a spring target (a notebook) opens it. Escape cancels.
 * - **Drop:** `onDrop(id, after, depthDelta)`, `after` being the row just
 *   above the gap (null: the top), or `onDropOn(id, target)`. A list without
 *   levels ignores `depthDelta`. The click that ends a drag opens nothing.
 */

import type { Id } from '@daedalus/shared';

/** How far a pressed pointer moves before it drags. */
export const DRAG_START_PX = 6;
/** The sideways offset that is one step in or out. */
export const STEP_PX = 24;
/** One level of indent in the list. */
export const INDENT_PX = 16;
/** How long the pointer rests on a spring target before it opens. */
export const SPRING_MS = 600;

const EDGE_PX = 32;
const SWALLOW_MS = 150;
/**
 * Where the ghost rides from the pointer. The line is never more than half a
 * row (20 px) from the pointer, so a ghost starting 22 px below it never
 * covers the line.
 */
const GHOST_DX = 12;
const GHOST_DY = 22;

export interface Projection {
  depth: number;
  ok: boolean;
}

export interface DragReorderOptions {
  onDrop(id: Id, after: Id | null, depthDelta: -1 | 0 | 1): void;
  /** The rows that travel with a dragged row (its subpages): dimmed with it, and no gap among them. */
  carried?: (id: Id) => Id[];
  /** Where a drop into this gap would land, for the line: its depth, and whether it is allowed. */
  project?: (id: Id, after: Id | null, depthDelta: -1 | 0 | 1) => Projection | null;
  /** Elements outside the list a row can be dropped on, by selector (each with `data-id`). */
  dropTargets?: string;
  onDropOn?: (id: Id, target: HTMLElement) => void;
  /** Elements that open when the pointer rests on them while dragging (a notebook). */
  springTargets?: string;
  onSpring?: (target: HTMLElement) => void;
  onStart?: (id: Id) => void;
  onEnd?: () => void;
  /** No movement but the pointer's: the ghost and line jump rather than glide. */
  reduced?: () => boolean;
  /** Presses that don't start a drag (default: buttons, fields and `[data-no-drag]`). */
  ignore?: string;
  /** Where the line starts at depth 0, from the list's left edge (default 32 px: the pages' text column). */
  lineStart?: number;
}

interface Press {
  pointerId: number;
  id: Id;
  row: HTMLElement;
  x0: number;
  y0: number;
}

interface Live extends Press {
  ghost: HTMLElement;
  line: HTMLElement;
  layer: HTMLElement;
  src: HTMLElement[];
  carried: Set<Id>;
  x: number;
  y: number;
  drop: { kind: 'gap'; after: Id | null; delta: -1 | 0 | 1 } | { kind: 'target'; el: HTMLElement } | null;
  over: HTMLElement | null;
  spring: { el: HTMLElement; timer: ReturnType<typeof setTimeout> } | null;
  raf: number;
}

const IGNORE = 'input, textarea, button, [data-no-drag]';

/** A row's id: its own `data-id`, or that of the element in it that carries one. */
function idOf(row: HTMLElement): Id | undefined {
  return row.dataset.id ?? row.querySelector<HTMLElement>('[data-id]')?.dataset.id;
}

export function dragReorder(listEl: HTMLElement, initial: DragReorderOptions) {
  let opts = initial;
  const doc = listEl.ownerDocument;
  const win = doc.defaultView ?? window;
  let press: Press | null = null;
  let live: Live | null = null;
  /** The click a drag's last pointerup makes is swallowed, once, if it comes at once. */
  let swallowUntil = 0;
  let swallowOnce = false;
  let awaitUp: ((e: PointerEvent) => void) | null = null;

  function swallowNextClick() {
    swallowUntil = performance.now() + SWALLOW_MS;
    swallowOnce = true;
  }

  const rows = () => Array.from(listEl.children).filter((el): el is HTMLElement => el instanceof HTMLElement && !!idOf(el));

  /** The list's child a press landed in. */
  function rowAt(target: Element): HTMLElement | null {
    let el: Element | null = target;
    while (el && el.parentElement !== listEl) el = el.parentElement;
    return el instanceof HTMLElement ? el : null;
  }

  // ---- Press ----

  function onPointerDown(e: PointerEvent) {
    if (live || !e.isPrimary || e.button !== 0) return;
    const target = e.target instanceof Element ? e.target : null;
    if (!target || target.closest(opts.ignore ?? IGNORE)) return;
    const row = rowAt(target);
    const id = row && idOf(row);
    if (!row || !id) return;
    press = { pointerId: e.pointerId, id, row, x0: e.clientX, y0: e.clientY };
    doc.addEventListener('pointermove', onPointerMove);
    doc.addEventListener('pointerup', onPointerUp);
    doc.addEventListener('pointercancel', onPointerUp);
  }

  function onPointerMove(e: PointerEvent) {
    if (live) {
      if (e.pointerId === live.pointerId) track(e.clientX, e.clientY);
      return;
    }
    const p = press;
    if (!p || e.pointerId !== p.pointerId) return;
    if (!(e.buttons & 1)) return release();
    if (Math.hypot(e.clientX - p.x0, e.clientY - p.y0) >= DRAG_START_PX) start(p, e.clientX, e.clientY);
  }

  function onPointerUp(e: PointerEvent) {
    if (live && e.pointerId === live.pointerId) end(e.type === 'pointercancel' ? 'lost' : 'drop');
    else if (press && e.pointerId === press.pointerId) release();
  }

  function release() {
    press = null;
    if (live) return;
    doc.removeEventListener('pointermove', onPointerMove);
    doc.removeEventListener('pointerup', onPointerUp);
    doc.removeEventListener('pointercancel', onPointerUp);
  }

  // ---- Lift ----

  function start(p: Press, x: number, y: number) {
    if (!p.row.isConnected) return release();
    const carried = new Set([p.id, ...(opts.carried?.(p.id) ?? [])]);
    const r = p.row.getBoundingClientRect();

    const layer = doc.createElement('div');
    layer.className = 'drag-layer';
    layer.setAttribute('aria-hidden', 'true');
    const ghost = p.row.cloneNode(true) as HTMLElement;
    for (const el of [ghost, ...Array.from(ghost.querySelectorAll('[id], [data-id]'))]) {
      el.removeAttribute('id');
      el.removeAttribute('data-id');
    }
    ghost.removeAttribute('role');
    ghost.removeAttribute('tabindex');
    ghost.className = `${p.row.className} drag-ghost`;
    ghost.inert = true;
    // Placed here; how it looks (fill, shadow, shape) is the stylesheet's `.drag-ghost`
    Object.assign(ghost.style, {
      position: 'fixed',
      left: '0px',
      top: '0px',
      width: 'max-content',
      maxWidth: `${r.width}px`,
      height: `${r.height}px`,
      margin: '0',
      pointerEvents: 'none',
    });
    const line = doc.createElement('div');
    line.className = 'drop-line';
    line.hidden = true;
    layer.append(line, ghost);
    doc.body.appendChild(layer);

    const src = rows().filter((row) => carried.has(idOf(row)!));
    for (const row of src) row.dataset.dragSrc = '';
    listEl.dataset.dragging = '';
    doc.documentElement.classList.add('is-dragging');
    doc.getSelection()?.removeAllRanges();

    live = { ...p, ghost, line, layer, src, carried, x, y, drop: null, over: null, spring: null, raf: 0 };
    press = null;
    win.addEventListener('keydown', onKeyDown, true);
    win.addEventListener('blur', onBlur);
    opts.onStart?.(p.id);
    requestAnimationFrame(() => ghost.classList.add('is-up'));
    live.raf = win.requestAnimationFrame(scrollLoop);
    track(x, y);
  }

  // ---- Move ----

  function track(x: number, y: number) {
    const d = live;
    if (!d) return;
    d.x = x;
    d.y = y;
    d.ghost.style.transform = `translate(${x + GHOST_DX}px, ${y + GHOST_DY}px)`;

    const hit = doc.elementFromPoint(x, y);
    const target = opts.dropTargets ? hit?.closest<HTMLElement>(opts.dropTargets) : null;
    setOver(target ?? null);
    spring(opts.springTargets ? (hit?.closest<HTMLElement>(opts.springTargets) ?? null) : null);
    if (target) {
      d.drop = { kind: 'target', el: target };
      d.line.hidden = true;
      return;
    }

    const box = listEl.getBoundingClientRect();
    if (x < box.left || x > box.right || y < box.top - EDGE_PX || y > box.bottom + EDGE_PX) {
      d.drop = null;
      d.line.hidden = true;
      return;
    }
    const others = rows().filter((row) => !d.carried.has(idOf(row)!));
    let index = others.findIndex((row) => {
      const r = row.getBoundingClientRect();
      return y < r.top + r.height / 2;
    });
    if (index < 0) index = others.length;
    const after = index > 0 ? idOf(others[index - 1])! : null;
    const dx = x - d.x0;
    const delta: -1 | 0 | 1 = dx >= STEP_PX ? 1 : dx <= -STEP_PX ? -1 : 0;
    d.drop = { kind: 'gap', after, delta };

    const proj = opts.project?.(d.id, after, delta) ?? { depth: Number(d.row.dataset.depth ?? 0), ok: true };
    const edge = others[index]?.getBoundingClientRect().top ?? (others.at(-1)?.getBoundingClientRect().bottom ?? box.top);
    const top = Math.max(box.top, Math.min(box.bottom, index < others.length ? edge - 1 : edge + 1));
    // From the text column at that depth: 16 px a level
    const left = box.left + (opts.lineStart ?? 32) + proj.depth * INDENT_PX;
    Object.assign(d.line.style, { left: `${left}px`, top: `${top}px`, width: `${Math.max(24, box.right - 8 - left)}px` });
    d.line.classList.toggle('is-refused', !proj.ok);
    d.line.hidden = false;
  }

  function setOver(el: HTMLElement | null) {
    const d = live!;
    if (d.over === el) return;
    if (d.over) delete d.over.dataset.dropOver;
    d.over = el;
    if (el) el.dataset.dropOver = '';
  }

  function spring(el: HTMLElement | null) {
    const d = live!;
    if (d.spring?.el === el) return;
    if (d.spring) clearTimeout(d.spring.timer);
    d.spring = el
      ? {
          el,
          timer: setTimeout(() => {
            if (live === d && d.spring?.el === el) opts.onSpring?.(el);
          }, SPRING_MS),
        }
      : null;
  }

  function scrollLoop() {
    const d = live;
    if (!d) return;
    const r = listEl.getBoundingClientRect();
    if (d.x >= r.left && d.x <= r.right) {
      const v = d.y < r.top + EDGE_PX ? -Math.ceil((r.top + EDGE_PX - d.y) / 4) : d.y > r.bottom - EDGE_PX ? Math.ceil((d.y - r.bottom + EDGE_PX) / 4) : 0;
      const was = listEl.scrollTop;
      if (v) listEl.scrollTop += v;
      if (listEl.scrollTop !== was) track(d.x, d.y);
    }
    d.raf = win.requestAnimationFrame(scrollLoop);
  }

  // ---- Drop ----

  function onKeyDown(e: KeyboardEvent) {
    if (!live || e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    end('escape');
  }

  function onBlur() {
    if (live) end('lost');
  }

  function onClick(e: MouseEvent) {
    if (!swallowOnce) return;
    swallowOnce = false;
    if (performance.now() > swallowUntil) return;
    e.preventDefault();
    e.stopPropagation();
  }

  /** Stop waiting for the pointerup of a drag cancelled with Escape. */
  function stopAwaitingUp() {
    if (!awaitUp) return;
    doc.removeEventListener('pointerup', awaitUp, true);
    doc.removeEventListener('pointerdown', stopAwaitingUp, true);
    awaitUp = null;
  }

  /** A drop (pointerup), Escape (the button is still down), or the pointer lost (pointercancel, the window's blur). */
  function end(how: 'drop' | 'escape' | 'lost') {
    const d = live;
    if (!d) return;
    live = null;
    release();
    win.removeEventListener('keydown', onKeyDown, true);
    win.removeEventListener('blur', onBlur);
    win.cancelAnimationFrame(d.raf);
    if (d.spring) clearTimeout(d.spring.timer);
    if (d.over) delete d.over.dataset.dropOver;
    stopAwaitingUp();
    if (how === 'drop') swallowNextClick();
    else if (how === 'escape') {
      // The click the held button makes when it lets go belongs to the drag too
      awaitUp = (e: PointerEvent) => {
        if (e.pointerId !== d.pointerId) return;
        stopAwaitingUp();
        swallowNextClick();
      };
      doc.addEventListener('pointerup', awaitUp, true);
      doc.addEventListener('pointerdown', stopAwaitingUp, true);
    }
    for (const row of d.src) delete row.dataset.dragSrc;
    delete listEl.dataset.dragging;
    doc.documentElement.classList.remove('is-dragging');

    const drop = how === 'drop' ? d.drop : null;
    if (drop?.kind === 'gap') opts.onDrop(d.id, drop.after, drop.delta);
    else if (drop?.kind === 'target') opts.onDropOn?.(d.id, drop.el);
    opts.onEnd?.();

    d.line.remove();
    if (opts.reduced?.()) {
      d.layer.remove();
      return;
    }
    // The copy fades where it was let go; the row itself is already in its new place
    const fade = d.ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 120, easing: 'linear', fill: 'forwards' });
    const gone = () => d.layer.remove();
    fade.finished.then(gone, gone);
  }

  function onDragStart(e: DragEvent) {
    if (press || live) e.preventDefault();
  }

  listEl.addEventListener('pointerdown', onPointerDown);
  listEl.addEventListener('dragstart', onDragStart);
  doc.addEventListener('click', onClick, true);

  return {
    update(next: DragReorderOptions) {
      opts = next;
    },
    destroy() {
      if (live) {
        const d = live;
        live = null;
        win.cancelAnimationFrame(d.raf);
        if (d.spring) clearTimeout(d.spring.timer);
        d.layer.remove();
        for (const row of d.src) delete row.dataset.dragSrc;
        doc.documentElement.classList.remove('is-dragging');
        win.removeEventListener('keydown', onKeyDown, true);
        win.removeEventListener('blur', onBlur);
      }
      release();
      stopAwaitingUp();
      listEl.removeEventListener('pointerdown', onPointerDown);
      listEl.removeEventListener('dragstart', onDragStart);
      doc.removeEventListener('click', onClick, true);
    },
  };
}
