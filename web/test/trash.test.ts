/**
 * Trash: what each row says (where the item was, when it was deleted, how
 * long it has left), and the list kept live (loaded when the app is, again
 * when an event changes what is in Trash), with Restore, Delete forever and
 * Empty Trash, the last two only once confirmed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync } from 'svelte';
import type { TrashEntry } from '@daedalus/shared';
import { api, ApiError } from '../src/lib/api.ts';
import { router } from '../src/lib/router.svelte.ts';
import { AppState } from '../src/lib/state.svelte.ts';
import { confirms } from '../src/ui/confirm.svelte.ts';
import { snackbar } from '../src/ui/snackbar.svelte.ts';
import { deleteForever, emptyTrash, restoreEntry, TrashStore } from '../src/trash/trash.svelte.ts';
import { daysLeft, deletedWords, leftWords, locationLine, nameOf } from '../src/trash/words.ts';
import { bootstrap, notebook, page, section } from './fixtures/tree.ts';

const DAY = 86_400_000;

const entry = (over: Partial<TrashEntry>): TrashEntry => ({
  kind: 'page',
  id: 'p1',
  name: 'Old IRSA notes',
  path: ['Work', 'Identity'],
  deletedAt: '2026-12-16T13:20:00.000Z',
  ...over,
});

describe('what a Trash row says', () => {
  it('its name: a page with none is “Untitled page”', () => {
    expect(nameOf(entry({}))).toBe('Old IRSA notes');
    expect(nameOf(entry({ name: '' }))).toBe('Untitled page');
  });

  it('where it was: a page in its notebook and section, a section in its notebook with its pages, a notebook with its sections and pages', () => {
    expect(locationLine(entry({}))).toBe('Page in Work › Identity');
    expect(locationLine(entry({ path: ['Work', 'Identity', 'Troubleshooting'] }))).toBe('Page in Work › Identity › Troubleshooting');
    expect(locationLine(entry({ kind: 'section', path: ['Work'], counts: { pages: 4 } }))).toBe('Section in Work · 4 pages');
    expect(locationLine(entry({ kind: 'section', path: ['Work'], counts: { pages: 1 } }))).toBe('Section in Work · 1 page');
    expect(locationLine(entry({ kind: 'section', path: ['Work'], counts: { pages: 0 } }))).toBe('Section in Work');
    expect(locationLine(entry({ kind: 'notebook', path: [], counts: { sections: 2, pages: 11 } }))).toBe('Notebook · 2 sections, 11 pages');
    expect(locationLine(entry({ kind: 'notebook', path: [], counts: { sections: 1, pages: 0 } }))).toBe('Notebook · 1 section');
    expect(locationLine(entry({ kind: 'notebook', path: [] }))).toBe('Notebook');
    // What held it is gone (purged): just the kind
    expect(locationLine(entry({ path: [] }))).toBe('Page');
  });

  it('when it was deleted, in this browser’s time zone', () => {
    expect(deletedWords('2026-12-16T13:20:00.000Z', 'Europe/Amsterdam')).toBe('Deleted 16 Dec 2026 · 14:20');
    expect(deletedWords('2026-11-25T17:02:00.000Z', 'Europe/Amsterdam')).toBe('Deleted 25 Nov 2026 · 18:02');
  });

  it('how long it has left: whole days, rounded up, until the retention runs out', () => {
    const deleted = Date.parse('2026-12-16T13:20:00.000Z');
    expect(daysLeft('2026-12-16T13:20:00.000Z', 30, deleted + 2 * DAY)).toBe(28);
    expect(daysLeft('2026-12-16T13:20:00.000Z', 30, deleted + 2 * DAY + 1)).toBe(28);
    expect(daysLeft('2026-12-16T13:20:00.000Z', 7, deleted + 6.5 * DAY)).toBe(1);
    expect(daysLeft('2026-12-16T13:20:00.000Z', 7, deleted + 8 * DAY)).toBe(0);
    expect(leftWords(28)).toBe('28 days left');
    expect(leftWords(1)).toBe('1 day left');
    expect(leftWords(0)).toBe('Goes at the next cleanup');
  });
});

describe('the Trash list', () => {
  let app: AppState;
  let store: TrashStore;
  let stop: () => void;

  beforeEach(() => {
    vi.useFakeTimers();
    app = new AppState();
    app.load(
      bootstrap({ notebooks: [notebook('n1', { name: 'Work' })], sections: [section('s1', 'n1')], pages: [page('p2', 's1')] })
    );
    store = new TrashStore();
  });

  afterEach(() => {
    stop?.();
    confirms.current?.answer(false);
    snackbar.dismiss();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function follow(list: TrashEntry[]) {
    const calls = vi.spyOn(api.trash, 'list').mockImplementation(async () => structuredClone(list));
    stop = store.follow(app);
    return calls;
  }

  it('loads once the app is live, and again (once) when events change what is in Trash', async () => {
    const calls = follow([entry({})]);
    expect(calls).not.toHaveBeenCalled();
    app.connected = true;
    flushSync();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toHaveBeenCalledTimes(1);
    expect(store.count).toBe(1);

    // A page going to Trash, and its section with it: one load
    app.applyEvent({ type: 'upsert', entity: 'page', data: page('p2', 's1', { deletedAt: '2026-12-18T10:00:00.000Z', version: 2 }) });
    app.applyEvent({ type: 'delete', entity: 'section', id: 'gone' });
    await vi.advanceTimersByTimeAsync(500);
    expect(calls).toHaveBeenCalledTimes(2);

    // A live page renamed doesn't touch Trash; a restored one (in the list) does; so does a restore of a backup
    app.applyEvent({ type: 'upsert', entity: 'page', data: page('p3', 's1') });
    await vi.advanceTimersByTimeAsync(500);
    expect(calls).toHaveBeenCalledTimes(2);
    app.applyEvent({ type: 'upsert', entity: 'page', data: page('p1', 's1', { version: 3 }) });
    await vi.advanceTimersByTimeAsync(500);
    expect(calls).toHaveBeenCalledTimes(3);
    app.applyEvent({ type: 'reset' });
    await vi.advanceTimersByTimeAsync(500);
    expect(calls).toHaveBeenCalledTimes(4);
  });

  it('Restore takes the row out at once, says so, and its Open goes to it', async () => {
    follow([entry({ kind: 'section', id: 's1', name: 'Spikes', path: ['Work'] })]);
    await store.load();
    const restore = vi.spyOn(api.trash, 'restore').mockResolvedValue({ ok: true });
    const go = vi.spyOn(router, 'go').mockImplementation(() => {});

    await restoreEntry(store, app, store.entries![0]);
    expect(restore).toHaveBeenCalledWith('section', 's1');
    expect(store.entries).toEqual([]);
    expect(snackbar.message).toBe('Restored Spikes');
    snackbar.current!.action!.run();
    expect(go).toHaveBeenCalledWith({ name: 'section', notebookId: 'n1', sectionId: 's1' });
  });

  it('Restore of an entry gone from Trash meanwhile says so and loads the list again', async () => {
    const calls = follow([entry({})]);
    await store.load();
    vi.spyOn(api.trash, 'restore').mockRejectedValue(new ApiError(404, { error: 'not_found' }));
    await restoreEntry(store, app, store.entries![0]);
    expect(snackbar.message).toBe('Old IRSA notes is no longer in Trash.');
    await vi.advanceTimersByTimeAsync(500);
    expect(calls).toHaveBeenCalledTimes(2);
  });

  it('a page with no name is “Untitled page” in the confirm and the snackbars, as in the list', async () => {
    follow([entry({ name: '' }), entry({ id: 'p9', name: '' })]);
    await store.load();
    vi.spyOn(api.trash, 'purge').mockResolvedValue({ ok: true });
    const done = deleteForever(store, store.entries![0]);
    expect(confirms.current!.message).toEqual([{ strong: 'Untitled page' }, ' and its subpages are', ' deleted for good. This can’t be undone.']);
    confirms.current!.answer(true);
    await done;
    expect(snackbar.message).toBe('Deleted Untitled page for good');
    vi.spyOn(api.trash, 'restore').mockRejectedValue(new ApiError(404, { error: 'not_found' }));
    await restoreEntry(store, app, store.entries![0]);
    expect(snackbar.message).toBe('Untitled page is no longer in Trash.');
  });

  it('Delete forever and Empty Trash ask first, and do nothing on Cancel', async () => {
    follow([entry({}), entry({ id: 'p9', name: 'kind cluster setup' })]);
    await store.load();
    const purge = vi.spyOn(api.trash, 'purge').mockResolvedValue({ ok: true });
    const empty = vi.spyOn(api.trash, 'empty').mockResolvedValue({ ok: true });

    const cancelled = deleteForever(store, store.entries![0]);
    expect(confirms.current).toMatchObject({ title: 'Delete forever?', confirmLabel: 'Delete forever', danger: true });
    confirms.current!.answer(false);
    expect(await cancelled).toBe(false);
    expect(purge).not.toHaveBeenCalled();

    const done = deleteForever(store, store.entries![0]);
    confirms.current!.answer(true);
    expect(await done).toBe(true);
    expect(purge).toHaveBeenCalledWith('page', 'p1');
    expect(store.entries!.map((e) => e.id)).toEqual(['p9']);

    const emptied = emptyTrash(store);
    expect(confirms.current).toMatchObject({ title: 'Empty Trash?', confirmLabel: 'Empty Trash', danger: true });
    confirms.current!.answer(true);
    expect(await emptied).toBe(true);
    expect(empty).toHaveBeenCalledTimes(1);
    expect(store.entries).toEqual([]);
  });
});
