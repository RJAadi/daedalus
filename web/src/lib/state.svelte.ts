/**
 * The app's state: the notebook tree (notebooks, sections, pages) and the
 * settings from the server, kept current by its events, and which notebook,
 * section and page are open.
 *
 * - `boot()` loads a bootstrap; a `reset` event (a backup restored) boots
 *   again, and a newer boot always wins over an older one still answering.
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
import { api } from './api.ts';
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

  /** Saves on their way to the server, and whether it can be reached (the top bar's save status). */
  saving = $state(0);
  online = $state(true);

  /** The notebooks in order. */
  notebookList = $derived([...this.notebooks.values()].sort(byPosition));

  private listeners = new Set<(event: ServerEvent) => void>();
  private boots = 0;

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
   * Fetch a bootstrap and load it. Rejects as the call does (a 401 has
   * already ended the session); an older boot that answers after a newer one
   * is dropped.
   */
  async boot(): Promise<void> {
    const mine = ++this.boots;
    const bootstrap = await api.bootstrap();
    if (mine === this.boots) this.load(bootstrap);
  }

  /** Hear every server event (after the tree has taken it); returns the function that stops. */
  onEvent(listener: (event: ServerEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  applyEvent(event: ServerEvent): void {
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
      case 'reset':
        // Signed out or unreachable: Login is up, or the event stream tries again and reconnects with a boot
        this.boot().catch(() => {});
        break;
    }
    for (const listener of this.listeners) listener(event);
  }

  /** A row from the server: into Trash (out of the tree), or added or replaced unless this copy is older. */
  private upsert<T extends Row>(map: SvelteMap<Id, T>, row: T, remove: (id: Id) => void): void {
    if (row.deletedAt) {
      remove(row.id);
      return;
    }
    const known = map.get(row.id);
    if (known && known.version > row.version) return;
    map.set(row.id, row);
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
