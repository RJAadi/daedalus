/**
 * The save pipeline. Every write of a box (its create, document, geometry,
 * delete, and Keep on a conflict copy) and of a page title goes through
 * here: one write at a time per box or page, always its newest state.
 *
 * - Each change is kept in the pending store (sync/pending.ts) until the
 *   server confirms it. `restore()` sends again, on boot, whatever an earlier
 *   visit left there (a refresh, a closed tab, a server that was down).
 * - A document saves 600 ms after typing stops, or at once when the box is
 *   left (`flush`); geometry saves at once (it is queued on drop, never mid-drag);
 *   a title 300 ms after typing stops.
 * - Every write carries the version its change was built on, so a change
 *   saved elsewhere meanwhile answers stale (409):
 *   - geometry: the server's copy is shown. The fields changed here go again
 *     on top of it, once, when the server didn't change those same fields;
 *   - a document: the box shows the server's text, and the text from here
 *     (with whatever was typed after the stale write went) is kept as a
 *     conflict copy: a new box just right of it, with `conflictOf` set. An
 *     answer holding the very text that was sent (an earlier try did land)
 *     is no conflict;
 *   - a title: the server's copy wins.
 * - Failures that may pass (offline, the server's own errors) are tried again
 *   after 1, 2, 5, 10, then every 30 s while the change is pending, and all at
 *   once when the server is back (`setLink`). The box model of a page that
 *   has closed isn't held for that: the change lives here. A document the
 *   server refuses (413 over 5 MB, 400) stays pending, its box marked; it
 *   isn't sent again until it changes, and the box's geometry still saves.
 * - Server events are heard too (`hear`): an upsert of a box whose create
 *   went out confirms it (its answer may have been lost). A box deleted
 *   elsewhere is not made again by a retry; but text typed here that the
 *   server never had isn't lost with it: it comes back as a conflict copy (a
 *   new box where it was, `conflictOf` the box deleted).
 * - A `reset` (a backup restored, which replaces all data) drops every
 *   change this tab hasn't saved, here and in the store, so none of it is
 *   sent into the restored data; changes made after it save as usual.
 * - A conflict copy remembers when its text was typed here (kept in this
 *   browser, for all its tabs): its chip says that time, however late the
 *   copy was made.
 * - Tabs of one browser keep their own parts of the store's records
 *   (pending.ts): a tab saving or forgetting its change of a box never
 *   touches another tab's. `restore()` takes over the parts of tabs that are
 *   closed.
 * - `status`: 'offline' while the server can't be reached; 'unsaved' while a
 *   box the server refused (or that is over the limit) is waiting for a new
 *   edit; 'saving' while anything is waiting or on its way; else 'saved'.
 *
 * An open page's box model (page/boxes.svelte.ts) watches its page here
 * (`watch`): it hears the server's copies, what its writes were built on,
 * the conflict copies made, and boxes gone.
 */

import { SvelteMap } from 'svelte/reactivity';
import { ulid } from 'ulid';
import { DOC_MAX_BYTES, type Box, type DocJSON, type Geometry, type Id, type Page, type ServerEvent } from '@daedalus/shared';
import { api, ApiError, type BoxCreate } from '../lib/api.ts';
import { autoMaxWidth, fromGeometry } from '../page/geometry.ts';
import { conflictPlacement } from '../page/placement.ts';
import { snackbar } from '../ui/snackbar.svelte.ts';
import { openPendingStoreInWorker, pendingKey, type PendingPart, type PendingStore } from './pending.ts';

/** How long after the last keystroke a box's document is saved. */
export const DOC_DEBOUNCE_MS = 600;
/** How long after the last keystroke a page title is saved. */
export const TITLE_DEBOUNCE_MS = 300;
/** The pauses before a failed write goes again: then every 30 s. */
export const RETRY_MS = [1000, 2000, 5000, 10_000, 30_000] as const;

export const SAVE_FAILED = 'Couldn’t save the box. Try again.';
export const TOO_LARGE = 'This box is too large to save (5 MB limit).';
export const REFUSED = 'This box couldn’t be saved.';
export const TITLE_FAILED = 'Couldn’t save the title. Try again.';
export const DATE_FAILED = 'Couldn’t change the page date. Try again.';
export const KEEP_FAILED = 'Couldn’t keep this copy.';

export type SaveState = 'saved' | 'saving' | 'offline' | 'unsaved';
export type Refusal = 'too_large' | 'invalid';

const GEOMETRY_KEYS = ['x', 'y', 'width', 'z'] as const;

/** A box's versions start here on the server: a part still at it hasn't changed since the box was made. */
const FIRST_VERSION = 1;

function geometryOf(b: Geometry): Geometry {
  return { x: b.x, y: b.y, width: b.width, z: b.z };
}

const sameGeometry = (a: Geometry, b: Geometry) => GEOMETRY_KEYS.every((k) => a[k] === b[k]);

/** JSON with its keys in order: two documents read the same however their keys were written. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v
  );
}

export const docEqual = (a: DocJSON, b: DocJSON): boolean => a === b || canonical(a) === canonical(b);

/** Over the server's limit, measured as it measures (UTF-8 JSON). */
export function docTooLarge(doc: DocJSON): boolean {
  const json = JSON.stringify(doc);
  if (json.length > DOC_MAX_BYTES) return true;
  if (json.length * 3 <= DOC_MAX_BYTES) return false;
  return new TextEncoder().encode(json).length > DOC_MAX_BYTES;
}

/** A failure that may pass by itself (offline, a timeout, the server's own error), not a refusal of what was sent. */
function mayPass(error: unknown): boolean {
  if (!(error instanceof ApiError)) return true;
  return error.status >= 500 || error.status === 408 || error.status === 429;
}

/** What to say when a page write fails: the date's message if only a date was in it. */
const pageFailed = (e: { title?: string; pageDate?: string }) => (e.title === undefined && e.pageDate !== undefined ? DATE_FAILED : TITLE_FAILED);

const isStatus = (error: unknown, status: number) => error instanceof ApiError && error.status === status;

/** One status for the top bar: the saver's, the event stream's and the other writes' (names, moves) together. */
export function saveState(own: SaveState, link: { online: boolean; saving: number }): SaveState {
  if (!link.online || own === 'offline') return 'offline';
  if (own === 'unsaved') return 'unsaved';
  return own === 'saving' || link.saving > 0 ? 'saving' : 'saved';
}

// ---- What is kept ----

/** A box's changes not confirmed yet, as kept in the pending store (`box:${id}`). */
export interface BoxRecord {
  kind: 'box';
  id: Id;
  pageId: Id;
  /** The tab that made the change (another open tab's changes are its own to send). */
  tab: string;
  /** The box to make, with its newest content, while it isn't on the server (or is to be made again). */
  create: BoxCreate | null;
  /** Whether the server has it: 'maybe' once a create went out with no answer yet. */
  onServer: 'no' | 'maybe' | 'yes';
  /** Its document, newer than the server's, built on `docBase`. */
  doc: DocJSON | null;
  docBase: number;
  /** Its geometry, newer than the server's, built on `geomBase` (where it was then: `geomFrom`). */
  geometry: Geometry | null;
  geomBase: number;
  geomFrom: Geometry | null;
  /** A geometry write already went again after a 409: another one takes the server's copy. */
  geomRetried: boolean;
  /** To delete; `removeSent` once a delete went out (it may have landed). */
  remove: boolean;
  removeSent: boolean;
  /** To keep (a conflict copy loses its mark). */
  keep: boolean;
  /** The server refused the document (or the create): not sent again until it changes. */
  refused: Refusal | null;
  /** Where the box is as last known here: a conflict copy of text the box can't keep goes there. */
  place?: Geometry | null;
  /** The document every create try so far sent ('mixed' when they differed): what the server may have. */
  createSent?: DocJSON | 'mixed';
  /** When it last changed here (ms): a move, the text, a delete. */
  editedAt: number;
  /** When its text last changed here (ms): what a conflict copy of that text says. */
  typedAt?: number;
}

/** A page's title or date not confirmed yet (`page:${id}`): both go in one write. */
export interface PageRecord {
  kind: 'page';
  id: Id;
  tab: string;
  title?: string;
  pageDate?: string;
  /** The page's version the change was made on: a write goes with it, so a change elsewhere since answers stale. */
  version: number;
  /** The title and date at that version: a stale answer whose title (date) is still that changed only something else. */
  baseTitle?: string;
  baseDate?: string;
  editedAt: number;
}

type Entry = BoxRecord | PageRecord;
type Step = 'create' | 'delete' | 'keep' | 'doc' | 'geometry' | 'page';

/** What is pending for a box, for its page to show over the server's copy. */
export type PendingBox = Pick<BoxRecord, 'id' | 'create' | 'doc' | 'docBase' | 'geometry' | 'geomBase' | 'remove' | 'editedAt'>;

/** An open page's box model, told about its page's boxes. */
export interface BoxSink {
  /** The server's copy of a box (an event, an answer): the parts not waiting here show. */
  server(box: Box): void;
  /**
   * This page's change of the box is now built on these versions (a write
   * went through, or will go again on top of the server's copy, `shown`).
   * `answer` is the server's copy that said so.
   */
  built(id: Id, answer: Box | null, versions: { doc?: number; geom?: number }, shown?: Geometry): void;
  /** A stale write settled: these parts show the server's copy now, over what was shown here. */
  adopt(box: Box, parts: { doc?: boolean; geometry?: boolean }): void;
  /** A box made here by the saver (a conflict copy). */
  added(box: Box): void;
  /** Gone from the server (deleted elsewhere). */
  deleted(id: Id): void;
  /** Deleted elsewhere while text typed here wasn't saved: it goes on as this conflict copy, where it was. */
  replaced(from: Id, copy: Box): void;
  /** The box's id was some other page's: it goes on as this one. */
  rekeyed(from: Id, to: Id): void;
  /** Where a conflict copy of this box goes (beside it as shown here); null leaves it to the saver. */
  placeCopy?(original: Box): Geometry | null;
  /** The server refused Keep this copy: the box is still a conflict copy there. */
  keepRefused?(id: Id): void;
}

/** What page writes need from the app's tree. */
export interface PageHooks {
  /** A page row the server answered with (or a stale write's current). */
  accept(page: Page): void;
}

export interface SaverOptions {
  /** The pending store (default: IndexedDB, else memory). */
  store?: PendingStore | Promise<PendingStore>;
  /** This tab's id, as the session would have kept it (default: the session's, unless another open tab has it). */
  tab?: string;
  /** Where conflict copies' edit times are kept (default: localStorage). */
  times?: Storage | null;
}

const boxKey = (id: Id) => pendingKey('box', id);
const pageKey = (id: Id) => pendingKey('page', id);

// ---- Tabs ----

const TAB_KEY = 'daedalus:tab';
const TAB_LOCK = 'daedalus:tab:';
/** Held while a tab takes over closed tabs' parts: two tabs booting together never both take (and send) one. */
const RESTORE_LOCK = 'daedalus:restore';
/** How long a tab taking over waits for its store writes before letting the next tab look. */
const TAKE_OVER_WRITE_MS = 3000;
/** Tries for the session's tab id: a reloaded tab's old lock can linger a moment, a duplicated tab's original keeps it. */
const TAB_TRIES_MS = [0, 150, 350] as const;

type Lock = { name?: string } | null;
type Locks = {
  request?: (name: string, options: { ifAvailable?: boolean }, cb: (lock: Lock) => unknown) => Promise<unknown>;
  query?: () => Promise<{ held?: { name?: string }[] }>;
};
const locks = (): Locks | undefined => (globalThis.navigator as (Navigator & { locks?: Locks }) | undefined)?.locks;

/** The tab id the session kept (a reload's); a duplicated tab's session is a copy, so it may be another open tab's. */
function sessionHint(): string | null {
  try {
    return sessionStorage.getItem(TAB_KEY);
  } catch {
    return null;
  }
}

/** A new tab id, kept for the session. */
function newTab(): string {
  const made = ulid();
  try {
    sessionStorage.setItem(TAB_KEY, made);
  } catch {
    // Not kept: a reload is then a new tab, and takes this one's parts as a closed tab's
  }
  return made;
}

/** Take a tab's lock if no open tab holds it; it is then held while this tab is open. */
function tryLock(l: Locks, tab: string): Promise<boolean> {
  return new Promise((resolve) => {
    l.request!(TAB_LOCK + tab, { ifAvailable: true }, (lock) => {
      resolve(!!lock);
      return lock ? new Promise<void>(() => {}) : undefined;
    }).catch(() => resolve(true));
  });
}

/**
 * This tab's id, its lock held: the session's when no open tab holds it (a
 * reload), else a new one (a duplicated tab copies the session, id and all;
 * sharing it, two tabs would write over each other's parts). Without Web
 * Locks a tab can't tell, so each page load is a new tab, and what an earlier
 * load left is a closed tab's.
 */
async function claimTab(hint: string | null, fixed: boolean): Promise<string> {
  const l = locks();
  if (!l?.request) return fixed && hint ? hint : ulid();
  if (hint) {
    for (const wait of TAB_TRIES_MS) {
      if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
      if (await tryLock(l, hint)) return hint;
    }
  }
  let made = newTab();
  for (let i = 0; i < 3 && !(await tryLock(l, made)); i++) made = newTab();
  return made;
}

/** The other tabs open now. */
async function openTabs(): Promise<Set<string>> {
  const l = locks();
  if (!l?.query) return new Set();
  try {
    const { held = [] } = await l.query();
    return new Set(held.map((h) => h.name ?? '').filter((n) => n.startsWith(TAB_LOCK)).map((n) => n.slice(TAB_LOCK.length)));
  } catch {
    return new Set();
  }
}

function validRecord(r: unknown): r is Entry {
  if (!r || typeof r !== 'object') return false;
  const e = r as Partial<Entry>;
  if (typeof e.id !== 'string') return false;
  if (e.kind === 'page') {
    const { title, pageDate } = e as Partial<PageRecord>;
    const field = (v: unknown) => v === undefined || typeof v === 'string';
    return typeof e.version === 'number' && field(title) && field(pageDate) && (title !== undefined || pageDate !== undefined);
  }
  return e.kind === 'box' && typeof e.pageId === 'string';
}

function newBox(id: Id, pageId: Id, tab: string, onServer: BoxRecord['onServer']): BoxRecord {
  return {
    kind: 'box',
    id,
    pageId,
    tab,
    create: null,
    onServer,
    doc: null,
    docBase: 0,
    geometry: null,
    geomBase: 0,
    geomFrom: null,
    geomRetried: false,
    remove: false,
    removeSent: false,
    keep: false,
    refused: null,
    editedAt: Date.now(),
  };
}

// ---- Conflict copies' edit times ----

const COPY_TIMES_KEY = 'daedalus:copy-times';
/** Copies remembered at most (the oldest go first): a copy is kept or deleted soon enough. */
const COPY_TIMES_MAX = 500;

function defaultTimes(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function readTimes(storage: Storage | null): Array<[Id, string]> {
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(COPY_TIMES_KEY) ?? '{}');
    if (!parsed || typeof parsed !== 'object') return [];
    return Object.entries(parsed as Record<string, unknown>).filter((kv): kv is [Id, string] => typeof kv[1] === 'string');
  } catch {
    return [];
  }
}

/** A copy of what is kept, safe to store (documents are plain JSON and never changed in place). */
function plain(e: Entry): Entry {
  if (e.kind === 'page') return { ...e };
  return {
    ...e,
    create: e.create && { ...e.create },
    geometry: e.geometry && { ...e.geometry },
    geomFrom: e.geomFrom && { ...e.geomFrom },
    place: e.place && { ...e.place },
  };
}

/** A box with nowhere better to go. */
const SOMEWHERE: Geometry = { x: 16, y: 16, width: null, z: 0 };

export class Saver {
  /** Changes outlive this tab (IndexedDB); false: only while it stays open. */
  persistent = $state(true);
  /** `restore()` has run: what an earlier visit left is back in. */
  restored = $state(false);
  /** This tab's id: its parts of the store's records are kept under it. */
  get tab(): string {
    return this.tabId;
  }
  private tabId: string;
  /** This tab's id is settled and its lock held (before the store is used). */
  private readonly tabClaimed: Promise<void>;

  /** Boxes the server refused (or over the limit): kept here, marked, not saved until changed. */
  private readonly refusals = new SvelteMap<Id, Refusal>();
  /** When each conflict copy's text was typed here (ISO). */
  private readonly copyTimes: SvelteMap<Id, string>;
  private readonly times: Storage | null;
  /** Closed tabs' parts of a record taken over here: dropped from the store with this tab's next write of it. */
  private claims = new Map<string, string[]>();

  /** Titles typed here and dates set here, not saved yet, by page. */
  private readonly titles = new SvelteMap<Id, string>();
  private readonly dates = new SvelteMap<Id, string>();
  /** Things with work to do (waiting, due, on their way): the status says Saving…. */
  private busy = $state(0);
  /** The last write couldn't reach the server. */
  private unreachable = $state(false);
  /** The event stream is open (the app's live state). */
  private linkUp = $state(true);

  private entries = new Map<string, Entry>();
  /** Typing pauses: a document or title is due when its timer goes off. */
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Writers going, and the step each is on. */
  private running = new Set<string>();
  private sending = new Map<string, Step>();
  /** Failed writes to try again: how many tries so far, and the timer while one is set. */
  private retries = new Map<string, { attempt: number; timer: ReturnType<typeof setTimeout> | null }>();
  /** Writes whose last try failed in a way that may pass; while any is, a failure isn't said again. */
  private failing = new Set<string>();
  private told = false;
  /** The server's event for a box whose create is out: it was made, even if the answer is lost. */
  private echoes = new Map<Id, Box>();
  /** Deletes sent from here: their events are this tab's own. */
  private ownDeletes = new Map<Id, number>();
  private waiters = new Map<string, Array<() => void>>();
  private sinks = new Map<Id, Set<BoxSink>>();
  private storePromise: Promise<PendingStore> | null = null;
  /** The store once it is open. */
  private opened: PendingStore | null = null;
  private persisting = new Map<string, Promise<void>>();
  private persistAgain = new Set<string>();
  /** Writes keepNow handed over, until they finish. */
  private handedOver = new Set<Promise<void>>();
  private pages: PageHooks = { accept: () => {} };

  constructor(private readonly options: SaverOptions = {}) {
    const hint = options.tab ?? sessionHint();
    this.tabId = hint ?? '';
    this.tabClaimed = claimTab(hint, options.tab !== undefined).then((tab) => {
      this.tabId = tab;
    });
    this.times = options.times === undefined ? defaultTimes() : options.times;
    this.copyTimes = new SvelteMap(readTimes(this.times));
  }

  // ---- Status ----

  get status(): SaveState {
    if (!this.linkUp || this.unreachable) return 'offline';
    if (this.refusals.size) return 'unsaved';
    return this.busy > 0 ? 'saving' : 'saved';
  }

  /** Why the box isn't saved, when the server refused it (or it is over the limit). */
  refusal(boxId: Id): Refusal | undefined {
    return this.refusals.get(boxId);
  }

  /** When a conflict copy's text was typed here, if this browser made it. */
  copyEditedAt(boxId: Id): string | undefined {
    return this.copyTimes.get(boxId);
  }

  private noteCopy(boxId: Id, editedAt: number): void {
    const at = new Date(editedAt).toISOString();
    this.copyTimes.set(boxId, at);
    while (this.copyTimes.size > COPY_TIMES_MAX) this.copyTimes.delete(this.copyTimes.keys().next().value as Id);
    this.saveTimes((all) => all.set(boxId, at));
  }

  private forgetCopy(boxId: Id): void {
    if (this.copyTimes.delete(boxId)) this.saveTimes((all) => all.delete(boxId));
  }

  /** A copy heard of that another tab of this browser made: its time, as that tab kept it. */
  private learnCopy(boxId: Id): void {
    if (this.copyTimes.has(boxId)) return;
    const at = readTimes(this.times).find(([id]) => id === boxId)?.[1];
    if (at) this.copyTimes.set(boxId, at);
  }

  /** One change to the times kept, over what is there now (other tabs write them too). */
  private saveTimes(change: (all: Map<Id, string>) => void): void {
    if (!this.times) return;
    try {
      const all = new Map(readTimes(this.times));
      change(all);
      while (all.size > COPY_TIMES_MAX) all.delete(all.keys().next().value as Id);
      this.times.setItem(COPY_TIMES_KEY, JSON.stringify(Object.fromEntries(all)));
    } catch {
      // Full or refused: the chips fall back to when the copies were made
    }
  }

  /** Something here isn't on the server yet. */
  hasAnyPending(): boolean {
    return this.entries.size > 0;
  }

  /** The event stream opened or dropped; when it is back, everything due goes now. */
  setLink(online: boolean): void {
    const was = this.linkUp;
    this.linkUp = online;
    if (online && !was) this.retryAll();
  }

  /** The network is back or the tab is shown again: writes that couldn't reach the server go now (server errors keep their pause). */
  wake(): void {
    if (this.unreachable) this.retryAll();
  }

  /** Send everything due now (the server is back), starting the pauses again. */
  retryAll(): void {
    this.unreachable = false;
    this.told = false;
    for (const retry of this.retries.values()) if (retry.timer) clearTimeout(retry.timer);
    this.retries.clear();
    for (const key of [...this.entries.keys()]) this.kick(key);
    this.touch();
  }

  /** The app's tree, for page titles and dates. */
  attach(pages: PageHooks): void {
    this.pages = pages;
  }

  // ---- Pages watching ----

  /** An open page hears about its boxes; returns the function that stops. */
  watch(pageId: Id, sink: BoxSink): () => void {
    let set = this.sinks.get(pageId);
    if (!set) this.sinks.set(pageId, (set = new Set()));
    set.add(sink);
    return () => {
      set.delete(sink);
      if (!set.size && this.sinks.get(pageId) === set) this.sinks.delete(pageId);
    };
  }

  private each(pageId: Id | null, tell: (sink: BoxSink) => void): void {
    const sets = pageId === null ? [...this.sinks.values()] : [this.sinks.get(pageId) ?? new Set<BoxSink>()];
    for (const set of sets) for (const sink of [...set]) tell(sink);
  }

  // ---- Questions ----

  private box(id: Id): BoxRecord | undefined {
    return this.entries.get(boxKey(id)) as BoxRecord | undefined;
  }

  /** Anything of this box isn't on the server yet. */
  hasPending(boxId: Id): boolean {
    return this.entries.has(boxKey(boxId));
  }

  /** A change of this part of the box is waiting or on its way: the server's newer copy of it waits. */
  waits(boxId: Id, part: 'doc' | 'geometry'): boolean {
    const e = this.box(boxId);
    if (!e) return false;
    return part === 'doc' ? e.doc !== null : e.geometry !== null;
  }

  /** The box isn't known to be on the server yet (or is to be made again). */
  unconfirmed(boxId: Id): boolean {
    return !!this.box(boxId)?.create;
  }

  /** The box is being deleted from here, or its delete's event hasn't come yet. */
  removing(boxId: Id): boolean {
    return !!this.box(boxId)?.remove || (this.ownDeletes.get(boxId) ?? 0) > 0;
  }

  /** What is pending for a page's boxes. */
  pendingOf(pageId: Id): PendingBox[] {
    const out: PendingBox[] = [];
    for (const e of this.entries.values()) {
      if (e.kind !== 'box' || e.pageId !== pageId) continue;
      out.push({ id: e.id, create: e.create, doc: e.doc, docBase: e.docBase, geometry: e.geometry, geomBase: e.geomBase, remove: e.remove, editedAt: e.editedAt });
    }
    return out;
  }

  // ---- Box changes ----

  /** Make a box (the client's id). Made again after it was deleted here (an undo), the delete goes first. */
  createBox(box: BoxCreate): void {
    const body: BoxCreate = { ...box, ...fromGeometry(geometryOf(box)), conflictOf: box.conflictOf ?? null };
    const key = boxKey(body.id);
    let e = this.box(body.id);
    if (!e) {
      e = newBox(body.id, body.pageId, this.tab, 'no');
      e.create = body;
      e.place = geometryOf(body);
      e.typedAt = e.editedAt;
      this.entries.set(key, e);
    } else {
      e.place = geometryOf(body);
      e.editedAt = Date.now();
      if (!docEqual(body.doc, e.doc ?? e.create?.doc ?? body.doc)) e.typedAt = e.editedAt;
      e.refused = null;
      if (e.remove && !e.removeSent) {
        // Undone before its delete went: it is still there, with what was waiting
        e.remove = false;
        if (e.onServer === 'yes') {
          if (e.doc) e.doc = body.doc;
          if (e.geometry) e.geometry = geometryOf(body);
        } else {
          e.create = body;
        }
      } else {
        e.create = body;
      }
    }
    this.changed(key);
    this.kick(key);
  }

  /** The document changed: it saves a moment after typing stops. `box` is the box it was typed on (its version). */
  queueDoc(box: Box, doc: DocJSON): void {
    const key = boxKey(box.id);
    let e = this.box(box.id);
    if (!e) {
      e = newBox(box.id, box.pageId, this.tab, 'yes');
      this.entries.set(key, e);
    }
    if (e.remove) return;
    e.editedAt = Date.now();
    e.typedAt = e.editedAt;
    e.refused = null;
    if (!e.geometry) e.place = geometryOf(box);
    if (e.create && this.sending.get(key) !== 'create') {
      // Not made yet: the create carries the newest text
      e.create = { ...e.create, doc };
      e.doc = null;
    } else {
      // Built on the box's version; while a change of it is pending, on what that one is built on
      if (e.doc === null) e.docBase = e.create ? 0 : box.docVersion;
      e.doc = doc;
    }
    this.clearTimer(key);
    this.timers.set(
      key,
      setTimeout(() => {
        this.timers.delete(key);
        this.kick(key);
        this.touch();
      }, DOC_DEBOUNCE_MS)
    );
    this.changed(key);
  }

  /** A move, resize or restack, dropped: saved at once. `box` is the box before it (its version and where it was). */
  queueGeometry(box: Box, g: Geometry): void {
    const want = fromGeometry(g);
    const key = boxKey(box.id);
    let e = this.box(box.id);
    if (!e) {
      e = newBox(box.id, box.pageId, this.tab, 'yes');
      this.entries.set(key, e);
    }
    if (e.remove) return;
    e.editedAt = Date.now();
    e.place = want;
    if (e.create && this.sending.get(key) !== 'create') {
      e.create = { ...e.create, ...want };
      e.geometry = null;
      e.geomFrom = null;
    } else {
      if (e.geometry === null) {
        e.geomBase = e.create ? 0 : box.geomVersion;
        e.geomFrom = e.create ? geometryOf(e.create) : fromGeometry(geometryOf(box));
        e.geomRetried = false;
      }
      e.geometry = want;
    }
    this.changed(key);
    this.kick(key);
  }

  /** Delete a box. One the server never got is just forgotten. */
  removeBox(box: Box): void {
    const key = boxKey(box.id);
    let e = this.box(box.id);
    if (!e) {
      e = newBox(box.id, box.pageId, this.tab, 'yes');
      this.entries.set(key, e);
    }
    this.clearTimer(key);
    if (e.onServer === 'no' && !e.removeSent) {
      this.finish(key);
      return;
    }
    // Kept until the delete goes: an undo before then carries on with them
    e.create = null;
    e.remove = true;
    e.editedAt = Date.now();
    this.changed(key);
    this.kick(key);
  }

  /** Keep a conflict copy: its mark is cleared. */
  keepCopy(box: Box): void {
    const key = boxKey(box.id);
    let e = this.box(box.id);
    if (!e) {
      e = newBox(box.id, box.pageId, this.tab, 'yes');
      this.entries.set(key, e);
    }
    e.keep = true;
    this.changed(key);
    this.kick(key);
  }

  /** Send now what waits for a typing pause (one box's, or everything), and resolve once those writes settle. */
  async flush(boxId?: Id): Promise<void> {
    const keys = boxId ? [boxKey(boxId)] : [...this.entries.keys()];
    for (const key of keys) this.clearTimer(key);
    const settled = keys.filter((key) => this.entries.has(key)).map((key) => {
      this.kick(key);
      return this.settled(key);
    });
    this.touch();
    await Promise.all(settled);
  }

  // ---- Page titles and dates ----

  private pageEntry(page: Page): { key: string; e: PageRecord } {
    const key = pageKey(page.id);
    // Built on the version the first change not yet saved was made on: a newer rename elsewhere answers stale, and wins
    const e = (this.entries.get(key) as PageRecord | undefined) ?? {
      kind: 'page',
      id: page.id,
      tab: this.tab,
      version: page.version,
      baseTitle: page.title,
      baseDate: page.pageDate,
      editedAt: 0,
    };
    e.editedAt = Date.now();
    this.entries.set(key, e);
    return { key, e };
  }

  /** What is still to be saved shows over the tree's copy. */
  private shown(e: PageRecord): void {
    if (e.title === undefined) this.titles.delete(e.id);
    else this.titles.set(e.id, e.title);
    if (e.pageDate === undefined) this.dates.delete(e.id);
    else this.dates.set(e.id, e.pageDate);
  }

  /** A title typed: saved a moment after typing stops. */
  queueTitle(page: Page, title: string): void {
    const { key, e } = this.pageEntry(page);
    e.title = title;
    this.shown(e);
    this.clearTimer(key);
    this.timers.set(
      key,
      setTimeout(() => {
        this.timers.delete(key);
        this.kick(key);
        this.touch();
      }, TITLE_DEBOUNCE_MS)
    );
    this.changed(key);
  }

  /** A date set: saved now (with a title still waiting, if there is one). */
  queueDate(page: Page, pageDate: string): void {
    const { key, e } = this.pageEntry(page);
    e.pageDate = pageDate;
    this.shown(e);
    this.clearTimer(key);
    this.changed(key);
    this.kick(key);
  }

  /** The title typed here and not saved yet. */
  titleOf(pageId: Id): string | undefined {
    return this.titles.get(pageId);
  }

  /** The date set here and not saved yet. */
  dateOf(pageId: Id): string | undefined {
    return this.dates.get(pageId);
  }

  /** Send the title now (the field was left). */
  async flushTitle(pageId: Id): Promise<void> {
    const key = pageKey(pageId);
    if (!this.entries.has(key)) return;
    this.clearTimer(key);
    this.kick(key);
    this.touch();
    await this.settled(key);
  }

  // ---- Server events ----

  /**
   * A server event: confirms creates, and a box deleted elsewhere is dropped
   * (its unsaved text kept as a copy); then the box's page hears it. A
   * `reset` (a backup restored) drops everything waiting here.
   */
  hear(event: ServerEvent): void {
    if (event.type === 'reset') {
      this.reset();
    } else if (event.type === 'upsert' && event.entity === 'box') {
      const box = event.data as Box;
      const key = boxKey(box.id);
      const e = this.box(box.id);
      if (e && !e.geometry && !e.create) e.place = geometryOf(box);
      if (box.conflictOf === null) this.forgetCopy(box.id);
      else this.learnCopy(box.id);
      if (e?.create && e.onServer === 'maybe' && !e.remove && e.pageId === box.pageId && !this.ownDeletes.get(box.id)) {
        if (this.sending.get(key) === 'create') {
          this.echoes.set(box.id, box);
        } else {
          // Its create went out and its answer was lost: it was made
          const body = e.create;
          this.clearRetry(key);
          this.created(key, e, body, box);
          this.kick(key);
        }
      }
      this.each(box.pageId, (sink) => sink.server(box));
    } else if (event.type === 'delete' && event.entity === 'box') {
      const mine = this.ownDeletes.get(event.id) ?? 0;
      if (mine) {
        if (mine > 1) this.ownDeletes.set(event.id, mine - 1);
        else this.ownDeletes.delete(event.id);
        return;
      }
      // Deleted elsewhere: whatever waits here for it goes too (a retry must not make it again), but not its unsaved text
      this.forgetCopy(event.id);
      const e = this.box(event.id);
      if (e) this.lost(boxKey(event.id), e);
      else this.each(null, (sink) => sink.deleted(event.id));
    }
  }

  /**
   * A backup was restored: it replaces all data, what waits here too. Every
   * change made in this tab before it (text, creates, moves, deletes, Keep,
   * titles and dates) is dropped, here and in the store (this tab's parts
   * and the closed tabs' parts it took over), so none of it is sent into the
   * restored data. A write already on its way finds its change gone and its
   * answer counts for nothing. Changes made after this are saved as usual.
   * (A tab that missed the reset, offline, still sends its changes: stale
   * against the restored data, their text comes back as conflict copies.)
   */
  private reset(): void {
    for (const key of [...this.entries.keys()]) this.finish(key);
    this.echoes.clear();
    this.ownDeletes.clear();
    this.unreachable = false;
    this.told = false;
    this.touch();
  }

  // ---- Boot ----

  private store(): Promise<PendingStore> {
    this.storePromise ??= Promise.all([this.options.store ?? openPendingStoreInWorker(), this.tabClaimed]).then(([store]) => {
      this.persistent = store.persistent;
      this.opened = store;
      return store;
    });
    return this.storePromise;
  }

  /**
   * Take in and send what an earlier visit left in the store: this tab's own
   * parts (a reload) and those of tabs that are closed (another open tab's
   * are its own to send). Two closed tabs' parts of one box come together:
   * the newest is sent, and other text from the rest becomes conflict copies.
   */
  async restore(): Promise<void> {
    const store = await this.store();
    // One tab at a time: what it takes over is in the store as its own before the next tab looks
    const l = locks();
    let took = false;
    const takeOver = async () => {
      took = true;
      await this.takeOver(store);
    };
    if (l?.request) {
      try {
        await l.request(RESTORE_LOCK, {}, takeOver);
      } catch {
        // Refused: taken over without it below
      }
    }
    if (!took) await takeOver();
    this.restored = true;
    for (const key of [...this.entries.keys()]) this.kick(key);
  }

  /** This tab's parts and closed tabs' parts in, and written back as this tab's (the closed tabs' dropped in the same write). */
  private async takeOver(store: PendingStore): Promise<void> {
    let parts: PendingPart[] = [];
    try {
      parts = await store.all();
    } catch {
      parts = [];
    }
    const others = await openTabs();
    const byKey = new Map<string, Array<{ tab: string; record: Entry }>>();
    for (const { key, tab, record } of parts) {
      if (!validRecord(record) || pendingKey(record.kind, record.id) !== key) continue;
      if (tab !== this.tab && others.has(tab)) continue;
      const list = byKey.get(key) ?? [];
      list.push({ tab, record });
      byKey.set(key, list);
    }
    for (const [key, list] of byKey) {
      if (this.entries.has(key)) continue;
      list.sort((a, b) => b.record.editedAt - a.record.editedAt);
      const e = { ...list[0].record, tab: this.tab } as Entry;
      for (const { record } of list.slice(1)) this.merge(e, record);
      const taken = list.map((p) => p.tab).filter((t) => t !== this.tab);
      if (taken.length) this.claims.set(key, taken);
      this.entries.set(key, e);
      if (e.kind === 'page') this.shown(e);
      else if (e.refused) this.refusals.set(e.id, e.refused);
      this.changed(key);
    }
    // Written before the next tab looks (a store that hangs doesn't hold every other tab's boot)
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([this.persisted(), new Promise((resolve) => (timer = setTimeout(resolve, TAKE_OVER_WRITE_MS)))]);
    clearTimeout(timer);
  }

  /**
   * An older part of the same record (another closed tab's) into the newest:
   * what it lacks, and never its unsaved text. That goes to the box when the
   * newest has none, else it becomes a conflict copy: beside the box, or in
   * its place when the newest deletes it. (Text typed and then deleted in
   * one tab is one part, holding the delete only.)
   */
  private merge(e: Entry, older: Entry): void {
    if (e.kind === 'page' || older.kind === 'page') {
      if (e.kind === 'page' && older.kind === 'page') {
        e.title ??= older.title;
        e.pageDate ??= older.pageDate;
      }
      return;
    }
    const theirs = this.unsavedText(older);
    const was = older.geometry ?? older.place ?? (older.create ? geometryOf(older.create) : null);
    if (e.remove) {
      if (theirs) this.copyOf(older, theirs, was ?? SOMEWHERE);
      return;
    }
    const mine = e.doc ?? e.create?.doc ?? null;
    if (theirs && !(mine && docEqual(mine, theirs))) {
      if (!mine && !e.create) {
        e.doc = theirs;
        e.docBase = older.docBase;
        e.typedAt = older.typedAt ?? older.editedAt;
      } else {
        // Beside the box as the newest part has it, on top
        const box = e.geometry ?? e.place ?? (e.create ? geometryOf(e.create) : null) ?? was ?? SOMEWHERE;
        const width = box.width ?? autoMaxWidth(mine ?? theirs);
        this.copyOf(older, theirs, { ...conflictPlacement(box, width), width: box.width, z: box.z + 1 });
      }
    }
    if (!e.geometry && older.geometry && !e.create) {
      e.geometry = older.geometry;
      e.geomBase = older.geomBase;
      e.geomFrom = older.geomFrom;
    }
    e.keep ||= older.keep;
  }

  /** A conflict copy of a box's text, here: made like any box, its chip saying when the text was typed. */
  private copyOf(e: BoxRecord, doc: DocJSON, at: Geometry): Box {
    const body: BoxCreate = { id: ulid(), pageId: e.pageId, ...fromGeometry(at), doc, conflictOf: e.id };
    this.createBox(body);
    this.noteCopy(body.id, e.typedAt ?? e.editedAt);
    const now = new Date().toISOString();
    return { ...body, owner: '', createdAt: now, updatedAt: now, geomVersion: 0, docVersion: 0, conflictOf: e.id };
  }

  // ---- The writer ----

  private clearTimer(key: string): void {
    const timer = this.timers.get(key);
    if (timer) clearTimeout(timer);
    this.timers.delete(key);
  }

  private clearRetry(key: string): void {
    const retry = this.retries.get(key);
    if (retry?.timer) clearTimeout(retry.timer);
    this.retries.delete(key);
  }

  private settled(key: string): Promise<void> {
    if (!this.running.has(key)) return Promise.resolve();
    return new Promise((resolve) => {
      const list = this.waiters.get(key) ?? [];
      list.push(resolve);
      this.waiters.set(key, list);
    });
  }

  /** Start the writer unless it is going: it sends what is due, one write at a time. */
  private kick(key: string): void {
    if (this.running.has(key) || !this.entries.has(key)) return;
    this.running.add(key);
    this.touch();
    void this.write(key).finally(() => {
      this.running.delete(key);
      const waiting = this.waiters.get(key) ?? [];
      this.waiters.delete(key);
      for (const resolve of waiting) resolve();
      this.touch();
    });
  }

  /** The next write a box needs, if any is due now. */
  private next(key: string, e: BoxRecord): Step | null {
    if (e.remove) return 'delete';
    if (e.create) return e.refused || this.timers.has(key) ? null : 'create';
    if (e.keep) return 'keep';
    if (e.doc && !e.refused && !this.timers.has(key)) return 'doc';
    if (e.geometry) return 'geometry';
    return null;
  }

  private nextFor(key: string, e: Entry): Step | null {
    if (e.kind === 'page') return this.timers.has(key) ? null : 'page';
    return this.next(key, e);
  }

  private async write(key: string): Promise<void> {
    for (;;) {
      const e = this.entries.get(key);
      if (!e) return;
      const step = this.nextFor(key, e);
      if (!step) return;
      this.sending.set(key, step);
      let go: boolean;
      try {
        go = await this.send(key, e, step);
      } finally {
        this.sending.delete(key);
      }
      if (go) continue;
      // Its change was dropped (a restored backup) and a new one made since: that one goes now
      const now = this.entries.get(key);
      if (!now || now === e) return;
    }
  }

  /** One write; true to go on with the next. */
  private send(key: string, e: Entry, step: Step): Promise<boolean> {
    if (e.kind === 'page') return this.sendPage(key, e);
    switch (step) {
      case 'delete':
        return this.sendDelete(key, e);
      case 'create':
        return this.sendCreate(key, e);
      case 'keep':
        return this.sendKeep(key, e);
      case 'doc':
        return this.sendDoc(key, e);
      default:
        return this.sendGeometry(key, e);
    }
  }

  private async sendDelete(key: string, e: BoxRecord): Promise<boolean> {
    e.removeSent = true;
    this.changed(key);
    this.ownDeletes.set(e.id, (this.ownDeletes.get(e.id) ?? 0) + 1);
    try {
      await api.boxes.remove(e.id);
    } catch (error) {
      const left = (this.ownDeletes.get(e.id) ?? 1) - 1;
      if (left) this.ownDeletes.set(e.id, left);
      else this.ownDeletes.delete(e.id);
      if (!isStatus(error, 404)) {
        this.fail(key, error);
        return false;
      }
    }
    this.forgetCopy(e.id);
    if (this.entries.get(key) !== e) return false;
    this.succeeded(key);
    // What waited for it went with it
    e.remove = false;
    e.removeSent = false;
    e.onServer = 'no';
    e.doc = null;
    e.geometry = null;
    e.geomFrom = null;
    e.keep = false;
    e.refused = null;
    this.refusals.delete(e.id);
    this.after(key, e);
    return true;
  }

  private async sendCreate(key: string, e: BoxRecord): Promise<boolean> {
    // Changed while an earlier try was out: this one carries it
    if (e.doc || e.geometry) {
      e.create = { ...e.create!, ...(e.doc ? { doc: e.doc } : {}), ...(e.geometry ?? {}) };
      e.doc = null;
      e.geometry = null;
      e.geomFrom = null;
    }
    const body = e.create!;
    if (docTooLarge(body.doc)) {
      this.refuse(key, e, 'too_large');
      return false;
    }
    if (e.onServer === 'no') e.onServer = 'maybe';
    e.createSent = e.createSent === undefined || (e.createSent !== 'mixed' && docEqual(e.createSent, body.doc)) ? body.doc : 'mixed';
    this.echoes.delete(e.id);
    this.changed(key);
    let made: Box;
    try {
      made = await api.boxes.create(body);
    } catch (error) {
      if (this.entries.get(key) !== e) return false;
      const echo = this.echoes.get(e.id);
      this.echoes.delete(e.id);
      if (echo && mayPass(error)) {
        made = echo;
      } else if (error instanceof ApiError && error.code === 'id_in_use') {
        this.rekey(key, e);
        return false;
      } else if (isStatus(error, 404)) {
        this.gone(key, e);
        return false;
      } else if (error instanceof ApiError && !mayPass(error) && error.status !== 401) {
        this.unreachable = false;
        this.refuse(key, e, error.code === 'too_large' ? 'too_large' : 'invalid');
        return false;
      } else {
        this.fail(key, error);
        return false;
      }
    }
    if (this.entries.get(key) !== e) return false;
    this.created(key, e, body, made);
    return true;
  }

  /**
   * The box is on the server as `made`. Changes made here while the create
   * was out are built on what it sent. A server that already had the box
   * (an earlier try that landed, its answer lost) holds what that try sent:
   * while that part is untouched since, what is here goes on top of it; once
   * edited elsewhere, the server's text stays and the text from here becomes
   * a conflict copy (and the server's geometry is taken).
   */
  private created(key: string, e: BoxRecord, body: BoxCreate, made: Box): void {
    this.echoes.delete(e.id);
    this.succeeded(key);
    if (e.create === body) {
      e.create = null;
      delete e.createSent;
    }
    e.onServer = 'yes';
    e.refused = null;
    this.refusals.delete(e.id);
    this.each(e.pageId, (sink) => sink.built(e.id, made, { doc: made.docVersion, geom: made.geomVersion }));
    if (e.remove) {
      // Deleted here while the create was out: the delete goes next
      this.after(key, e);
      return;
    }
    if (!docEqual(made.doc, body.doc)) {
      if (made.docVersion === FIRST_VERSION) {
        e.doc ??= body.doc;
      } else {
        const local = e.doc ?? body.doc;
        if (!docEqual(local, made.doc)) this.copy(e, made, local);
        e.doc = null;
        this.clearTimer(key);
        this.each(e.pageId, (sink) => sink.adopt(made, { doc: true }));
      }
    }
    e.docBase = made.docVersion;
    const sent = geometryOf(body);
    if (!sameGeometry(geometryOf(made), sent) && made.geomVersion === FIRST_VERSION) {
      e.geometry ??= sent;
      e.geomFrom = geometryOf(made);
      e.geomBase = made.geomVersion;
      e.geomRetried = false;
    } else if (e.geometry) {
      e.geomFrom = sent;
      e.geomBase = made.geomVersion;
      if (!sameGeometry(geometryOf(made), sent)) this.staleGeometry(e, made);
    } else if (!sameGeometry(geometryOf(made), sent)) {
      this.each(e.pageId, (sink) => sink.adopt(made, { geometry: true }));
    }
    this.each(e.pageId, (sink) => sink.server(made));
    this.after(key, e);
  }

  private async sendKeep(key: string, e: BoxRecord): Promise<boolean> {
    let kept: Box;
    try {
      kept = await api.boxes.keep(e.id);
    } catch (error) {
      if (this.entries.get(key) !== e) return false;
      if (isStatus(error, 404)) return this.lost(key, e);
      if (error instanceof ApiError && !mayPass(error) && error.status !== 401) {
        // Refused for good: the mark comes back, and the snackbar says why it did
        e.keep = false;
        this.each(e.pageId, (sink) => sink.keepRefused?.(e.id));
        snackbar.show({ text: KEEP_FAILED });
        this.after(key, e);
        return true;
      }
      this.fail(key, error);
      return false;
    }
    if (this.entries.get(key) !== e) return false;
    this.succeeded(key);
    e.keep = false;
    this.forgetCopy(e.id);
    this.each(e.pageId, (sink) => sink.server(kept));
    this.after(key, e);
    return true;
  }

  private async sendDoc(key: string, e: BoxRecord): Promise<boolean> {
    const sent = e.doc!;
    if (docTooLarge(sent)) {
      this.refuse(key, e, 'too_large');
      return true;
    }
    let saved: Box;
    try {
      saved = await api.boxes.doc(e.id, { doc: sent, docVersion: e.docBase });
    } catch (error) {
      if (this.entries.get(key) !== e) return false;
      if (error instanceof ApiError && error.code === 'stale' && error.body.current) {
        this.succeeded(key);
        this.staleDoc(key, e, sent, error.body.current as Box);
        return true;
      }
      if (isStatus(error, 404)) return this.lost(key, e);
      if (error instanceof ApiError && !mayPass(error) && error.status !== 401) {
        // Refused (over the limit, or not a document it takes): kept, and the rest of the box goes on
        this.unreachable = false;
        this.refuse(key, e, error.code === 'too_large' ? 'too_large' : 'invalid');
        return true;
      }
      this.fail(key, error);
      return false;
    }
    if (this.entries.get(key) !== e) return false;
    this.succeeded(key);
    this.refusals.delete(e.id);
    this.docSaved(key, e, sent, saved);
    return true;
  }

  private docSaved(key: string, e: BoxRecord, sent: DocJSON, saved: Box): void {
    // Typed on since it went: that is built on this version now
    if (e.doc === sent) e.doc = null;
    e.docBase = saved.docVersion;
    this.each(e.pageId, (sink) => sink.built(e.id, saved, { doc: saved.docVersion }));
    this.each(e.pageId, (sink) => sink.server(saved));
    this.after(key, e);
  }

  /** A document write answered stale: the server's text shows in the box, the text from here becomes a conflict copy. */
  private staleDoc(key: string, e: BoxRecord, sent: DocJSON, current: Box): void {
    if (docEqual(current.doc, sent)) {
      // An earlier try of this very write landed (its answer was lost): no conflict
      this.docSaved(key, e, sent, current);
      return;
    }
    const local = e.doc ?? sent;
    if (!docEqual(local, current.doc)) this.copy(e, current, local);
    e.doc = null;
    e.docBase = current.docVersion;
    this.clearTimer(key);
    this.each(e.pageId, (sink) => sink.adopt(current, { doc: true }));
    this.after(key, e);
  }

  /** A conflict copy of a box: a new box beside it holding the text from here, made like any other. */
  private copy(e: BoxRecord, current: Box, doc: DocJSON): void {
    this.copyBox(current, doc, e.typedAt ?? e.editedAt);
  }

  /**
   * A conflict copy of `original` holding `doc`: a new box just right of it,
   * with `conflictOf` set, made like any other; its chip says `editedAt`
   * (when that was changed here). A diagram saved over a newer one goes on
   * this way too (the diagram editor).
   */
  copyBox(original: Box, doc: DocJSON, editedAt = Date.now()): Box {
    let placed: Geometry | null = null;
    this.each(original.pageId, (sink) => {
      placed ??= sink.placeCopy?.(original) ?? null;
    });
    const at: Geometry =
      placed ??
      fromGeometry({ ...conflictPlacement(original, original.width ?? autoMaxWidth(original.doc)), width: original.width, z: original.z + 1 });
    const body: BoxCreate = { id: ulid(), pageId: original.pageId, ...at, doc, conflictOf: original.id };
    this.createBox(body);
    this.noteCopy(body.id, editedAt);
    const now = new Date().toISOString();
    const box: Box = { ...body, owner: original.owner, createdAt: now, updatedAt: now, geomVersion: 0, docVersion: 0, conflictOf: original.id };
    this.each(original.pageId, (sink) => sink.added(box));
    return box;
  }

  private async sendGeometry(key: string, e: BoxRecord): Promise<boolean> {
    const want = e.geometry!;
    // Back where it was built on: nothing of this page's to send
    if (e.geomFrom && sameGeometry(want, e.geomFrom)) {
      e.geometry = null;
      e.geomFrom = null;
      this.each(e.pageId, (sink) => sink.built(e.id, null, {}));
      this.after(key, e);
      return true;
    }
    let saved: Box;
    try {
      saved = await api.boxes.geometry(e.id, { ...want, geomVersion: e.geomBase });
    } catch (error) {
      if (this.entries.get(key) !== e) return false;
      if (error instanceof ApiError && error.code === 'stale' && error.body.current) {
        this.succeeded(key);
        this.staleGeometry(e, error.body.current as Box);
        this.after(key, e);
        return true;
      }
      if (isStatus(error, 404)) return this.lost(key, e);
      if (error instanceof ApiError && !mayPass(error) && error.status !== 401) {
        e.geometry = null;
        e.geomFrom = null;
        this.say(SAVE_FAILED);
        this.after(key, e);
        return true;
      }
      this.fail(key, error);
      return false;
    }
    if (this.entries.get(key) !== e) return false;
    this.succeeded(key);
    if (e.geometry === want) {
      e.geometry = null;
      e.geomFrom = null;
    } else {
      e.geomFrom = want;
    }
    e.geomBase = saved.geomVersion;
    e.geomRetried = false;
    this.each(e.pageId, (sink) => sink.built(e.id, saved, { geom: saved.geomVersion }));
    this.each(e.pageId, (sink) => sink.server(saved));
    this.after(key, e);
    return true;
  }

  /**
   * Geometry answered stale: the server's copy wins. The fields changed here
   * go again on top of it only when the server's are still as this change
   * found them (another tab changed something else), and once only.
   */
  private staleGeometry(e: BoxRecord, current: Box): void {
    const latest = e.geometry!;
    const from = e.geomFrom;
    const mine = GEOMETRY_KEYS.filter((k) => !from || from[k] !== latest[k]);
    const untouched = !!from && mine.every((k) => current[k] === from[k]);
    if (mine.length && untouched && !e.geomRetried) {
      const merged = geometryOf(current);
      for (const k of mine) (merged as Record<string, unknown>)[k] = latest[k];
      e.geometry = merged;
      e.geomBase = current.geomVersion;
      e.geomFrom = geometryOf(current);
      e.geomRetried = true;
      this.each(e.pageId, (sink) => sink.built(e.id, current, { geom: current.geomVersion }, merged));
      this.each(e.pageId, (sink) => sink.server(current));
      return;
    }
    e.geometry = null;
    e.geomFrom = null;
    e.geomRetried = false;
    e.geomBase = current.geomVersion;
    this.each(e.pageId, (sink) => sink.adopt(current, { geometry: true }));
  }

  private async sendPage(key: string, e: PageRecord): Promise<boolean> {
    const sent = { title: e.title, pageDate: e.pageDate };
    const body: { version: number; title?: string; pageDate?: string } = { version: e.version };
    if (sent.title !== undefined) body.title = sent.title;
    if (sent.pageDate !== undefined) body.pageDate = sent.pageDate;
    let saved: Page;
    try {
      saved = await api.pages.patch(e.id, body);
    } catch (error) {
      if (this.entries.get(key) !== e) return false;
      if (error instanceof ApiError && error.code === 'stale' && error.body.current) {
        this.succeeded(key);
        return this.stalePage(key, e, sent, error.body.current as Page);
      }
      if (error instanceof ApiError && !mayPass(error) && error.status !== 401) {
        this.say(pageFailed(sent));
        this.finish(key);
        return false;
      }
      this.fail(key, error);
      return false;
    }
    if (this.entries.get(key) !== e) return false;
    this.succeeded(key);
    this.pages.accept(saved);
    // What changed again while this write was out goes next
    if (e.title === sent.title) delete e.title;
    if (e.pageDate === sent.pageDate) delete e.pageDate;
    if (e.title === undefined && e.pageDate === undefined) {
      this.finish(key);
      return false;
    }
    this.rebase(e, saved);
    this.shown(e);
    this.changed(key);
    return true;
  }

  /**
   * A title or date write answered stale. A field changed elsewhere since
   * (the server's differs from what it was here) is theirs: the server's
   * copy wins (§7.8). One that is still as it was (only something else
   * changed: a move, Trash and back) goes again on the server's version.
   */
  private stalePage(key: string, e: PageRecord, sent: { title?: string; pageDate?: string }, current: Page): boolean {
    const settle = (mine: string | undefined, base: string | undefined, theirs: string, went: string | undefined) => {
      if (mine === undefined) return undefined;
      // An earlier try of this very value landed: nothing more to send for it
      if (theirs === went && mine === went) return undefined;
      return theirs === base || theirs === went ? mine : undefined;
    };
    e.title = settle(e.title, e.baseTitle, current.title, sent.title);
    e.pageDate = settle(e.pageDate, e.baseDate, current.pageDate, sent.pageDate);
    if (e.title === undefined) delete e.title;
    if (e.pageDate === undefined) delete e.pageDate;
    this.pages.accept(current);
    if ((e.title === undefined && e.pageDate === undefined) || current.version <= e.version) {
      this.finish(key);
      return false;
    }
    this.rebase(e, current);
    this.shown(e);
    this.changed(key);
    return true;
  }

  /** What is still to send is now built on this copy of the page. */
  private rebase(e: PageRecord, page: Page): void {
    e.version = page.version;
    e.baseTitle = page.title;
    e.baseDate = page.pageDate;
  }

  // ---- Outcomes ----

  private succeeded(key: string): void {
    this.unreachable = false;
    this.clearRetry(key);
    this.failing.delete(key);
    if (!this.failing.size) this.told = false;
  }

  /** Nothing left to send for it: forgotten here and in the store; else kept as it is now. */
  private after(key: string, e: BoxRecord): void {
    if (!e.remove && !e.create && !e.keep && !e.doc && !e.geometry) this.finish(key);
    else this.changed(key);
  }

  private finish(key: string): void {
    const e = this.entries.get(key);
    this.entries.delete(key);
    this.clearTimer(key);
    this.clearRetry(key);
    this.failing.delete(key);
    if (!this.failing.size) this.told = false;
    if (e?.kind === 'page') {
      this.titles.delete(e.id);
      this.dates.delete(e.id);
    } else if (e) this.refusals.delete(e.id);
    this.changed(key);
  }

  /** The box can't be made (its page is gone from the server): forgotten, and its page lets go of it. */
  private gone(key: string, e: BoxRecord): false {
    this.succeeded(key);
    this.finish(key);
    this.each(e.pageId, (sink) => sink.deleted(e.id));
    return false;
  }

  /** Text typed here the server never had, if any (what the server may have had, or nothing, is not that). */
  private unsavedText(e: BoxRecord): DocJSON | null {
    if (e.remove) return null;
    if (e.doc) return e.doc;
    if (!e.create) return null;
    const sent = e.createSent;
    return sent && sent !== 'mixed' && docEqual(sent, e.create.doc) ? null : e.create.doc;
  }

  /**
   * The box was deleted elsewhere. Whatever waits here for it goes; text
   * typed here the server never had stays, as a conflict copy: a new box
   * where it was, `conflictOf` the box deleted (§7.8: box text is never
   * discarded). A box with nothing unsaved stays deleted.
   */
  private lost(key: string, e: BoxRecord): false {
    const text = this.unsavedText(e);
    const at = e.geometry ?? e.place ?? (e.create ? geometryOf(e.create) : SOMEWHERE);
    this.succeeded(key);
    this.finish(key);
    if (!text) {
      this.each(null, (sink) => sink.deleted(e.id));
      return false;
    }
    const copy = this.copyOf(e, text, at);
    this.each(e.pageId, (sink) => sink.replaced(e.id, copy));
    return false;
  }

  /** The document or the create is refused (by the server, or over the limit here): kept and marked, sent again once it changes. */
  private refuse(key: string, e: BoxRecord, why: Refusal): void {
    this.clearRetry(key);
    this.failing.delete(key);
    if (!this.failing.size) this.told = false;
    e.refused = why;
    this.refusals.set(e.id, why);
    this.say(why === 'too_large' ? TOO_LARGE : REFUSED);
    this.changed(key);
  }

  /** Said unless it is on screen already. */
  private say(text: string): void {
    if (snackbar.message !== text) snackbar.show({ text });
  }

  /**
   * A write that failed. One that may pass goes again after a pause (and when
   * the server is back); the server's own error is said once while writes
   * keep failing (offline shows in the status instead). A 401 waits for the
   * sign-in and the stream that follows it.
   */
  private fail(key: string, error: unknown): void {
    // Forgotten meanwhile (deleted elsewhere): nothing to try again, and nothing to say
    if (!this.entries.has(key) || isStatus(error, 401)) return;
    if (!(error instanceof ApiError)) this.unreachable = true;
    this.failing.add(key);
    this.later(key);
    if (error instanceof ApiError && !this.told) {
      this.told = true;
      const e = this.entries.get(key);
      this.say(e?.kind === 'page' ? pageFailed(e) : SAVE_FAILED);
    }
  }

  private later(key: string): void {
    if (!this.entries.has(key)) return;
    const retry = this.retries.get(key) ?? { attempt: 0, timer: null };
    if (retry.timer) return;
    const wait = RETRY_MS[Math.min(retry.attempt, RETRY_MS.length - 1)];
    retry.attempt++;
    retry.timer = setTimeout(() => {
      retry.timer = null;
      this.kick(key);
    }, wait);
    this.retries.set(key, retry);
  }

  /** The id is some other page's box (it can only be a clash): the box takes a new one and is made again. */
  private rekey(key: string, e: BoxRecord): void {
    const from = e.id;
    const fresh = ulid();
    this.entries.delete(key);
    this.clearRetry(key);
    this.changed(key);
    e.id = fresh;
    e.create = { ...e.create!, id: fresh };
    e.onServer = 'no';
    delete e.createSent;
    const next = boxKey(fresh);
    this.entries.set(next, e);
    this.changed(next);
    this.each(e.pageId, (sink) => sink.rekeyed(from, fresh));
    this.kick(next);
  }

  // ---- Keeping ----

  private changed(key: string): void {
    this.persist(key);
    this.touch();
  }

  /** Write the entry as it is now to the store (or forget it there); one write per key at a time, the newest last. */
  private persist(key: string): void {
    if (this.persisting.has(key)) {
      this.persistAgain.add(key);
      return;
    }
    const run = (async () => {
      const store = await this.store();
      do {
        this.persistAgain.delete(key);
        const e = this.entries.get(key);
        const taken = this.claims.get(key) ?? [];
        try {
          // This tab's part only (and the closed tabs' parts it took over)
          if (e) {
            const record: Entry = { ...plain(e), tab: this.tab };
            await store.put(this.tab, record, taken);
          } else await store.delete(key, [this.tab, ...taken]);
          if (this.claims.get(key) === taken) this.claims.delete(key);
        } catch {
          // The store can't keep it (full, or gone): say changes only last while the tab is open
          this.persistent = false;
        }
      } while (this.persistAgain.has(key));
      this.persisting.delete(key);
    })();
    this.persisting.set(key, run);
  }

  /**
   * The tab is going (or hidden, and may be closed without notice): each
   * change still waiting for the write before it to finish is handed to the
   * store now, in this task, rather than when that write answers, which may
   * be too late. The store does its writes in the order given, so this one
   * still lands after the one before it.
   */
  keepNow(): void {
    const store = this.opened;
    if (!store) return;
    for (const key of [...this.persistAgain]) {
      this.persistAgain.delete(key);
      const e = this.entries.get(key);
      const taken = this.claims.get(key) ?? [];
      const record: Entry | null = e ? { ...plain(e), tab: this.tab } : null;
      const write = record ? store.put(this.tab, record, taken) : store.delete(key, [this.tab, ...taken]);
      const done: Promise<void> = write
        .catch(() => {
          this.persistent = false;
        })
        .finally(() => this.handedOver.delete(done));
      this.handedOver.add(done);
    }
  }

  /** Every store write so far has finished. */
  async persisted(): Promise<void> {
    while (this.persisting.size || this.handedOver.size) await Promise.all([...this.persisting.values(), ...this.handedOver]);
  }

  private touch(): void {
    let n = 0;
    for (const [key, e] of this.entries) {
      if (this.running.has(key) || this.timers.has(key) || this.retries.get(key)?.timer || this.nextFor(key, e)) n++;
    }
    if (n !== this.busy) this.busy = n;
  }
}

/** Leaving would lose changes: only when they can't outlive the tab and something isn't saved yet. */
export function warnOnLeave(s: Saver): boolean {
  return !s.persistent && s.hasAnyPending();
}

/** The app's one saver. */
export const saver = new Saver();
