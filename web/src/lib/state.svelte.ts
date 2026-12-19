/**
 * The app's state: the notebook tree (notebooks, sections, pages) and the
 * settings from the server, kept current by its events, and which notebook,
 * section and page are open.
 *
 * - `boot()` loads a bootstrap. Events heard while it is out are applied at
 *   once and again over its snapshot when it lands, so nothing that happened
 *   after the snapshot was taken is lost or undone by it. A boot that answers
 *   after a newer one has loaded, or after a reset or sign-out, is dropped.
 * - `resync()` boots, and while that fails (short of a 401, which ends the
 *   session) tries again with a growing backoff; the save status says
 *   Offline meanwhile. The event stream calls it on every open (lib/live.ts),
 *   and a `reset` event (a backup restored) calls it too. `wake()` (the
 *   network back, the tab shown) tries a waiting retry at once, from the
 *   first pause again.
 * - `applyEvent()` applies one server event. An upsert of a row with
 *   `deletedAt` set means it went to Trash: the row leaves the tree with
 *   everything under it (a page's subpages, a section's pages, a notebook's
 *   sections). Box and diagram events only reach the `onEvent` listeners
 *   (the open page keeps its own boxes).
 * - The open page gone to Trash from another tab or device (itself, or what
 *   holds it) stays open as `openTrashed`, with its banner, until it is
 *   restored, emptied from Trash or left; one this tab puts in Trash
 *   (`markLeaving()` while the request is out) is left as usual.
 * - `resolve(route)` says what a route opens: the page it names, or else its
 *   section's last opened page or first page, or else the first notebook's
 *   first section.
 * - `patchSettings(change)` (Settings saves as you go) shows a change at once
 *   and sends it as a PATCH, one at a time in the order made; a settings
 *   event or a bootstrap meanwhile becomes the base under the waiting changes.
 */

import { SvelteMap } from 'svelte/reactivity';
import { DEFAULT_SETTINGS, type Bootstrap, type Id, type Notebook, type Page, type Section, type ServerEvent, type Settings } from '@daedalus/shared';
import { api, ApiError } from './api.ts';
import type { Route } from './router.svelte.ts';
import { mergeSettings, type SettingsChange } from './settings.ts';

/** What is open: null where nothing is (an empty notebook or section, or no notebooks at all). */
export interface Current {
  notebookId: Id | null;
  sectionId: Id | null;
  pageId: Id | null;
}

type Row = Notebook | Section | Page;

/** Rows in their stored order: by position (plain string order, as fractional indexing keys sort), then id. */
function byPosition<T extends Row>(a: T, b: T): number {
  if (a.position !== b.position) return a.position < b.position ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

const NOTHING: Current = { notebookId: null, sectionId: null, pageId: null };

/** The first wait before a failed bootstrap is tried again, and the longest. */
const RETRY_MS = 1000;
const RETRY_MAX_MS = 30_000;

export class AppState {
  /** A bootstrap has been loaded. */
  booted = $state(false);
  version = $state('');
  drawioVersion = $state('');
  /** Server time minus this browser's time when the bootstrap came, in ms. */
  clockOffset = $state(0);
  /** Whether a passcode is set, and whether the server listens beyond this machine (HOST not loopback) without one. */
  auth = $state<Bootstrap['auth']>({ required: false, exposedWithoutPasscode: false });
  settings = $state<Settings>(structuredClone(DEFAULT_SETTINGS));

  notebooks = new SvelteMap<Id, Notebook>();
  sections = new SvelteMap<Id, Section>();
  pages = new SvelteMap<Id, Page>();

  current = $state<Current>({ ...NOTHING });

  /** Saves on their way to the server (the top bar's save status says Saving…). */
  saving = $state(0);
  /** The event stream is open. */
  connected = $state(false);
  /** The newest bootstrap failed and another try is coming; `syncError` says why. */
  failing = $state(false);
  syncError = $state<unknown>(null);
  /** The server can be reached and the tree is in step with it; Offline otherwise. */
  online = $derived(this.connected && !this.failing);

  /** The open page, gone to Trash elsewhere: still open (see the top of this file). */
  openTrashed = $state<Page | null>(null);

  /** The notebooks in order. */
  notebookList = $derived([...this.notebooks.values()].sort(byPosition));

  private listeners = new Set<(event: ServerEvent) => void>();
  /** Boots asked for, the newest that loaded, and the newest a reset or sign-out made out of date. */
  private boots = 0;
  private loadedBoot = 0;
  private floor = 0;
  /** Each boot still out, with the events heard since it asked: replayed over its snapshot. */
  private heard = new Map<number, ServerEvent[]>();
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private retryMs = RETRY_MS;
  /** The held page's notebook (its route, and a notebook emptied from Trash). */
  private trashedNotebook: Id | null = null;
  /** Rows this tab is putting in Trash: the open page under them isn't held. */
  private leaving = new Set<Id>();

  /** A notebook's sections, in order. */
  sectionsOf(notebookId: Id | null): Section[] {
    if (!notebookId) return [];
    return [...this.sections.values()].filter((s) => s.notebookId === notebookId).sort(byPosition);
  }

  /** Every page of a section (subpages too, each with its parentPageId), in order. */
  pagesOf(sectionId: Id | null): Page[] {
    if (!sectionId) return [];
    return [...this.pages.values()].filter((p) => p.sectionId === sectionId).sort(byPosition);
  }

  /** Replace everything with a bootstrap. */
  load(bootstrap: Bootstrap): void {
    this.version = bootstrap.version;
    this.drawioVersion = bootstrap.drawioVersion;
    this.clockOffset = Date.parse(bootstrap.serverTime) - Date.now() || 0;
    this.auth = bootstrap.auth;
    this.takeSettings(bootstrap.settings);
    fill(this.notebooks, bootstrap.notebooks.filter((n) => !n.deletedAt));
    fill(this.sections, bootstrap.sections.filter((s) => !s.deletedAt));
    fill(this.pages, bootstrap.pages.filter((p) => !p.deletedAt));
    const held = this.openTrashed && bootstrap.pages.find((p) => p.id === this.openTrashed?.id);
    if (held?.deletedAt) this.openTrashed = held;
    this.letGoIfLive();
    this.booted = true;
  }

  /**
   * Fetch a bootstrap and load it, then apply again every event heard while
   * it was out (each keeps to the version rules, so a row the snapshot has
   * newer stays). Rejects as the call does (a 401 has already ended the
   * session). Dropped when a newer boot has loaded meanwhile, or a reset or
   * sign-out came after it asked.
   */
  async boot(): Promise<void> {
    const mine = ++this.boots;
    const heard: ServerEvent[] = [];
    this.heard.set(mine, heard);
    let bootstrap: Bootstrap;
    try {
      bootstrap = await api.bootstrap();
    } finally {
      this.heard.delete(mine);
    }
    if (mine <= this.loadedBoot || mine <= this.floor) return;
    this.loadedBoot = mine;
    this.load(bootstrap);
    for (const event of heard) this.applyToTree(event);
    this.failing = false;
    this.syncError = null;
    this.retryMs = RETRY_MS;
  }

  /** Bring the tree in step with the server, trying again while that fails (see the top of this file). */
  resync(): void {
    this.stopRetry();
    const mine = this.boots + 1;
    this.boot().catch((error: unknown) => {
      // A newer boot decides; a 401 has put up Login
      if (mine !== this.boots || (error instanceof ApiError && error.status === 401)) return;
      this.failing = true;
      this.syncError = error;
      this.retryTimer = setTimeout(() => {
        this.retryTimer = null;
        // A closed stream boots again when it opens
        if (this.connected) this.resync();
      }, this.retryMs);
      this.retryMs = Math.min(this.retryMs * 1.5, RETRY_MAX_MS);
    });
  }

  /** A retry is waiting: try now, and from the first pause again (lib/wake.ts says when). */
  wake(): void {
    if (!this.retryTimer) return;
    this.stopRetry();
    this.retryMs = RETRY_MS;
    if (this.connected) this.resync();
  }

  /** Signed out: forget the tree, and drop any bootstrap still out and any retry. */
  unload(): void {
    this.stopRetry();
    this.floor = ++this.boots;
    this.notebooks.clear();
    this.sections.clear();
    this.pages.clear();
    this.current = { ...NOTHING };
    this.openTrashed = null;
    this.leaving.clear();
    this.booted = false;
    this.connected = false;
    this.failing = false;
    this.syncError = null;
    this.retryMs = RETRY_MS;
  }

  private stopRetry(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  /**
   * A row a write of this tab's answered with (or a stale write's `current`),
   * taken into the tree at once, ahead of its event; the same version rules
   * apply (an older copy changes nothing, one with `deletedAt` leaves the tree).
   */
  accept(entity: 'notebook' | 'section' | 'page', row: Notebook | Section | Page): void {
    const event: ServerEvent = { type: 'upsert', entity, data: row };
    this.applyToTree(event);
    this.heldHears(event);
  }

  /** Hear every server event (after the tree has taken it); returns the function that stops. */
  onEvent(listener: (event: ServerEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  applyEvent(event: ServerEvent): void {
    for (const list of this.heard.values()) list.push(event);
    if (event.type === 'reset') {
      // Everything changed (a backup restored): no snapshot asked for before now may load
      this.floor = this.boots;
      this.resync();
    } else {
      const id = this.current.pageId;
      const open = id ? this.pages.get(id) : undefined;
      const holders = open ? this.holders(open) : [];
      const notebookId = open ? (this.sections.get(open.sectionId)?.notebookId ?? null) : null;
      this.applyToTree(event);
      if (open && !this.pages.has(open.id) && event.type === 'upsert' && (event.data as Row).deletedAt) {
        if (!holders.some((h) => this.leaving.has(h))) {
          const own = event.entity === 'page' && (event.data as Page).id === open.id;
          this.openTrashed = own ? (event.data as Page) : { ...open, deletedAt: (event.data as Row).deletedAt };
          this.trashedNotebook = notebookId;
        }
      } else {
        this.heldHears(event);
      }
    }
    for (const listener of this.listeners) listener(event);
  }

  /** Put in Trash from this tab: the open page under it is left, not held. */
  markLeaving(id: Id): void {
    this.leaving.add(id);
  }

  unmark(id: Id): void {
    this.leaving.delete(id);
  }

  /** The held page was left (another page opened). */
  dropTrashed(): void {
    this.openTrashed = null;
  }

  /** A page and what holds it: the pages above it, its section and notebook. */
  private holders(page: Page): Id[] {
    const ids = [page.id];
    for (let up = page.parentPageId; up && !ids.includes(up); up = this.pages.get(up)?.parentPageId ?? null) ids.push(up);
    ids.push(page.sectionId);
    const notebookId = this.sections.get(page.sectionId)?.notebookId;
    if (notebookId) ids.push(notebookId);
    return ids;
  }

  /** The held page hears an event: its newer trashed row, or restored or emptied from Trash (let go). */
  private heldHears(event: ServerEvent): void {
    const held = this.openTrashed;
    if (!held) return;
    if (event.type === 'upsert' && event.entity === 'page' && (event.data as Page).id === held.id) {
      const row = event.data as Page;
      if (row.deletedAt && row.version >= held.version) this.openTrashed = row;
    } else if (event.type === 'delete' && (event.id === held.id || event.id === held.sectionId || event.id === this.trashedNotebook)) {
      this.openTrashed = null;
    }
    this.letGoIfLive();
  }

  private letGoIfLive(): void {
    if (this.openTrashed && this.pages.has(this.openTrashed.id)) this.openTrashed = null;
  }

  /** An event's change to the tree (and settings); boxes and diagrams leave it as it is. */
  private applyToTree(event: ServerEvent): void {
    switch (event.type) {
      case 'upsert':
        if (event.entity === 'notebook') this.upsert(this.notebooks, event.data as Notebook, (id) => this.removeNotebook(id));
        else if (event.entity === 'section') this.upsert(this.sections, event.data as Section, (id) => this.removeSection(id));
        else if (event.entity === 'page') this.upsert(this.pages, event.data as Page, (id) => this.removePage(id));
        break;
      case 'delete':
        if (event.entity === 'notebook') this.removeNotebook(event.id);
        else if (event.entity === 'section') this.removeSection(event.id);
        else if (event.entity === 'page') this.removePage(event.id);
        break;
      case 'settings':
        this.takeSettings(event.data);
        break;
    }
  }

  /** A row from the server, unless this copy is older than the one here: into Trash (out of the tree), or added or replaced. */
  private upsert<T extends Row>(map: SvelteMap<Id, T>, row: T, remove: (id: Id) => void): void {
    const known = map.get(row.id);
    if (known && known.version > row.version) return;
    if (row.deletedAt) remove(row.id);
    else map.set(row.id, row);
  }

  private removeNotebook(id: Id): void {
    this.notebooks.delete(id);
    for (const s of [...this.sections.values()]) if (s.notebookId === id) this.removeSection(s.id);
  }

  private removeSection(id: Id): void {
    this.sections.delete(id);
    for (const p of [...this.pages.values()]) if (p.sectionId === id) this.pages.delete(p.id);
  }

  /** A page and every subpage under it. */
  private removePage(id: Id): void {
    const gone = new Set([id]);
    for (let grew = true; grew; ) {
      grew = false;
      for (const p of this.pages.values()) {
        if (p.parentPageId && gone.has(p.parentPageId) && !gone.has(p.id)) {
          gone.add(p.id);
          grew = true;
        }
      }
    }
    for (const pageId of gone) this.pages.delete(pageId);
  }

  /**
   * What a route opens. A page that exists opens with its own section and
   * notebook (the address may be out of date). Otherwise the route's section,
   * else its notebook's first section, else the first notebook's; a section
   * opens at the page last opened there (`lastPageBySection`) or its first
   * top-level page, or with none when it is empty. The Trash view opens
   * nothing.
   */
  resolve(route: Route, lastPageBySection: Record<Id, Id> = {}): Current {
    // The Trash view has the sheet to itself: nothing is open
    if (route.name === 'trash') return { ...NOTHING };
    const held = this.openTrashed;
    if (route.name === 'page' && held?.id === route.pageId) {
      return { notebookId: this.trashedNotebook ?? route.notebookId, sectionId: held.sectionId, pageId: held.id };
    }
    if (route.name === 'page') {
      const page = this.pages.get(route.pageId);
      const section = page && this.sections.get(page.sectionId);
      if (page && section && this.notebooks.has(section.notebookId)) {
        return { notebookId: section.notebookId, sectionId: section.id, pageId: page.id };
      }
    }
    if (route.name === 'page' || route.name === 'section') {
      const section = this.sections.get(route.sectionId);
      if (section && this.notebooks.has(section.notebookId)) return this.openSection(section, lastPageBySection);
    }
    let notebook = route.name === 'home' ? undefined : this.notebooks.get(route.notebookId);
    notebook ??= this.notebookList[0];
    if (!notebook) return { ...NOTHING };
    const section = this.sectionsOf(notebook.id)[0];
    if (!section) return { notebookId: notebook.id, sectionId: null, pageId: null };
    return this.openSection(section, lastPageBySection);
  }

  private openSection(section: Section, lastPageBySection: Record<Id, Id>): Current {
    const remembered = this.pages.get(lastPageBySection[section.id] ?? '');
    const page = remembered?.sectionId === section.id ? remembered : this.pagesOf(section.id).find((p) => !p.parentPageId);
    return { notebookId: section.notebookId, sectionId: section.id, pageId: page?.id ?? null };
  }

  // ---- Settings ----

  /** The settings changes the server hasn't answered yet, sent one at a time, on its last copy. */
  private settingsQueue: { change: SettingsChange; done: (ok: boolean) => void; fail: (error: unknown) => void }[] = [];
  private settingsBase: Settings | null = null;

  /** The server's copy (a bootstrap, an event): under the changes still on their way, if any. */
  private takeSettings(settings: Settings): void {
    if (this.settingsQueue.length) {
      this.settingsBase = settings;
      this.showSettings();
    } else {
      this.settings = settings;
    }
  }

  /** The server's last copy with the waiting changes on top, on screen. */
  private showSettings(): void {
    if (!this.settingsBase) return;
    this.settings = this.settingsQueue.reduce((shown, { change }) => mergeSettings(shown, change), this.settingsBase);
  }

  /**
   * A change to the settings: shown at once, then sent as a PATCH, one at a
   * time, so they land in the order made. Resolves true once saved; a refusal
   * takes the change back off and rejects.
   */
  patchSettings(change: SettingsChange): Promise<boolean> {
    if (!this.settingsQueue.length) this.settingsBase = $state.snapshot(this.settings) as Settings;
    const done = new Promise<boolean>((resolve, reject) => {
      this.settingsQueue.push({ change, done: resolve, fail: reject });
    });
    this.showSettings();
    if (this.settingsQueue.length === 1) void this.sendSettings();
    return done;
  }

  private async sendSettings(): Promise<void> {
    while (this.settingsQueue.length) {
      const { change, done, fail } = this.settingsQueue[0];
      let failure: unknown = null;
      try {
        this.settingsBase = await this.track(api.settings.patch(change));
      } catch (error) {
        failure = error ?? new Error('Request failed');
      }
      this.settingsQueue.shift();
      this.showSettings();
      if (failure) fail(failure);
      else done(true);
    }
    this.settingsBase = null;
  }

  /** Count a save while it is on its way (the top bar says Saving…); resolves and rejects as it does. */
  async track<T>(save: Promise<T>): Promise<T> {
    this.saving++;
    try {
      return await save;
    } finally {
      this.saving--;
    }
  }
}

function fill<T extends Row>(map: SvelteMap<Id, T>, rows: T[]): void {
  map.clear();
  for (const row of rows) map.set(row.id, row);
}

/** The app's one state. */
export const app = new AppState();
