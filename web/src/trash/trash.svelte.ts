/**
 * Trash, kept live: the entries (the notebooks, sections and pages the user
 * deleted, newest first) as GET /api/trash lists them, for the Trash view and
 * the count beside Trash in the notebook drawer. Loaded each time the app
 * goes live (the stream opens), and again, once for a burst, whenever an
 * event changes what is in Trash: something going to Trash or deleted for
 * good, something in the list coming back, a notebook or section renamed (a
 * row's location line), a backup restored.
 *
 * Restore, Delete forever and Empty Trash act on it; the last two ask first.
 * A row leaves the list as soon as its request succeeds, ahead of the events.
 */

import type { ServerEvent, TrashEntry } from '@daedalus/shared';
import { api, ApiError } from '../lib/api.ts';
import { router } from '../lib/router.svelte.ts';
import type { AppState } from '../lib/state.svelte.ts';
import { count } from '../lib/words.ts';
import { confirm } from '../ui/confirm.svelte.ts';
import { snackbar } from '../ui/snackbar.svelte.ts';
import { nameOf } from './words.ts';

/** How long a burst of events has to rest before the list loads again. */
const REFRESH_MS = 150;

const TREE = new Set(['notebook', 'section', 'page']);

export class TrashStore {
  /** Null until the first load. */
  entries = $state<TrashEntry[] | null>(null);
  /** The newest load failed (the view offers Retry). */
  failed = $state(false);

  private asked = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;

  get count(): number {
    return this.entries?.length ?? 0;
  }

  async load(): Promise<void> {
    const mine = ++this.asked;
    try {
      const list = await api.trash.list();
      if (mine !== this.asked) return;
      this.entries = list;
      this.failed = false;
    } catch {
      if (mine === this.asked) this.failed = true;
    }
  }

  /** Load again once events rest. */
  refresh(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.load();
    }, REFRESH_MS);
  }

  /** Whether an event changes what Trash lists. */
  changedBy(event: ServerEvent): boolean {
    if (event.type === 'reset') return true;
    if (event.type === 'settings') return false;
    if (!TREE.has(event.entity)) return false;
    if (event.type === 'delete') return true;
    const row = event.data as { id: string; deletedAt: string | null };
    return event.entity !== 'page' || !!row.deletedAt || !!this.entries?.some((e) => e.id === row.id);
  }

  /** Keep the list live for `app` until the returned function is called. */
  follow(app: AppState): () => void {
    const stopLoading = $effect.root(() => {
      $effect(() => {
        if (app.connected) void this.load();
      });
    });
    const stopHearing = app.onEvent((event) => {
      if (this.changedBy(event)) this.refresh();
    });
    return () => {
      stopLoading();
      stopHearing();
      if (this.timer) clearTimeout(this.timer);
      this.timer = null;
      this.asked++;
    };
  }

  /** Signed out: forget it. */
  clear(): void {
    this.asked++;
    this.entries = null;
    this.failed = false;
  }

  /** Out of the list here, ahead of its events. */
  drop(entry: TrashEntry): void {
    if (this.entries) this.entries = this.entries.filter((e) => !(e.kind === entry.kind && e.id === entry.id));
  }
}

export const trash = new TrashStore();

/** A restored item's place, for the snackbar's Open; null when the tree doesn't have it (yet). */
function placeOf(app: AppState, entry: TrashEntry) {
  if (entry.kind === 'notebook') return app.notebooks.has(entry.id) ? ({ name: 'notebook', notebookId: entry.id } as const) : null;
  const sectionId = entry.kind === 'section' ? entry.id : app.pages.get(entry.id)?.sectionId;
  const section = sectionId ? app.sections.get(sectionId) : undefined;
  if (!section) return null;
  return entry.kind === 'section'
    ? ({ name: 'section', notebookId: section.notebookId, sectionId: section.id } as const)
    : ({ name: 'page', notebookId: section.notebookId, sectionId: section.id, pageId: entry.id } as const);
}

/** A refusal in words; one that says the entry is gone loads the list again. */
function refused(store: TrashStore, entry: TrashEntry, error: unknown, doing: string): void {
  if (error instanceof ApiError && error.status === 404) {
    snackbar.show({ text: [{ strong: nameOf(entry) }, ' is no longer in Trash.'] });
    store.refresh();
  } else {
    snackbar.show({ text: [`Couldn’t ${doing} `, { strong: nameOf(entry) }, '. Try again.'] });
  }
}

/** Restore: back where it was (or into a "Restored" section when that is gone); the snackbar's Open goes to it. */
export async function restoreEntry(store: TrashStore, app: AppState, entry: TrashEntry): Promise<boolean> {
  try {
    await app.track(api.trash.restore(entry.kind, entry.id));
  } catch (error) {
    refused(store, entry, error, 'restore');
    return false;
  }
  store.drop(entry);
  snackbar.show({
    text: ['Restored ', { strong: nameOf(entry) }],
    action: {
      label: 'Open',
      run: () => {
        const place = placeOf(app, entry);
        if (place) router.go(place);
      },
    },
  });
  return true;
}

/** Delete forever, once confirmed. Whether it went. */
export async function deleteForever(store: TrashStore, entry: TrashEntry): Promise<boolean> {
  const ok = await confirm({
    title: 'Delete forever?',
    message: [{ strong: nameOf(entry) }, entry.kind === 'page' ? ' and its subpages are' : ' and everything in it are', ' deleted for good. This can’t be undone.'],
    confirmLabel: 'Delete forever',
    danger: true,
  });
  if (!ok) return false;
  try {
    await api.trash.purge(entry.kind, entry.id);
  } catch (error) {
    refused(store, entry, error, 'delete');
    return false;
  }
  store.drop(entry);
  snackbar.show({ text: ['Deleted ', { strong: nameOf(entry) }, ' for good'] });
  return true;
}

/** Empty Trash, once confirmed. Whether it went. */
export async function emptyTrash(store: TrashStore): Promise<boolean> {
  const n = store.count;
  const ok = await confirm({
    title: 'Empty Trash?',
    message: `${n ? `The ${count(n, 'item')} in Trash, and everything in ${n === 1 ? 'it' : 'them'}, are` : 'Everything in Trash is'} deleted for good. This can’t be undone.`,
    confirmLabel: 'Empty Trash',
    danger: true,
  });
  if (!ok) return false;
  try {
    await api.trash.empty();
  } catch {
    snackbar.show({ text: 'Couldn’t empty Trash. Try again.' });
    return false;
  }
  store.entries = [];
  snackbar.show({ text: 'Trash emptied' });
  return true;
}
