import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type Bootstrap, type ServerEvent } from '@daedalus/shared';
import { AppState } from '../src/lib/state.svelte.ts';
import { api, ApiError } from '../src/lib/api.ts';
import { bootstrap, notebook, page, section } from './fixtures/tree.ts';

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** Work › Identity with a page, its subpage and the subpage's own subpage, and a sibling page. */
function loaded(): AppState {
  const app = new AppState();
  app.load(
    bootstrap({
      notebooks: [notebook('nb')],
      sections: [section('sec', 'nb'), section('other', 'nb', { position: 'a1' })],
      pages: [
        page('p1', 'sec'),
        page('p2', 'sec', { parentPageId: 'p1' }),
        page('p3', 'sec', { parentPageId: 'p2' }),
        page('p4', 'sec', { position: 'a1' }),
        page('q1', 'other'),
      ],
    })
  );
  return app;
}

const ids = (rows: { id: string }[]) => rows.map((r) => r.id);

describe('state.test.ts', () => {
  it('upsert with deletedAt removes the page and its subpages from the tree', () => {
    const app = loaded();
    const p1 = app.pages.get('p1')!;
    app.applyEvent({ type: 'upsert', entity: 'page', data: { ...p1, deletedAt: '2026-12-18T10:00:00.000Z', version: 2 } });

    expect([...app.pages.keys()].sort()).toEqual(['p4', 'q1']);
    expect(ids(app.pagesOf('sec'))).toEqual(['p4']);
    expect(ids(app.pagesOf('other'))).toEqual(['q1']);
  });

  it('a section or notebook in Trash takes everything under it out of the tree', () => {
    const app = loaded();
    app.applyEvent({ type: 'upsert', entity: 'section', data: { ...app.sections.get('sec')!, deletedAt: '2026-12-18T10:00:00.000Z' } });
    expect(ids(app.sectionsOf('nb'))).toEqual(['other']);
    expect([...app.pages.keys()]).toEqual(['q1']);

    app.applyEvent({ type: 'delete', entity: 'notebook', id: 'nb' });
    expect(app.notebooks.size + app.sections.size + app.pages.size).toBe(0);
  });

  it('upserts add and replace rows, in position order, and an older copy never wins', () => {
    const app = loaded();
    app.applyEvent({ type: 'upsert', entity: 'page', data: page('p0', 'sec', { position: 'Zz' }) });
    expect(ids(app.pagesOf('sec'))).toEqual(['p0', 'p1', 'p2', 'p3', 'p4']);

    const p4 = app.pages.get('p4')!;
    app.applyEvent({ type: 'upsert', entity: 'page', data: { ...p4, title: 'Renamed', version: 3 } });
    app.applyEvent({ type: 'upsert', entity: 'page', data: { ...p4, title: 'Stale', version: 2 } });
    expect(app.pages.get('p4')!.title).toBe('Renamed');

    // A page moved to another section leaves this one's list
    app.applyEvent({ type: 'upsert', entity: 'page', data: { ...app.pages.get('p4')!, sectionId: 'other', version: 4 } });
    expect(ids(app.pagesOf('other'))).toEqual(['q1', 'p4']);
  });

  it('settings events replace the settings', () => {
    const app = loaded();
    const settings = structuredClone(DEFAULT_SETTINGS);
    settings.theme.mode = 'dark';
    app.applyEvent({ type: 'settings', data: settings });
    expect(app.settings.theme.mode).toBe('dark');
  });

  it('every event reaches the listeners, boxes and diagrams too', () => {
    const app = loaded();
    const heard: ServerEvent[] = [];
    const stop = app.onEvent((e) => heard.push(e));
    app.applyEvent({ type: 'delete', entity: 'box', id: 'b1' });
    stop();
    app.applyEvent({ type: 'delete', entity: 'box', id: 'b2' });
    expect(heard).toEqual([{ type: 'delete', entity: 'box', id: 'b1' }]);
  });

  it('reset re-bootstraps', async () => {
    const first = bootstrap({ notebooks: [notebook('old')], sections: [section('s-old', 'old')] });
    const second = bootstrap({ notebooks: [notebook('new')], version: '0.2.0' });
    second.settings.page.background = 'dots';
    const get = vi.spyOn(api, 'bootstrap').mockResolvedValueOnce(first).mockResolvedValueOnce(second);

    const app = new AppState();
    await app.boot();
    expect(app.booted).toBe(true);
    expect([...app.notebooks.keys()]).toEqual(['old']);

    app.applyEvent({ type: 'reset' });
    await vi.waitFor(() => expect(get).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect([...app.notebooks.keys()]).toEqual(['new']));
    expect(app.sections.size).toBe(0);
    expect(app.version).toBe('0.2.0');
    expect(app.settings.page.background).toBe('dots');
  });

  it('an older bootstrap answering last does not replace a newer one', async () => {
    let answerFirst: (b: ReturnType<typeof bootstrap>) => void = () => {};
    const slow = new Promise<ReturnType<typeof bootstrap>>((resolve) => (answerFirst = resolve));
    vi.spyOn(api, 'bootstrap')
      .mockReturnValueOnce(slow)
      .mockResolvedValueOnce(bootstrap({ notebooks: [notebook('new')] }));

    const app = new AppState();
    const one = app.boot();
    await app.boot();
    answerFirst(bootstrap({ notebooks: [notebook('old')] }));
    await one;
    expect([...app.notebooks.keys()]).toEqual(['new']);
  });

  describe('what a route opens', () => {
    it('a page opens with its own section and notebook', () => {
      const app = loaded();
      expect(app.resolve({ name: 'page', notebookId: 'x', sectionId: 'y', pageId: 'p2' })).toEqual({ notebookId: 'nb', sectionId: 'sec', pageId: 'p2' });
    });

    it('Trash opens no notebook, section or page (the sheet shows the Trash view)', () => {
      expect(loaded().resolve({ name: 'trash' })).toEqual({ notebookId: null, sectionId: null, pageId: null });
    });

    it('home opens the first notebook’s first section at its first page, or the last one opened there', () => {
      const app = loaded();
      expect(app.resolve({ name: 'home' })).toEqual({ notebookId: 'nb', sectionId: 'sec', pageId: 'p1' });
      expect(app.resolve({ name: 'home' }, { sec: 'p3' })).toEqual({ notebookId: 'nb', sectionId: 'sec', pageId: 'p3' });
      // A remembered page that is gone (or moved away) falls back to the first one
      expect(app.resolve({ name: 'section', notebookId: 'nb', sectionId: 'sec' }, { sec: 'q1' })).toEqual({ notebookId: 'nb', sectionId: 'sec', pageId: 'p1' });
    });

    it('a page that is gone opens its section from the address, and an empty section opens with no page', () => {
      const app = loaded();
      expect(app.resolve({ name: 'page', notebookId: 'nb', sectionId: 'other', pageId: 'gone' })).toEqual({ notebookId: 'nb', sectionId: 'other', pageId: 'q1' });
      app.applyEvent({ type: 'delete', entity: 'page', id: 'q1' });
      expect(app.resolve({ name: 'section', notebookId: 'nb', sectionId: 'other' })).toEqual({ notebookId: 'nb', sectionId: 'other', pageId: null });
      expect(new AppState().resolve({ name: 'home' })).toEqual({ notebookId: null, sectionId: null, pageId: null });
    });
  });

  describe('the tree and the stream, while a bootstrap is out', () => {
    const AT = '2026-12-18T09:41:00.000Z';
    const tree = (pages: ReturnType<typeof page>[]) => bootstrap({ notebooks: [notebook('nb')], sections: [section('sec', 'nb')], pages });

    /** A bootstrap the test answers (or fails) by hand. */
    function held() {
      let answer!: (b: Bootstrap) => void;
      let fail!: (e: unknown) => void;
      const promise = new Promise<Bootstrap>((resolve, reject) => {
        answer = resolve;
        fail = reject;
      });
      return { promise, answer, fail };
    }

    it('an event that arrives during an in-flight bootstrap survives the bootstrap', async () => {
      const out = held();
      vi.spyOn(api, 'bootstrap').mockReturnValueOnce(out.promise);
      const app = new AppState();
      const booting = app.boot();
      // While it is out: a page is made, another goes to Trash
      app.applyEvent({ type: 'upsert', entity: 'page', data: page('new', 'sec') });
      app.applyEvent({ type: 'upsert', entity: 'page', data: page('p4', 'sec', { deletedAt: AT, version: 2 }) });
      // The snapshot was taken before either
      out.answer(tree([page('p1', 'sec'), page('p4', 'sec')]));
      await booting;
      expect(ids(app.pagesOf('sec')).sort()).toEqual(['new', 'p1']);
    });

    it('an older snapshot never overwrites a newer row', async () => {
      const out = held();
      vi.spyOn(api, 'bootstrap').mockReturnValueOnce(out.promise);
      const app = new AppState();
      const booting = app.boot();
      app.applyEvent({ type: 'upsert', entity: 'page', data: page('p1', 'sec', { title: 'Renamed', version: 3 }) });
      // Trashed and restored meanwhile: the snapshot already has it back
      app.applyEvent({ type: 'upsert', entity: 'page', data: page('p4', 'sec', { deletedAt: AT, version: 6 }) });
      app.applyEvent({ type: 'upsert', entity: 'page', data: page('p4', 'sec', { version: 7 }) });
      out.answer(tree([page('p1', 'sec', { title: 'Before', version: 2 }), page('p4', 'sec', { version: 7 })]));
      await booting;
      expect(app.pages.get('p1')).toMatchObject({ title: 'Renamed', version: 3 });
      expect(app.pages.get('p4')?.version).toBe(7);
      // A late copy of the trash event doesn't take the restored page out again
      app.applyEvent({ type: 'upsert', entity: 'page', data: page('p4', 'sec', { deletedAt: AT, version: 6 }) });
      expect(app.pages.has('p4')).toBe(true);
    });

    it('a newer bootstrap that fails leaves an older one that answers to load', async () => {
      const older = held();
      vi.spyOn(api, 'bootstrap').mockReturnValueOnce(older.promise).mockRejectedValueOnce(new TypeError('Failed to fetch'));
      const app = new AppState();
      const one = app.boot();
      await expect(app.boot()).rejects.toThrow('Failed to fetch');
      older.answer(tree([page('p1', 'sec')]));
      await one;
      expect(app.booted).toBe(true);
      expect(ids(app.pagesOf('sec'))).toEqual(['p1']);
    });

    it('a failed re-bootstrap retries, and the save status says Offline until it succeeds', async () => {
      vi.useFakeTimers();
      const get = vi
        .spyOn(api, 'bootstrap')
        .mockResolvedValueOnce(bootstrap({ notebooks: [notebook('old')] }))
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockRejectedValueOnce(new ApiError(503, { error: 'unavailable' }))
        .mockResolvedValueOnce(bootstrap({ notebooks: [notebook('new')] }));
      const app = new AppState();
      app.connected = true;
      app.resync();
      await vi.advanceTimersByTimeAsync(0);
      expect(app.online).toBe(true);
      expect([...app.notebooks.keys()]).toEqual(['old']);

      // A backup restored: the re-bootstrap fails, and again
      app.applyEvent({ type: 'reset' });
      await vi.advanceTimersByTimeAsync(0);
      expect(get).toHaveBeenCalledTimes(2);
      expect(app.online).toBe(false);
      await vi.advanceTimersByTimeAsync(1000);
      expect(get).toHaveBeenCalledTimes(3);
      expect(app.online).toBe(false);
      expect([...app.notebooks.keys()]).toEqual(['old']);

      // Then it answers
      await vi.advanceTimersByTimeAsync(1500);
      expect(get).toHaveBeenCalledTimes(4);
      expect(app.online).toBe(true);
      expect([...app.notebooks.keys()]).toEqual(['new']);
    });

    it('woken (the network back, the tab shown) while a retry waits: it tries at once and the backoff starts again', async () => {
      vi.useFakeTimers();
      const get = vi.spyOn(api, 'bootstrap').mockRejectedValue(new TypeError('Failed to fetch'));
      const app = new AppState();
      app.connected = true;
      app.resync();
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(1000);
      await vi.advanceTimersByTimeAsync(1500);
      expect(get).toHaveBeenCalledTimes(3);
      expect(app.online).toBe(false);

      // The next try would be 2.25 s away: woken, it goes now, and answers
      get.mockResolvedValueOnce(bootstrap({ notebooks: [notebook('back')] }));
      app.wake();
      await vi.advanceTimersByTimeAsync(0);
      expect(get).toHaveBeenCalledTimes(4);
      expect(app.online).toBe(true);

      // Failing again: the first pause is 1 s, not the 3.4 s it had grown to
      app.applyEvent({ type: 'reset' });
      await vi.advanceTimersByTimeAsync(0);
      expect(get).toHaveBeenCalledTimes(5);
      await vi.advanceTimersByTimeAsync(1000);
      expect(get).toHaveBeenCalledTimes(6);

      // Woken with no retry waiting (in step, or the stream closed): no extra bootstrap
      get.mockResolvedValue(bootstrap({ notebooks: [notebook('back')] }));
      await vi.advanceTimersByTimeAsync(1500);
      expect(get).toHaveBeenCalledTimes(7);
      app.wake();
      await vi.advanceTimersByTimeAsync(0);
      expect(get).toHaveBeenCalledTimes(7);
    });

    it('a 401 ends the session rather than retrying; a closed stream waits for its next open', async () => {
      vi.useFakeTimers();
      const get = vi.spyOn(api, 'bootstrap').mockRejectedValue(new ApiError(401, { error: 'unauthorized' }));
      const app = new AppState();
      app.connected = true;
      app.resync();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(get).toHaveBeenCalledTimes(1);

      get.mockRejectedValue(new TypeError('Failed to fetch'));
      app.resync();
      await vi.advanceTimersByTimeAsync(0);
      expect(get).toHaveBeenCalledTimes(2);
      app.connected = false;
      await vi.advanceTimersByTimeAsync(60_000);
      expect(get).toHaveBeenCalledTimes(2);
    });

    it('signing out empties the tree and drops a bootstrap still out', async () => {
      const out = held();
      vi.spyOn(api, 'bootstrap').mockResolvedValueOnce(tree([page('p1', 'sec')])).mockReturnValueOnce(out.promise);
      const app = new AppState();
      await app.boot();
      const late = app.boot();
      app.unload();
      expect([app.booted, app.notebooks.size, app.pages.size]).toEqual([false, 0, 0]);
      out.answer(tree([page('p1', 'sec')]));
      await late;
      expect(app.booted).toBe(false);
    });
  });
  describe('the open page gone to Trash', () => {
    const at = '2026-12-18T10:00:00.000Z';
    const open = (app: AppState, pageId: string) => (app.current = { notebookId: 'nb', sectionId: 'sec', pageId });

    it('trashed elsewhere, it stays open (its route too) until it is restored, purged or left', () => {
      const app = loaded();
      open(app, 'p2');
      const p2 = app.pages.get('p2')!;
      // Its parent goes to Trash in another tab: the page leaves the tree, but stays open
      app.applyEvent({ type: 'upsert', entity: 'page', data: { ...app.pages.get('p1')!, deletedAt: at, version: 2 } });
      expect(app.pages.has('p2')).toBe(false);
      expect(app.openTrashed).toMatchObject({ id: 'p2', deletedAt: at });
      expect(app.resolve({ name: 'page', notebookId: 'nb', sectionId: 'sec', pageId: 'p2' })).toEqual({ notebookId: 'nb', sectionId: 'sec', pageId: 'p2' });
      // Its own trashed row (renamed meanwhile) replaces the guess
      app.applyEvent({ type: 'upsert', entity: 'page', data: { ...p2, title: 'Renamed', deletedAt: at, version: 4 } });
      expect(app.openTrashed).toMatchObject({ title: 'Renamed', version: 4 });
      // Restored: back in the tree, no longer held
      app.applyEvent({ type: 'upsert', entity: 'page', data: { ...app.pages.get('p1') ?? page('p1', 'sec'), deletedAt: null, version: 3 } });
      app.applyEvent({ type: 'upsert', entity: 'page', data: { ...p2, title: 'Renamed', deletedAt: null, version: 5 } });
      expect(app.openTrashed).toBeNull();
      expect(app.pages.get('p2')?.title).toBe('Renamed');

      // A section in Trash elsewhere, then emptied from Trash: gone
      app.applyEvent({ type: 'upsert', entity: 'section', data: { ...app.sections.get('sec')!, deletedAt: at, version: 2 } });
      expect(app.openTrashed?.id).toBe('p2');
      app.applyEvent({ type: 'delete', entity: 'section', id: 'sec' });
      expect(app.openTrashed).toBeNull();
    });

    it('trashed from this tab (the page or what holds it), it is not held, whichever comes first', () => {
      const app = loaded();
      open(app, 'p3');
      app.markLeaving('sec');
      // The stream can bring the page's own row before its section's
      app.applyEvent({ type: 'upsert', entity: 'page', data: { ...app.pages.get('p3')!, deletedAt: at, version: 2 } });
      app.applyEvent({ type: 'upsert', entity: 'section', data: { ...app.sections.get('sec')!, deletedAt: at, version: 2 } });
      app.unmark('sec');
      expect(app.openTrashed).toBeNull();

      const other = loaded();
      open(other, 'p4');
      other.applyEvent({ type: 'upsert', entity: 'page', data: { ...other.pages.get('p4')!, deletedAt: at, version: 2 } });
      expect(other.openTrashed?.id).toBe('p4');
      other.dropTrashed();
      expect(other.openTrashed).toBeNull();
      other.applyEvent({ type: 'upsert', entity: 'page', data: { ...other.pages.get('p1')!, deletedAt: at, version: 2 } });
      expect(other.openTrashed).toBeNull();
    });
  });
});
