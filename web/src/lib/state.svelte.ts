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
 *   and a `reset` event (a backup restored) calls it too.
 * - `applyEvent()` applies one server event. An upsert of a row with
 *   `deletedAt` set means it went to Trash: the row leaves the tree with
 *   everything under it (a page's subpages, a section's pages, a notebook's
 *   sections). Box and diagram events only reach the `onEvent` listeners
 *   (the open page keeps its own boxes).
 * - `resolve(route)` says what a route opens: the page it names, or else its
 *   section's last opened page or first page, or else the first notebook's
 *   first section.
 */

import { SvelteMap } from 'svelte/reactivity';
import { DEFAULT_SETTINGS, type Bootstrap, type Id, type Notebook, type Page, type Section, type ServerEvent, type Settings } from '@daedalus/shared';
import { api, ApiError } from './api.ts';
import type { Route } from './router.svelte.ts';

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
  /** Whether a passcode is set, and whether the server is reachable from other devices without one. */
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
    this.settings = bootstrap.settings;
    fill(this.notebooks, bootstrap.notebooks.filter((n) => !n.deletedAt));
    fill(this.sections, bootstrap.sections.filter((s) => !s.deletedAt));
    fill(this.pages, bootstrap.pages.filter((p) => !p.deletedAt));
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

  /** Signed out: forget the tree, and drop any bootstrap still out and any retry. */
  unload(): void {
    this.stopRetry();
    this.floor = ++this.boots;
    this.notebooks.clear();
    this.sections.clear();
    this.pages.clear();
    this.current = { ...NOTHING };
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
    this.applyToTree({ type: 'upsert', entity, data: row });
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
      this.applyToTree(event);
    }
    for (const listener of this.listeners) listener(event);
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
        this.settings = event.data;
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
   * top-level page, or with none when it is empty.
   */
  resolve(route: Route, lastPageBySection: Record<Id, Id> = {}): Current {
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
