/**
 * The open page's boxes as shown here: loaded from the server, kept current
 * by its events, changed here (typing, moving, sizing, stacking, deleting),
 * with the page operations on an undo stack. Saving is the saver's
 * (sync/saver.svelte.ts): every change goes there, and this model hears back
 * what the server has and what its changes are built on.
 *
 * - A box made by a press is a draft: it exists only here until something is
 *   typed in it, then it is created holding what was typed. An empty box is
 *   removed when it loses focus, and when the page closes.
 * - A box's versions here are those its parts are built on (the saver sends
 *   a change with them, so a change saved elsewhere meanwhile answers stale).
 *   A newer part from the server shows at once unless a change of that part
 *   is waiting, on its way, or under a drag; then it shows once that settles
 *   (or the drag ends without a change). So a document from elsewhere never
 *   replaces text typed here and not saved yet.
 * - What the saver still holds for the page (left by a reload, too) shows
 *   over the server's copy when the page loads.
 * - Conflict copies the saver makes appear here at once; Keep clears the mark.
 * - Coordinates and widths are whole pixels within the server's ranges
 *   (geometry.ts), so a free (Alt) move never answers 400.
 * - Undo re-applies an op's `before`: deleted boxes are made again with the
 *   same ids and what they held; moved, sized and restacked boxes go back.
 */

import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import { ulid } from 'ulid';
import { MIN_WIDTH, type Box, type DiagramMeta, type DocJSON, type Geometry, type Id, type PageContent } from '@daedalus/shared';
import { api, ApiError, type BoxCreate } from '../lib/api.ts';
import { docIsEmpty, EMPTY_DOC } from '../editor/createBoxEditor.ts';
import { saver as appSaver, type BoxSink, type Saver } from '../sync/saver.svelte.ts';
import { autoMaxWidth, fromGeometry, zToBack, zToFront } from './geometry.ts';
import { conflictPlacement } from './placement.ts';
import { stepsFor, UndoStack, type PageOp } from './undo.ts';

/** Arrow nudges this close together are one op to undo. */
const NUDGE_JOIN_MS = 1000;

const GEOMETRY_KEYS = ['x', 'y', 'width', 'z'] as const;

function geometryOf(b: Geometry): Geometry {
  return { x: b.x, y: b.y, width: b.width, z: b.z };
}

const sameGeometry = (a: Geometry, b: Geometry) => GEOMETRY_KEYS.every((k) => a[k] === b[k]);

/** What the server is asked to make for a box (the same id, what it holds now). */
function createOf(box: Box): BoxCreate {
  return { id: box.id, pageId: box.pageId, ...geometryOf(box), doc: box.doc, conflictOf: box.conflictOf };
}

export class PageBoxes {
  /** Every box on the page as shown here (local changes ahead of the server's). */
  readonly boxes = new SvelteMap<Id, Box>();
  /** Drafts: made by a press, waiting for the first thing typed. */
  readonly drafts = new SvelteSet<Id>();
  /** The page's content has loaded; `failed` when it couldn't be. */
  loaded = $state(false);
  failed = $state(false);

  readonly undoStack = new UndoStack();

  /** The newest of each part the server has told of, per box (answers and events, in whatever order they came). */
  private server = new Map<Id, Box>();
  /** Boxes under a drag: their geometry from the server waits. */
  private held = new Set<Id>();
  /** What was heard while the content was loading, applied over it. */
  private heard: Array<() => void> | null = null;
  /** A backup was restored and its content hasn't loaded yet. */
  private restoring = false;
  private lastNudge: { op: PageOp; ids: string; at: number } | null = null;
  private readonly stop: () => void;

  /** Told when a box leaves (deleted here or elsewhere): selection, focus. */
  onGone: (id: Id) => void = () => {};
  /** Told just before a box deleted elsewhere gives way to its copy (text typed here, not saved): focus can follow it. */
  onReplaced: (from: Id, to: Id) => void = () => {};
  /** A box's width on screen, so its conflict copy goes just right of it. */
  measure: (id: Id) => number | null = () => null;
  /** The diagrams the page's boxes show, as its content came (before its boxes show). */
  onDiagrams: (diagrams: DiagramMeta[]) => void = () => {};

  /** What the saver tells this page about its boxes. */
  private readonly sink: BoxSink = {
    server: (box) => this.whenLoaded(() => this.take(box)),
    built: (id, answer, versions, shown) => this.whenLoaded(() => this.built(id, answer, versions, shown)),
    adopt: (box, parts) => this.whenLoaded(() => this.adopt(box, parts)),
    added: (box) => this.whenLoaded(() => {
      if (!this.boxes.has(box.id)) this.boxes.set(box.id, box);
    }),
    deleted: (id) => this.whenLoaded(() => {
      if (this.boxes.has(id)) this.forget(id);
    }),
    rekeyed: (from, to) => this.rekeyed(from, to),
    replaced: (from, copy) => this.whenLoaded(() => this.replaced(from, copy)),
    placeCopy: (original) => this.placeCopy(original),
    keepRefused: (id) => this.whenLoaded(() => this.keepRefused(id)),
  };

  constructor(
    readonly pageId: Id,
    readonly saver: Saver = appSaver
  ) {
    this.stop = saver.watch(pageId, this.sink);
  }

  // ---- Loading and the server's copies ----

  /**
   * The page's boxes from the server. After a backup is restored
   * (`restored`, on its `reset`) the server's copies are the page as it now
   * is, older versions too: nothing seen before counts, the undo history
   * (about the data before) goes, and so does the work that waited here at
   * the reset (the saver dropped it; drafts go too). What is made after the
   * reset stays. A restored load that fails is restored again next time.
   */
  async load(opts: { restored?: boolean } = {}): Promise<void> {
    const restored = !!opts.restored || this.restoring;
    // Taken at the reset itself: what is drafted from here on is the restored page's
    const before = restored ? new Set(this.drafts) : null;
    if (restored) {
      this.restoring = true;
      this.undoStack.clear();
    }
    const heard: Array<() => void> = [];
    this.heard = heard;
    let content: PageContent;
    try {
      content = await api.pages.content(this.pageId);
    } catch (error) {
      this.heard = null;
      for (const apply of heard) apply();
      if (!this.loaded) this.failed = !(error instanceof ApiError && error.status === 401);
      return;
    }
    this.heard = null;
    if (restored) {
      this.restoring = false;
      this.server.clear();
      for (const id of before!) if (this.drafts.has(id)) this.forget(id);
    }
    this.onDiagrams(content.diagrams);
    const seen = new Set(content.boxes.map((b) => b.id));
    for (const box of content.boxes) {
      if (restored) this.replace(box);
      else this.take(box);
    }
    // Gone while this page wasn't listening (a reconnect, a restore): unless it is still being saved from here
    for (const id of [...this.boxes.keys()]) {
      if (!seen.has(id) && !this.drafts.has(id) && !this.saver.hasPending(id)) this.forget(id);
    }
    this.overlay();
    for (const apply of heard) apply();
    this.failed = false;
    this.loaded = true;
  }

  private whenLoaded(apply: () => void): void {
    if (this.heard) this.heard.push(apply);
    else apply();
  }

  /** What the saver holds for this page and the server hasn't confirmed: shown over the server's copy. */
  private overlay(): void {
    for (const p of this.saver.pendingOf(this.pageId)) {
      const shown = this.boxes.get(p.id);
      if (p.remove) {
        if (shown) this.forget(p.id);
        continue;
      }
      let next = shown;
      if (p.create) {
        const made = new Date(p.editedAt).toISOString();
        next = {
          ...(shown ?? { id: p.id, owner: '', createdAt: made, updatedAt: made, pageId: this.pageId, geomVersion: 0, docVersion: 0 }),
          ...geometryOf(p.create),
          doc: p.create.doc,
          conflictOf: p.create.conflictOf ?? null,
        };
      }
      if (!next) continue;
      if (p.doc) next = { ...next, doc: p.doc, ...(p.create ? {} : { docVersion: p.docBase }) };
      if (p.geometry) next = { ...next, ...p.geometry, ...(p.create ? {} : { geomVersion: p.geomBase }) };
      if (next !== shown) this.boxes.set(p.id, next);
    }
  }

  /** A box as the server has it: new here, or newer parts of one known (geometry and document separately). */
  private take(box: Box): void {
    if (box.pageId !== this.pageId) return;
    if (!this.boxes.has(box.id)) {
      // Deleted here, and that delete's own event hasn't come yet: an older copy can't bring it back
      if (this.saver.removing(box.id)) return;
      this.server.set(box.id, box);
      this.boxes.set(box.id, box);
      return;
    }
    if (this.hear(box)) this.catchUp(box.id);
  }

  /** A restored copy: shown as it is (a change made here since the reset goes over it, `overlay`). */
  private replace(box: Box): void {
    if (box.pageId !== this.pageId) return;
    this.server.set(box.id, box);
    this.boxes.set(box.id, box);
  }

  /**
   * Keep the newest of each part the server has told of; true when something
   * was newer. A box made again (an undo of a delete) is a new copy: what was
   * heard of the one before is past, and an older answer can't replace a
   * newer copy of the same one.
   */
  private hear(box: Box): boolean {
    const seen = this.server.get(box.id);
    if (!seen || box.createdAt > seen.createdAt) {
      this.server.set(box.id, box);
      return true;
    }
    if (box.createdAt < seen.createdAt) return false;
    const geometry = box.geomVersion > seen.geomVersion;
    const doc = box.docVersion > seen.docVersion;
    // Kept (Keep this copy): the mark only ever goes
    const kept = seen.conflictOf !== null && box.conflictOf === null;
    if (!geometry && !doc && !kept) return false;
    this.server.set(box.id, {
      ...seen,
      ...(geometry ? { ...geometryOf(box), geomVersion: box.geomVersion } : {}),
      ...(doc ? { doc: box.doc, docVersion: box.docVersion } : {}),
      ...(kept ? { conflictOf: null } : {}),
      updatedAt: box.updatedAt > seen.updatedAt ? box.updatedAt : seen.updatedAt,
    });
    return true;
  }

  /** The server's newer parts, shown here: each one unless a change of that part is waiting, dragged or on its way. */
  private catchUp(id: Id): void {
    const now = this.boxes.get(id);
    const theirs = this.server.get(id);
    if (!now || !theirs || this.drafts.has(id) || this.saver.unconfirmed(id)) return;
    let next = now;
    if (theirs.geomVersion > now.geomVersion && !this.waits(id, 'geometry')) {
      next = { ...next, ...geometryOf(theirs), geomVersion: theirs.geomVersion };
    }
    if (theirs.docVersion > now.docVersion && !this.waits(id, 'doc')) next = { ...next, doc: theirs.doc, docVersion: theirs.docVersion };
    if (theirs.conflictOf === null && now.conflictOf !== null) next = { ...next, conflictOf: null };
    if (next !== now) this.boxes.set(id, { ...next, updatedAt: theirs.updatedAt > now.updatedAt ? theirs.updatedAt : now.updatedAt });
  }

  /** A change of this part made here is waiting to be sent, on its way, or under a drag. */
  private waits(id: Id, part: 'doc' | 'geometry'): boolean {
    return this.saver.waits(id, part) || (part === 'geometry' && this.held.has(id));
  }

  /** The saver's word: this page's change is built on these versions now (and, merged, shows `shown`). */
  private built(id: Id, answer: Box | null, versions: { doc?: number; geom?: number }, shown?: Geometry): void {
    const now = this.boxes.get(id);
    if (now) {
      const next: Box = { ...now };
      if (versions.doc !== undefined) next.docVersion = versions.doc;
      if (versions.geom !== undefined) next.geomVersion = versions.geom;
      if (answer) {
        next.createdAt = answer.createdAt;
        next.owner = answer.owner;
      }
      if (shown && !this.held.has(id)) Object.assign(next, geometryOf(shown));
      this.boxes.set(id, next);
    }
    if (answer) this.hear(answer);
    this.catchUp(id);
  }

  /** A stale write settled: these parts show the server's copy (geometry once a drag lets go). */
  private adopt(box: Box, parts: { doc?: boolean; geometry?: boolean }): void {
    this.hear(box);
    const now = this.boxes.get(box.id);
    if (!now) return;
    let next = now;
    if (parts.doc) next = { ...next, doc: box.doc, docVersion: box.docVersion };
    if (parts.geometry && !this.held.has(box.id)) next = { ...next, ...geometryOf(box), geomVersion: box.geomVersion };
    if (next !== now) this.boxes.set(box.id, next);
    this.catchUp(box.id);
  }

  /** A box gone from the server: gone here too. */
  private forget(id: Id): void {
    this.boxes.delete(id);
    this.server.delete(id);
    this.drafts.delete(id);
    this.onGone(id);
  }

  /** The box took a new id (its id was another page's): it, its selection and the undo history follow. */
  private rekeyed(from: Id, to: Id): void {
    const box = this.boxes.get(from);
    if (!box) return;
    this.boxes.delete(from);
    this.onGone(from);
    this.boxes.set(to, { ...box, id: to });
    for (const op of this.undoStack.ops()) {
      op.before = op.before.map((b) => (b.id === from ? { ...b, id: to } : b));
      op.after = op.after.map((b) => (b.id === from ? { ...b, id: to } : b));
    }
  }

  /** Deleted elsewhere with text typed here unsaved: the copy holding that text takes its place, and its undo history. */
  private replaced(from: Id, copy: Box): void {
    const had = this.boxes.has(from);
    if (!this.boxes.has(copy.id)) this.boxes.set(copy.id, copy);
    for (const op of this.undoStack.ops()) {
      op.before = op.before.map((b) => (b.id === from ? { ...b, id: copy.id } : b));
      op.after = op.after.map((b) => (b.id === from ? { ...b, id: copy.id } : b));
    }
    if (had) this.onReplaced(from, copy.id);
    this.boxes.delete(from);
    this.server.delete(from);
    this.drafts.delete(from);
    this.onGone(from);
  }

  /** A conflict copy goes just right of the box as shown here, on top. */
  private placeCopy(original: Box): Geometry {
    const shown = this.boxes.get(original.id) ?? original;
    const width = this.measure(original.id) ?? shown.width ?? autoMaxWidth(shown.doc);
    return fromGeometry({ ...conflictPlacement(shown, width), width: shown.width, z: this.topZ() });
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
    this.drafts.add(box.id);
    return box;
  }

  /** A box made with something in it already (an insert into a new box): created at once, one op. */
  make(at: { x: number; y: number }, doc: DocJSON): Box {
    const box = { ...this.draft(at), doc };
    this.boxes.set(box.id, box);
    this.drafts.delete(box.id);
    this.push({ kind: 'create', before: [], after: [box] });
    this.saver.createBox(createOf(box));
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
      const made = { ...box, doc };
      this.push({ kind: 'create', before: [], after: [made] });
      this.saver.createBox(createOf(made));
      return;
    }
    // Typed on the version shown (the box as it was): the saver sends it with that
    this.saver.queueDoc(box, doc);
  }

  /** The box lost focus: its document saves now; an empty one is removed (it never was a page op). */
  left(id: Id, empty: boolean): void {
    if (!this.boxes.has(id)) return;
    if (empty) this.discard(id);
    else void this.saver.flush(id);
  }

  /**
   * The page closes: a box left empty goes (the focused one, or one emptied
   * and not saved yet), drafts just disappear, and everything waiting is
   * sent now. The saver keeps sending what fails; this model is let go.
   */
  close(focusedId: Id | null = null): void {
    for (const [id, box] of [...this.boxes]) {
      if (this.drafts.has(id)) continue;
      const emptied = (id === focusedId || this.saver.waits(id, 'doc')) && docIsEmpty(box.doc);
      if (emptied) this.discard(id);
    }
    this.stop();
    void this.saver.flush();
  }

  /** An empty box goes: a draft just disappears; one made already is deleted, and leaves the undo history. */
  private discard(id: Id): void {
    const draft = this.drafts.has(id);
    this.removeLocal(id);
    if (!draft) this.forgetInHistory(id);
  }

  // ---- Conflict copies ----

  /** A conflict copy of a box holding `doc` (a diagram saved over a newer one), beside it. */
  conflictCopy(id: Id, doc: DocJSON): void {
    const box = this.boxes.get(id);
    if (box) this.saver.copyBox(box, doc);
  }

  /** Keep this copy: it stops being a conflict copy (until the server refuses it, `keepRefused`). */
  keep(id: Id): void {
    const box = this.boxes.get(id);
    if (!box?.conflictOf) return;
    this.boxes.set(id, { ...box, conflictOf: null });
    this.saver.keepCopy(box);
  }

  /** The server refused Keep: the box is a conflict copy again, of what the server still says. */
  private keepRefused(id: Id): void {
    const now = this.boxes.get(id);
    const theirs = this.server.get(id);
    if (now && theirs?.conflictOf && now.conflictOf === null) this.boxes.set(id, { ...now, conflictOf: theirs.conflictOf });
  }

  // ---- Geometry: drags, nudges, stacking ----

  /** A drag begins on these boxes: what they are now, for the op; the server's geometry for them waits meanwhile. */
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
    // Dropped where they began: a move made elsewhere meanwhile shows now
    for (const b of before) if (!changed.includes(b)) this.catchUp(b.id);
    if (!changed.length) return;
    this.push({ kind, before: changed, after: changed.map((b) => this.boxes.get(b.id)!) });
    for (const b of changed) {
      const now = this.boxes.get(b.id)!;
      // From where the drag began, on the version the box is built on now
      this.saver.queueGeometry({ ...now, ...geometryOf(b) }, geometryOf(now));
    }
  }

  /** A drag given up (Escape): back where it started. */
  cancel(before: Box[]): void {
    for (const b of before) {
      this.held.delete(b.id);
      const now = this.boxes.get(b.id);
      if (now) this.boxes.set(b.id, { ...now, ...geometryOf(b) });
      this.catchUp(b.id);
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
    live.forEach((b, i) => this.saver.queueGeometry(b, geometryOf(after[i])));
  }

  /**
   * Set boxes' widths from the keyboard: `step` gets each one's width (a box
   * without one set: the width it shows at) and gives the new one. Steps in
   * a row are one op to undo, as nudges are.
   */
  widen(ids: Id[], step: (width: number) => number): void {
    const live = ids.map((id) => this.boxes.get(id)).filter((b): b is Box => !!b);
    if (!live.length) return;
    const after = live.map((b) => ({ ...b, width: fromGeometry({ ...b, width: step(b.width ?? this.measure(b.id) ?? MIN_WIDTH) }).width }));
    const key = `width ${[...ids].sort().join(' ')}`;
    const now = Date.now();
    const last = this.lastNudge;
    for (const b of after) this.boxes.set(b.id, b);
    if (last && last.ids === key && last.op === this.undoStack.peek() && now - last.at < NUDGE_JOIN_MS) {
      last.op.after = after;
      last.at = now;
    } else {
      const op: PageOp = { kind: 'resize', before: live, after };
      this.undoStack.push(op);
      this.lastNudge = { op, ids: key, at: now };
    }
    live.forEach((b, i) => this.saver.queueGeometry(b, geometryOf(after[i])));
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
    this.saver.queueGeometry(box, geometryOf(after));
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

  /** Gone from the page here, and from the server (the saver deletes it, or just forgets one never made). */
  private removeLocal(id: Id): void {
    const box = this.boxes.get(id);
    const draft = this.drafts.has(id);
    this.boxes.delete(id);
    this.drafts.delete(id);
    this.server.delete(id);
    this.onGone(id);
    if (box && !draft) this.saver.removeBox(box);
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
      this.saver.queueGeometry(now, geometryOf(target));
    }
  }

  /** A box made again as it was, same id. */
  private restore(box: Box): void {
    if (this.boxes.has(box.id)) return;
    this.boxes.set(box.id, { ...box });
    this.saver.createBox(createOf(box));
  }

  /** Take an emptied box out of every op: undoing past it should not bring back an empty box. */
  private forgetInHistory(id: Id): void {
    for (const op of [...this.undoStack.ops()]) {
      op.before = op.before.filter((b) => b.id !== id);
      op.after = op.after.filter((b) => b.id !== id);
      if (!op.before.length && !op.after.length) this.undoStack.drop(op);
    }
  }
}
