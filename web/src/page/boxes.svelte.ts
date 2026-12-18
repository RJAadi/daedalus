/**
 * The open page's boxes: loaded from the server, kept current by its events,
 * changed here (typing, moving, sizing, stacking, deleting) and saved
 * straight to the API. Page operations go on an undo stack.
 *
 * - A box made by a press is a draft: it exists only here until something
 *   is typed in it, then it is created (`POST /api/boxes`, with the client's
 *   id) holding what was typed. An empty box is removed when it loses focus.
 * - Each box saves on its own, one write at a time, always the newest state:
 *   its document a short moment after typing stops (600 ms) and when it
 *   loses focus, its geometry when a move or resize is dropped. Geometry and
 *   document carry their own versions.
 * - A stale geometry write (409) takes the server's copy. The change made
 *   here is sent again on top of it only when the fields it changed are
 *   still as they were (someone else changed something else), and only once.
 *   A stale document write takes the server's copy too (conflict copies come
 *   with the saver).
 * - Coordinates and widths are whole pixels within the server's ranges
 *   (geometry.ts), so a free (Alt) move never answers 400.
 * - Undo re-applies an op's `before`: deleted boxes are made again with the
 *   same ids and what they held; moved, sized and restacked boxes go back.
 */

import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import { ulid } from 'ulid';
import type { Box, DocJSON, Geometry, Id, PageContent, ServerEvent } from '@daedalus/shared';
import { api, ApiError } from '../lib/api.ts';
import { app } from '../lib/state.svelte.ts';
import { snackbar } from '../ui/snackbar.svelte.ts';
import { EMPTY_DOC } from '../editor/createBoxEditor.ts';
import { fromGeometry, zToBack, zToFront } from './geometry.ts';
import { stepsFor, UndoStack, type PageOp } from './undo.ts';

/** How long after the last keystroke a box's document is saved. */
export const DOC_DEBOUNCE_MS = 600;
/** Arrow nudges this close together are one op to undo. */
const NUDGE_JOIN_MS = 1000;

export const SAVE_FAILED = 'Couldn’t save the box. Try again.';
export const TOO_LARGE = 'This box is too large to save (5 MB limit).';

const GEOMETRY_KEYS = ['x', 'y', 'width', 'z'] as const;

function geometryOf(b: Pick<Box, 'x' | 'y' | 'width' | 'z'>): Geometry {
  return { x: b.x, y: b.y, width: b.width, z: b.z };
}

const sameGeometry = (a: Geometry, b: Geometry) => GEOMETRY_KEYS.every((k) => a[k] === b[k]);

interface Dirty {
  doc?: boolean;
  geometry?: boolean;
  /** A geometry write already sent again after a 409: a second one takes the server's copy. */
  retried?: boolean;
}

export class PageBoxes {
  /** Every box on the page as shown here (local changes ahead of the server's). */
  readonly boxes = new SvelteMap<Id, Box>();
  /** Boxes not on the server (yet). */
  readonly unsaved = new SvelteSet<Id>();
  /** Drafts: made by a press, waiting for the first thing typed. */
  readonly drafts = new SvelteSet<Id>();
  /** The page's content has loaded; `failed` when it couldn't be. */
  loaded = $state(false);
  failed = $state(false);

  readonly undoStack = new UndoStack();

  /** What the server answered with last, per box (its versions, and its geometry). */
  private server = new Map<Id, Box>();
  private dirty = new Map<Id, Dirty>();
  private removing = new Set<Id>();
  private running = new Set<Id>();
  private docTimers = new Map<Id, ReturnType<typeof setTimeout>>();
  /** Boxes deleted from here: their delete event is ours (an undo may already have made them again). */
  private ownDeletes = new Map<Id, number>();
  /** Boxes under a drag: their geometry from events waits. */
  private held = new Set<Id>();
  /** Events heard while the content was loading, applied over it. */
  private heard: ServerEvent[] | null = null;
  private lastNudge: { op: PageOp; ids: string; at: number } | null = null;
  /** A failure was said; the next one while it is up isn't said again. */
  private told = false;

  /** Told when a box leaves (deleted here or elsewhere): selection, focus. */
  onGone: (id: Id) => void = () => {};

  constructor(readonly pageId: Id) {}

  // ---- Loading and events ----

  async load(): Promise<void> {
    const heard: ServerEvent[] = [];
    this.heard = heard;
    let content: PageContent;
    try {
      content = await api.pages.content(this.pageId);
    } catch (error) {
      this.heard = null;
      if (!this.loaded) this.failed = !(error instanceof ApiError && error.status === 401);
      return;
    }
    this.heard = null;
    const seen = new Set(content.boxes.map((b) => b.id));
    for (const box of content.boxes) this.take(box);
    // Gone while this page wasn't listening (a reconnect): unless it is still being saved from here
    for (const id of [...this.boxes.keys()]) {
      if (!seen.has(id) && !this.unsaved.has(id) && !this.busy(id)) this.forget(id);
    }
    for (const event of heard) this.apply(event);
    this.failed = false;
    this.loaded = true;
  }

  /** A server event: boxes of this page only. */
  apply(event: ServerEvent): void {
    this.heard?.push(event);
    if (event.type === 'upsert' && event.entity === 'box') {
      const box = event.data as Box;
      if (box.pageId === this.pageId) this.take(box);
    } else if (event.type === 'delete' && event.entity === 'box') {
      const mine = this.ownDeletes.get(event.id);
      if (mine) {
        if (mine > 1) this.ownDeletes.set(event.id, mine - 1);
        else this.ownDeletes.delete(event.id);
        return;
      }
      if (this.boxes.has(event.id) && !this.unsaved.has(event.id)) this.forget(event.id);
    }
  }

  /** A box as the server has it: new here, or newer parts of one known (geometry and document separately). */
  private take(box: Box): void {
    const known = this.boxes.get(box.id);
    // Deleted here, and that delete's own event hasn't come yet: an older event can't bring it back
    if (!known && (this.removing.has(box.id) || this.ownDeletes.has(box.id))) return;
    const seen = this.server.get(box.id);
    if (seen && seen.geomVersion >= box.geomVersion && seen.docVersion >= box.docVersion) return;
    this.server.set(box.id, box);
    if (!known) {
      this.boxes.set(box.id, box);
      return;
    }
    const dirty = this.dirty.get(box.id) ?? {};
    let next = { ...known, conflictOf: box.conflictOf, updatedAt: box.updatedAt };
    if (box.geomVersion > known.geomVersion) {
      // While it is dragged or a move of ours is on its way, ours goes ahead and the write settles it
      next = { ...next, geomVersion: box.geomVersion };
      if (!this.held.has(box.id) && !dirty.geometry && !this.running.has(box.id)) next = { ...next, ...geometryOf(box) };
    }
    if (box.docVersion > known.docVersion) {
      next = { ...next, docVersion: box.docVersion };
      if (!dirty.doc && !this.docTimers.has(box.id) && !this.running.has(box.id)) next = { ...next, doc: box.doc };
    }
    this.boxes.set(box.id, next);
  }

  /** A box gone from the server: gone here too. */
  private forget(id: Id): void {
    this.clearTimer(id);
    this.boxes.delete(id);
    this.server.delete(id);
    this.dirty.delete(id);
    this.unsaved.delete(id);
    this.drafts.delete(id);
    this.onGone(id);
  }

  private busy(id: Id): boolean {
    return this.running.has(id) || this.docTimers.has(id) || !!this.dirty.get(id)?.doc || !!this.dirty.get(id)?.geometry;
  }

  // ---- Making boxes ----

  /** The z above every box on the page. */
  topZ(): number {
    let top = -1;
    for (const b of this.boxes.values()) top = Math.max(top, b.z);
    return top + 1;
  }

  /** A draft at (x, y): shown and focused, made on the server once something is typed. */
  draft(at: { x: number; y: number }): Box {
    const now = new Date().toISOString();
    const g = fromGeometry({ x: at.x, y: at.y, width: null, z: this.topZ() });
    const box: Box = {
      id: ulid(),
      owner: '',
      createdAt: now,
      updatedAt: now,
      pageId: this.pageId,
      ...g,
      geomVersion: 0,
      doc: EMPTY_DOC,
      docVersion: 0,
      conflictOf: null,
    };
    this.boxes.set(box.id, box);
    this.unsaved.add(box.id);
    this.drafts.add(box.id);
    return box;
  }

  /** A box made with something in it already (an insert into a new box): created at once, one op. */
  make(at: { x: number; y: number }, doc: DocJSON): Box {
    const box = { ...this.draft(at), doc };
    this.boxes.set(box.id, box);
    this.drafts.delete(box.id);
    this.push({ kind: 'create', before: [], after: [box] });
    this.kick(box.id);
    return box;
  }

  /** The editor's document changed: a draft is made now, a box saves a moment after typing stops. */
  typed(id: Id, doc: DocJSON, empty: boolean): void {
    const box = this.boxes.get(id);
    if (!box) return;
    this.boxes.set(id, { ...box, doc });
    if (this.drafts.has(id)) {
      if (empty) return;
      this.drafts.delete(id);
      this.push({ kind: 'create', before: [], after: [{ ...box, doc }] });
      this.kick(id);
      return;
    }
    if (this.unsaved.has(id)) return; // on its way: the create sends the newest document
    this.clearTimer(id);
    this.docTimers.set(
      id,
      setTimeout(() => {
        this.docTimers.delete(id);
        this.mark(id, { doc: true });
      }, DOC_DEBOUNCE_MS)
    );
  }

  /** The box lost focus: its document saves now; an empty one is removed (it never was a page op). */
  left(id: Id, empty: boolean): void {
    if (!this.boxes.has(id)) return;
    if (empty) {
      this.discard(id);
      return;
    }
    if (this.docTimers.has(id)) {
      this.clearTimer(id);
      this.mark(id, { doc: true });
    }
  }

  /** Every waiting document save, now (the page is closing). */
  flush(): void {
    for (const id of [...this.docTimers.keys()]) {
      this.clearTimer(id);
      this.mark(id, { doc: true });
    }
  }

  /** An empty box goes: a draft just disappears; one made already is deleted, and leaves the undo history. */
  private discard(id: Id): void {
    const draft = this.drafts.has(id);
    this.removeLocal(id);
    if (!draft) this.forgetInHistory(id);
  }

  // ---- Geometry: drags, nudges, stacking ----

  /** A drag begins on these boxes: what they are now, for the op; events don't move them meanwhile. */
  hold(ids: Id[]): Box[] {
    for (const id of ids) this.held.add(id);
    return ids.map((id) => this.boxes.get(id)).filter((b): b is Box => !!b);
  }

  /** Show a box somewhere else while it is dragged (saved when dropped). */
  place(id: Id, at: { x: number; y: number }): void {
    const box = this.boxes.get(id);
    if (box && (box.x !== at.x || box.y !== at.y)) this.boxes.set(id, { ...box, ...at });
  }

  /** Show a box at a set width while its edge is dragged. */
  size(id: Id, width: number): void {
    const box = this.boxes.get(id);
    if (box && box.width !== width) this.boxes.set(id, { ...box, width });
  }

  /** A drag dropped: one op, and each box that changed saves its geometry. */
  drop(kind: 'move' | 'resize', before: Box[]): void {
    for (const b of before) this.held.delete(b.id);
    const changed = before.filter((b) => {
      const now = this.boxes.get(b.id);
      return now && !sameGeometry(geometryOf(b), geometryOf(now));
    });
    if (!changed.length) return;
    this.push({ kind, before: changed, after: changed.map((b) => this.boxes.get(b.id)!) });
    for (const b of changed) this.mark(b.id, { geometry: true });
  }

  /** A drag given up (Escape): back where it started. */
  cancel(before: Box[]): void {
    for (const b of before) {
      this.held.delete(b.id);
      const now = this.boxes.get(b.id);
      if (now) this.boxes.set(b.id, { ...now, ...geometryOf(b) });
    }
  }

  /** Move boxes one grid step; nudges in a row are one op to undo. */
  nudge(ids: Id[], step: (b: Box) => { x: number; y: number }): void {
    const live = ids.map((id) => this.boxes.get(id)).filter((b): b is Box => !!b);
    if (!live.length) return;
    const after = live.map((b) => ({ ...b, ...step(b) }));
    const key = [...ids].sort().join(' ');
    const now = Date.now();
    const last = this.lastNudge;
    for (const b of after) this.boxes.set(b.id, b);
    if (last && last.ids === key && last.op === this.undoStack.peek() && now - last.at < NUDGE_JOIN_MS) {
      last.op.after = after;
      last.at = now;
    } else {
      const op: PageOp = { kind: 'move', before: live, after };
      this.undoStack.push(op);
      this.lastNudge = { op, ids: key, at: now };
    }
    for (const b of after) this.mark(b.id, { geometry: true });
  }

  /** Bring to front / Send to back. */
  restack(id: Id, where: 'front' | 'back'): void {
    const box = this.boxes.get(id);
    if (!box) return;
    const all = [...this.boxes.values()];
    const z = where === 'front' ? zToFront(all, id) : zToBack(all, id);
    if (z === box.z) return;
    const after = { ...box, z };
    this.boxes.set(id, after);
    this.push({ kind: 'z', before: [box], after: [after] });
    this.mark(id, { geometry: true });
  }

  // ---- Deleting ----

  /** Delete boxes (one op); returns it, for the snackbar's Undo. Drafts just go. */
  remove(ids: Id[]): PageOp | null {
    const real = ids.map((id) => this.boxes.get(id)).filter((b): b is Box => !!b && !this.drafts.has(b.id));
    for (const id of ids) if (this.drafts.has(id)) this.removeLocal(id);
    if (!real.length) return null;
    const op: PageOp = { kind: 'delete', before: real, after: [] };
    for (const b of real) this.removeLocal(b.id);
    this.push(op);
    return op;
  }

  /** Gone from the page here, and from the server when it is there (or on its way). */
  private removeLocal(id: Id): void {
    const onServer = !this.unsaved.has(id) || this.running.has(id);
    this.clearTimer(id);
    this.boxes.delete(id);
    this.drafts.delete(id);
    this.unsaved.delete(id);
    this.dirty.delete(id);
    this.onGone(id);
    if (onServer) {
      this.removing.add(id);
      this.kick(id);
    }
  }

  // ---- Undo ----

  private push(op: PageOp): void {
    this.undoStack.push(op);
    this.lastNudge = null;
  }

  undo(): boolean {
    const op = this.undoStack.undo();
    if (op) this.run(op, 'undo');
    return !!op;
  }

  redo(): boolean {
    const op = this.undoStack.redo();
    if (op) this.run(op, 'redo');
    return !!op;
  }

  /** Undo this op whether or not it is the last one (a snackbar's Undo). */
  undoOp(op: PageOp): void {
    if (this.undoStack.peek() === op) {
      this.undo();
      return;
    }
    this.undoStack.drop(op);
    this.run(op, 'undo');
  }

  /** Make the page match one side of an op. Boxes about to go are kept as they are now, so a redo brings back their latest text. */
  private run(op: PageOp, direction: 'undo' | 'redo'): void {
    this.lastNudge = null;
    const steps = stepsFor(op, direction);
    const leaving = new Set(steps.remove);
    const side = direction === 'undo' ? 'after' : 'before';
    op[side] = op[side].map((b) => (leaving.has(b.id) ? (this.boxes.get(b.id) ?? b) : b));
    for (const id of steps.remove) if (this.boxes.has(id)) this.removeLocal(id);
    for (const b of steps.create) this.restore(b);
    for (const target of steps.geometry) {
      const now = this.boxes.get(target.id);
      if (!now || sameGeometry(geometryOf(now), geometryOf(target))) continue;
      this.boxes.set(target.id, { ...now, ...geometryOf(target) });
      this.mark(target.id, { geometry: true });
    }
  }

  /** A box made again as it was, same id. */
  private restore(box: Box): void {
    if (this.boxes.has(box.id)) return;
    this.removing.delete(box.id);
    this.boxes.set(box.id, { ...box });
    this.unsaved.add(box.id);
    this.kick(box.id);
  }

  /** Take an emptied box out of every op: undoing past it should not bring back an empty box. */
  private forgetInHistory(id: Id): void {
    for (const op of [...this.undoStack.ops()]) {
      op.before = op.before.filter((b) => b.id !== id);
      op.after = op.after.filter((b) => b.id !== id);
      if (!op.before.length && !op.after.length) this.undoStack.drop(op);
    }
  }

  // ---- Saving ----

  private mark(id: Id, what: Dirty): void {
    this.dirty.set(id, { ...this.dirty.get(id), ...what });
    this.kick(id);
  }

  private clearTimer(id: Id): void {
    const timer = this.docTimers.get(id);
    if (timer) clearTimeout(timer);
    this.docTimers.delete(id);
  }

  /** Start the box's writer unless it is already running: it sends what is due, one write at a time. */
  private kick(id: Id): void {
    if (this.running.has(id)) return;
    this.running.add(id);
    void this.write(id).finally(() => this.running.delete(id));
  }

  private async write(id: Id): Promise<void> {
    for (;;) {
      if (this.removing.has(id)) {
        if (!(await this.sendDelete(id))) return;
        continue;
      }
      const box = this.boxes.get(id);
      if (!box || this.drafts.has(id)) return;
      if (this.unsaved.has(id)) {
        if (!(await this.sendCreate(box))) return;
        continue;
      }
      const dirty = this.dirty.get(id);
      // Cleared before the write, so a change made while it is out sets it again; set again if it fails
      if (dirty?.doc) {
        dirty.doc = false;
        if (!(await this.sendDoc(box))) return void (dirty.doc = true);
        continue;
      }
      if (dirty?.geometry) {
        dirty.geometry = false;
        if (!(await this.sendGeometry(box))) return void (dirty.geometry = true);
        continue;
      }
      this.dirty.delete(id);
      return;
    }
  }

  private async sendCreate(box: Box): Promise<boolean> {
    const g = fromGeometry(geometryOf(box));
    try {
      const made = await app.track(api.boxes.create({ id: box.id, pageId: box.pageId, ...g, doc: box.doc, conflictOf: box.conflictOf }));
      this.unsaved.delete(box.id);
      this.server.set(made.id, made);
      const now = this.boxes.get(box.id);
      if (now) {
        this.boxes.set(box.id, { ...now, geomVersion: made.geomVersion, docVersion: made.docVersion, createdAt: made.createdAt, updatedAt: made.updatedAt, owner: made.owner });
        // Typed or moved while the create was out (or the server already had this box, as it was): those go next
        const dirty = { ...this.dirty.get(box.id) };
        if (now.doc !== made.doc && JSON.stringify(now.doc) !== JSON.stringify(made.doc)) dirty.doc = true;
        if (!sameGeometry(fromGeometry(geometryOf(now)), geometryOf(made))) dirty.geometry = true;
        this.dirty.set(box.id, dirty);
      }
      return true;
    } catch (error) {
      if (error instanceof ApiError && error.code === 'id_in_use') return this.rekey(box);
      this.refused(error);
      return false;
    }
  }

  /** The id is some other page's box (it can only be a clash): the box takes a new one and is made again. */
  private rekey(box: Box): boolean {
    const fresh = { ...box, id: ulid() };
    this.boxes.delete(box.id);
    this.unsaved.delete(box.id);
    this.onGone(box.id);
    this.boxes.set(fresh.id, fresh);
    this.unsaved.add(fresh.id);
    for (const op of this.undoStack.ops()) {
      op.before = op.before.map((b) => (b.id === box.id ? { ...b, id: fresh.id } : b));
      op.after = op.after.map((b) => (b.id === box.id ? { ...b, id: fresh.id } : b));
    }
    this.kick(fresh.id);
    return false;
  }

  private async sendDoc(box: Box): Promise<boolean> {
    const sent = box.doc;
    try {
      const saved = await app.track(api.boxes.doc(box.id, { doc: sent, docVersion: this.server.get(box.id)?.docVersion ?? box.docVersion }));
      this.server.set(saved.id, saved);
      const now = this.boxes.get(box.id);
      if (now) this.boxes.set(box.id, { ...now, docVersion: saved.docVersion, updatedAt: saved.updatedAt });
      return true;
    } catch (error) {
      if (error instanceof ApiError && error.code === 'stale' && error.body.current) {
        // The server's copy wins for now (the saver keeps a conflict copy)
        const current = error.body.current as Box;
        this.server.set(current.id, current);
        const now = this.boxes.get(box.id);
        if (now) this.boxes.set(box.id, { ...now, doc: current.doc, docVersion: current.docVersion });
        return true;
      }
      if (error instanceof ApiError && error.code === 'not_found') return this.goneOnServer(box.id);
      this.refused(error);
      return false;
    }
  }

  private async sendGeometry(box: Box): Promise<boolean> {
    const want = fromGeometry(geometryOf(box));
    const known = this.server.get(box.id);
    if (known && sameGeometry(geometryOf(known), want)) return true;
    try {
      const saved = await app.track(api.boxes.geometry(box.id, { ...want, geomVersion: known?.geomVersion ?? box.geomVersion }));
      this.server.set(saved.id, saved);
      const now = this.boxes.get(box.id);
      if (now) this.boxes.set(box.id, { ...now, geomVersion: saved.geomVersion, updatedAt: saved.updatedAt });
      const dirty = this.dirty.get(box.id);
      if (dirty) dirty.retried = false;
      return true;
    } catch (error) {
      if (error instanceof ApiError && error.code === 'stale' && error.body.current) {
        this.staleGeometry(box.id, want, known, error.body.current as Box);
        return true;
      }
      if (error instanceof ApiError && error.code === 'not_found') return this.goneOnServer(box.id);
      this.refused(error);
      return false;
    }
  }

  /**
   * A move or resize answered stale: the server's copy wins. What was changed
   * here goes again on top of it only when those fields are still as this
   * page last knew them (another tab changed something else), and once only.
   */
  private staleGeometry(id: Id, want: Geometry, known: Box | undefined, current: Box): void {
    this.server.set(id, current);
    const now = this.boxes.get(id);
    if (!now) return;
    const dirty = this.dirty.get(id) ?? {};
    const mine = GEOMETRY_KEYS.filter((k) => !known || known[k] !== want[k]);
    const untouched = !!known && mine.every((k) => current[k] === known[k]);
    if (untouched && !dirty.retried && mine.length) {
      const merged = { ...geometryOf(current) } as Geometry;
      for (const k of mine) (merged as Record<string, unknown>)[k] = want[k];
      this.boxes.set(id, { ...now, ...merged, geomVersion: current.geomVersion });
      this.dirty.set(id, { ...dirty, geometry: true, retried: true });
      return;
    }
    this.boxes.set(id, { ...now, ...geometryOf(current), geomVersion: current.geomVersion });
    this.dirty.set(id, { ...dirty, geometry: false, retried: false });
  }

  private async sendDelete(id: Id): Promise<boolean> {
    this.ownDeletes.set(id, (this.ownDeletes.get(id) ?? 0) + 1);
    try {
      await app.track(api.boxes.remove(id));
    } catch (error) {
      this.ownDeletes.set(id, (this.ownDeletes.get(id) ?? 1) - 1);
      if (!this.ownDeletes.get(id)) this.ownDeletes.delete(id);
      if (!(error instanceof ApiError && error.code === 'not_found')) {
        this.refused(error);
        return false;
      }
    }
    this.removing.delete(id);
    this.server.delete(id);
    return true;
  }

  /** The server no longer has it (deleted elsewhere): gone here too. */
  private goneOnServer(id: Id): boolean {
    this.forget(id);
    return false;
  }

  /** A write that failed: kept here and sent again with the next change; said once (a 401 has put up Login). */
  private refused(error: unknown): void {
    if (error instanceof ApiError && error.status === 401) return;
    if (this.told && snackbar.current) return;
    this.told = true;
    snackbar.show({ text: error instanceof ApiError && error.code === 'too_large' ? TOO_LARGE : SAVE_FAILED });
  }

  /** Send what failed before (the server is back). */
  retry(): void {
    this.told = false;
    for (const id of this.boxes.keys()) if (this.unsaved.has(id) || this.dirty.get(id)?.doc || this.dirty.get(id)?.geometry) this.kick(id);
    for (const id of this.removing) this.kick(id);
  }
}
