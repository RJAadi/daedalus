import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Box, Geometry, Page } from '@daedalus/shared';

const calls = vi.hoisted(() => ({
  create: vi.fn(),
  geometry: vi.fn(),
  doc: vi.fn(),
  remove: vi.fn(),
  keep: vi.fn(),
  patchPage: vi.fn(),
}));

vi.mock('../src/lib/api.ts', async (original) => {
  const real = await original<typeof import('../src/lib/api.ts')>();
  return {
    ...real,
    api: {
      ...real.api,
      pages: { ...real.api.pages, patch: calls.patchPage },
      boxes: { ...real.api.boxes, create: calls.create, geometry: calls.geometry, doc: calls.doc, remove: calls.remove, keep: calls.keep },
    },
  };
});

const { ApiError } = await import('../src/lib/api.ts');
type BoxCreate = import('../src/lib/api.ts').BoxCreate;
const { Saver, DATE_FAILED, DOC_DEBOUNCE_MS, RETRY_MS, SAVE_FAILED, TITLE_DEBOUNCE_MS, TOO_LARGE, saveState, warnOnLeave } = await import('../src/sync/saver.svelte.ts');
type BoxSink = import('../src/sync/saver.svelte.ts').BoxSink;
const { memoryStore, openPendingStore } = await import('../src/sync/pending.ts');
const { snackbar } = await import('../src/ui/snackbar.svelte.ts');

const T = '2026-12-18T09:41:00.000Z';
const PAGE = '01JPAGE0000000000000000000';

function box(id: string, at: Partial<Box> = {}): Box {
  return {
    id,
    owner: 'me',
    createdAt: T,
    updatedAt: T,
    pageId: PAGE,
    x: 16,
    y: 16,
    width: null,
    z: 0,
    geomVersion: 0,
    doc: para(id),
    docVersion: 0,
    conflictOf: null,
    ...at,
  };
}

function pageRow(at: Partial<Page> = {}): Page {
  return {
    id: PAGE,
    owner: 'me',
    createdAt: T,
    updatedAt: T,
    sectionId: 's',
    parentPageId: null,
    title: 'A page',
    pageDate: T,
    position: 'a0',
    deletedAt: null,
    version: 1,
    ...at,
  };
}

const para = (text: string) => ({ type: 'doc' as const, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
const at = (x: number, y = 16, z = 0): Geometry => ({ x, y, width: null, z });
const stale = (current: unknown) => new ApiError(409, { error: 'stale', current });
const offline = () => new TypeError('Failed to fetch');
const down = () => new ApiError(503, { error: 'unavailable' });
const upsert = (data: Box) => ({ type: 'upsert' as const, entity: 'box' as const, data });

const savedGeometry = async (id: string, g: Geometry & { geomVersion: number }) => box(id, { ...g, geomVersion: g.geomVersion + 1 });
const savedDoc = async (id: string, body: { doc: Box['doc']; docVersion: number }) => box(id, { ...body, docVersion: body.docVersion + 1 });
const made = async (b: BoxCreate) => box(b.id, { ...b, conflictOf: b.conflictOf ?? null });

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** What an open page hears. */
function watcher() {
  const log = {
    server: [] as Box[],
    built: [] as { id: string; versions: { doc?: number; geom?: number }; shown?: Geometry }[],
    adopt: [] as [Box, { doc?: boolean; geometry?: boolean }][],
    added: [] as Box[],
    deleted: [] as string[],
  };
  const sink: BoxSink = {
    server: (b) => log.server.push(b),
    built: (id, _answer, versions, shown) => log.built.push({ id, versions, ...(shown ? { shown } : {}) }),
    adopt: (b, parts) => log.adopt.push([b, parts]),
    added: (b) => log.added.push(b),
    deleted: (id) => log.deleted.push(id),
    rekeyed: () => {},
  };
  return { log, sink };
}

async function fresh() {
  const store = await openPendingStore(new IDBFactory());
  return { saver: new Saver({ store, tab: 'tab-1' }), store };
}

/** Let the writes in flight settle (real timers). */
const settle = () => new Promise((r) => setTimeout(r, 0));
const fakeTimers = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });

beforeEach(() => {
  for (const fn of Object.values(calls)) fn.mockReset();
  snackbar.dismiss();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the saver', () => {
  it('debounces doc saves to 600 ms and flushes on blur', async () => {
    fakeTimers();
    const { saver } = await fresh();
    calls.doc.mockImplementation(savedDoc);
    saver.queueDoc(box('a', { docVersion: 2 }), para('H'));
    await vi.advanceTimersByTimeAsync(300);
    saver.queueDoc(box('a', { docVersion: 2 }), para('Hi'));
    await vi.advanceTimersByTimeAsync(DOC_DEBOUNCE_MS - 1);
    expect(calls.doc).not.toHaveBeenCalled();
    expect(saver.status).toBe('saving');
    await vi.advanceTimersByTimeAsync(1);
    expect(calls.doc.mock.calls).toEqual([['a', { doc: para('Hi'), docVersion: 2 }]]);
    await vi.advanceTimersByTimeAsync(0);
    expect(saver.status).toBe('saved');
    expect(saver.hasPending('a')).toBe(false);

    // The box is left: it goes at once
    saver.queueDoc(box('a', { docVersion: 3 }), para('Hi there'));
    await saver.flush('a');
    expect(calls.doc.mock.calls[1]).toEqual(['a', { doc: para('Hi there'), docVersion: 3 }]);
    await vi.advanceTimersByTimeAsync(DOC_DEBOUNCE_MS * 2);
    expect(calls.doc).toHaveBeenCalledTimes(2);
  });

  it('doc 409 creates one conflict copy with both texts kept', async () => {
    const { saver } = await fresh();
    const { log, sink } = watcher();
    sink.placeCopy = () => ({ x: 400, y: 16, width: null, z: 3 });
    saver.watch(PAGE, sink);
    const out = deferred<Box>();
    calls.doc.mockReturnValueOnce(out.promise);
    calls.create.mockImplementation(made);

    saver.queueDoc(box('a'), para('mine'));
    void saver.flush('a');
    await vi.waitFor(() => expect(calls.doc).toHaveBeenCalledTimes(1));
    expect(calls.doc.mock.calls[0]).toEqual(['a', { doc: para('mine'), docVersion: 0 }]);
    // Typed on while that write is out: kept too
    saver.queueDoc(box('a'), para('mine, and more'));
    const theirs = box('a', { docVersion: 1, doc: para('theirs') });
    out.reject(stale(theirs));

    await vi.waitFor(() => expect(calls.create).toHaveBeenCalledTimes(1));
    const copy = calls.create.mock.calls[0][0] as BoxCreate;
    expect(copy.id).not.toBe('a');
    expect(copy).toMatchObject({ pageId: PAGE, x: 400, y: 16, width: null, z: 3, doc: para('mine, and more'), conflictOf: 'a' });
    // The box shows the server's text; the page shows the copy at once
    expect(log.adopt).toEqual([[theirs, { doc: true }]]);
    expect(log.added.map((b) => [b.id, b.conflictOf, b.doc])).toEqual([[copy.id, 'a', para('mine, and more')]]);
    await settle();
    expect(calls.doc).toHaveBeenCalledTimes(1);
    expect(saver.hasPending('a')).toBe(false);
    expect(saver.hasPending(copy.id)).toBe(false);
    expect(saver.status).toBe('saved');

    // Typing after that builds on the server's text
    calls.doc.mockImplementation(savedDoc);
    saver.queueDoc(box('a', { docVersion: 1, doc: para('theirs') }), para('theirs, edited'));
    await saver.flush('a');
    expect(calls.doc.mock.calls[1]).toEqual(['a', { doc: para('theirs, edited'), docVersion: 1 }]);

    // Stale, but holding the very text sent (an earlier try did land): no copy
    calls.doc.mockRejectedValueOnce(stale(box('a', { docVersion: 5, doc: para('same') })));
    saver.queueDoc(box('a', { docVersion: 2 }), para('same'));
    await saver.flush('a');
    expect(calls.create).toHaveBeenCalledTimes(1);
    expect(saver.hasPending('a')).toBe(false);
    expect(log.built.at(-1)).toEqual({ id: 'a', versions: { doc: 5 } });
  });

  it('a conflict copy made with no page open goes 24 px right of the box', async () => {
    const { saver } = await fresh();
    calls.doc.mockRejectedValueOnce(stale(box('a', { x: 100, y: 40, z: 2, width: 300, docVersion: 1, doc: para('theirs') })));
    calls.create.mockImplementation(made);
    saver.queueDoc(box('a'), para('mine'));
    await saver.flush('a');
    await vi.waitFor(() => expect(calls.create).toHaveBeenCalledTimes(1));
    expect(calls.create.mock.calls[0][0]).toMatchObject({ x: 100 + 300 + 24, y: 40, width: 300, z: 3, doc: para('mine'), conflictOf: 'a' });
  });

  it('geometry 409 adopts the server copy', async () => {
    const { saver } = await fresh();
    const { log, sink } = watcher();
    saver.watch(PAGE, sink);
    const theirs = box('a', { x: 200, geomVersion: 1 });
    calls.geometry.mockRejectedValue(stale(theirs));
    saver.queueGeometry(box('a'), at(48));
    await vi.waitFor(() => expect(log.adopt).toHaveLength(1));
    expect(log.adopt[0]).toEqual([theirs, { geometry: true }]);
    await settle();
    expect(calls.geometry).toHaveBeenCalledTimes(1);
    expect(saver.hasPending('a')).toBe(false);

    // Only other fields changed there (a restack): this move goes again on top of the server's copy, once
    calls.geometry.mockReset();
    calls.geometry.mockRejectedValueOnce(stale(box('a', { x: 200, z: 5, geomVersion: 2 }))).mockImplementation(savedGeometry);
    saver.queueGeometry(box('a', { x: 200, geomVersion: 1 }), at(200, 64));
    await vi.waitFor(() => expect(calls.geometry).toHaveBeenCalledTimes(2));
    expect(calls.geometry.mock.calls[1]).toEqual(['a', { x: 200, y: 64, width: null, z: 5, geomVersion: 2 }]);
    expect(log.built).toContainEqual({ id: 'a', versions: { geom: 2 }, shown: at(200, 64, 5) });
    await settle();
    expect(saver.hasPending('a')).toBe(false);
  });

  it('413 keeps the pending edit and reports too_large', async () => {
    const { saver, store } = await fresh();
    calls.doc.mockRejectedValue(new ApiError(413, { error: 'too_large' }));
    calls.geometry.mockImplementation(savedGeometry);
    saver.queueDoc(box('a'), para('far too much'));
    await saver.flush('a');
    expect(calls.doc).toHaveBeenCalledTimes(1);
    expect(saver.hasPending('a')).toBe(true);
    expect(saver.tooLarge.has('a')).toBe(true);
    expect(snackbar.message).toBe(TOO_LARGE);
    await saver.persisted();
    expect(await store.all()).toEqual([expect.objectContaining({ kind: 'box', id: 'a', doc: para('far too much'), refused: 'too_large' })]);

    // Not sent again on a reconnect or when the page closes; the box's moves still save
    saver.retryAll();
    await saver.flush();
    saver.queueGeometry(box('a'), at(48));
    await vi.waitFor(() => expect(calls.geometry).toHaveBeenCalledTimes(1));
    await settle();
    expect(calls.doc).toHaveBeenCalledTimes(1);
    expect(saver.tooLarge.has('a')).toBe(true);

    // Made smaller: it saves, and the mark goes
    calls.doc.mockImplementation(savedDoc);
    saver.queueDoc(box('a', { geomVersion: 1 }), para('small'));
    await saver.flush('a');
    expect(calls.doc.mock.calls[1]).toEqual(['a', { doc: para('small'), docVersion: 0 }]);
    expect(saver.tooLarge.has('a')).toBe(false);
    expect(saver.hasPending('a')).toBe(false);
  });

  it('a document over 5 MB is kept and marked without being sent; a refused one (400) does not hold up its box', async () => {
    const { saver } = await fresh();
    saver.queueDoc(box('a'), para('x'.repeat(5 * 1024 * 1024)));
    await saver.flush('a');
    expect(calls.doc).not.toHaveBeenCalled();
    expect(saver.tooLarge.has('a')).toBe(true);
    expect(saver.hasPending('a')).toBe(true);

    calls.doc.mockRejectedValue(new ApiError(400, { error: 'invalid' }));
    calls.geometry.mockImplementation(savedGeometry);
    saver.queueDoc(box('b'), para('odd'));
    saver.queueGeometry(box('b'), at(64));
    await saver.flush('b');
    expect(calls.doc).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(calls.geometry).toHaveBeenCalledTimes(1));
    expect(snackbar.message).toBe(SAVE_FAILED);
    saver.retryAll();
    await saver.flush();
    expect(calls.doc).toHaveBeenCalledTimes(1);
  });

  it('offline → status offline, retries with backoff, then saves', async () => {
    fakeTimers();
    const { saver } = await fresh();
    calls.geometry
      .mockRejectedValueOnce(offline())
      .mockRejectedValueOnce(offline())
      .mockRejectedValueOnce(offline())
      .mockRejectedValueOnce(offline())
      .mockRejectedValueOnce(offline())
      .mockRejectedValueOnce(offline())
      .mockImplementation(savedGeometry);
    saver.queueGeometry(box('a'), at(48));
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.geometry).toHaveBeenCalledTimes(1);
    expect(saver.status).toBe('offline');
    // Offline shows in the status, not as an error
    expect(snackbar.message).toBeNull();

    // Again after 1, 2, 5, 10, then 30 s
    for (const [i, wait] of [1000, 2000, 5000, 10_000, 30_000].entries()) {
      await vi.advanceTimersByTimeAsync(wait - 1);
      expect(calls.geometry).toHaveBeenCalledTimes(i + 1);
      await vi.advanceTimersByTimeAsync(1);
      expect(calls.geometry).toHaveBeenCalledTimes(i + 2);
    }
    expect(RETRY_MS).toEqual([1000, 2000, 5000, 10_000, 30_000]);
    expect(saver.status).toBe('offline');
    await vi.advanceTimersByTimeAsync(30_000);
    expect(calls.geometry).toHaveBeenCalledTimes(7);
    expect(calls.geometry.mock.calls.every((c) => JSON.stringify(c) === JSON.stringify(['a', { ...at(48), geomVersion: 0 }]))).toBe(true);
    expect(saver.status).toBe('saved');
    expect(saver.hasPending('a')).toBe(false);

    // The stream back: what is due goes at once, without waiting for its pause
    calls.geometry.mockRejectedValueOnce(offline()).mockImplementation(savedGeometry);
    saver.queueGeometry(box('a', { x: 48, geomVersion: 1 }), at(96));
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.geometry).toHaveBeenCalledTimes(8);
    saver.setLink(false);
    expect(saver.status).toBe('offline');
    saver.setLink(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.geometry).toHaveBeenCalledTimes(9);
    expect(saver.status).toBe('saved');
    // Nothing waiting, but the stream down: still Offline
    saver.setLink(false);
    expect(saver.status).toBe('offline');
  });

  it('restore() replays edits left in the store', async () => {
    fakeTimers();
    const store = await openPendingStore(new IDBFactory());
    // The visit before, offline: a new box, typing and a move, a delete, a title; nothing confirmed
    const before = new Saver({ store, tab: 'tab-1' });
    for (const fn of Object.values(calls)) fn.mockRejectedValue(offline());
    before.createBox({ id: 'new', pageId: PAGE, x: 8, y: 8, width: null, z: 0, doc: para('new box') });
    before.queueDoc(box('a', { docVersion: 4 }), para('typed'));
    before.queueGeometry(box('a', { geomVersion: 2 }), at(64));
    before.removeBox(box('gone'));
    before.queueTitle(pageRow({ version: 7 }), 'New title');
    await before.flush();
    await before.persisted();
    expect((await store.all()).length).toBe(4);

    // A reload (the same tab): it all goes, and the store empties
    for (const fn of Object.values(calls)) fn.mockReset();
    calls.create.mockImplementation(made);
    calls.doc.mockImplementation(savedDoc);
    calls.geometry.mockImplementation(savedGeometry);
    calls.remove.mockResolvedValue({ ok: true });
    calls.patchPage.mockImplementation(async (id: string, body: { version: number; title: string }) => pageRow({ id, ...body, version: body.version + 1 }));
    const after = new Saver({ store, tab: 'tab-1' });
    expect(after.hasPending('a')).toBe(false);
    await after.restore();
    expect(after.hasPending('a')).toBe(true);
    expect(after.pendingOf(PAGE).map((p) => p.id).sort()).toEqual(['a', 'gone', 'new']);
    await after.flush();
    expect(calls.create.mock.calls).toEqual([[{ id: 'new', pageId: PAGE, x: 8, y: 8, width: null, z: 0, doc: para('new box'), conflictOf: null }]]);
    expect(calls.doc.mock.calls).toEqual([['a', { doc: para('typed'), docVersion: 4 }]]);
    expect(calls.geometry.mock.calls).toEqual([['a', { ...at(64), geomVersion: 2 }]]);
    expect(calls.remove.mock.calls).toEqual([['gone']]);
    expect(calls.patchPage.mock.calls).toEqual([[PAGE, { version: 7, title: 'New title' }]]);
    await after.persisted();
    expect(await store.all()).toEqual([]);
    expect(after.hasAnyPending()).toBe(false);
    expect(after.restored).toBe(true);
  });

  it('restore() leaves the changes of another open tab to it, and takes those of a closed one', async () => {
    const store = memoryStore();
    const open = new Saver({ store, tab: 'open-tab' });
    const closed = new Saver({ store, tab: 'closed-tab' });
    for (const fn of Object.values(calls)) fn.mockRejectedValue(new ApiError(401, { error: 'unauthorized' }));
    open.queueDoc(box('a'), para('open tab'));
    closed.queueDoc(box('b'), para('closed tab'));
    await Promise.all([open.flush(), closed.flush()]);
    await Promise.all([open.persisted(), closed.persisted()]);

    vi.stubGlobal('navigator', { ...navigator, locks: { query: async () => ({ held: [{ name: 'daedalus:tab:open-tab' }] }) } });
    calls.doc.mockReset().mockImplementation(savedDoc);
    const booted = new Saver({ store, tab: 'new-tab' });
    await booted.restore();
    vi.unstubAllGlobals();
    await booted.flush();
    expect(calls.doc.mock.calls).toEqual([['b', { doc: para('closed tab'), docVersion: 0 }]]);
    expect(booted.hasPending('a')).toBe(false);
  });
});

describe('the saver and failures', () => {
  it('keeps trying every 30 s while a change waits, without its page; a failure is said once, whatever else saves', async () => {
    fakeTimers();
    const { saver } = await fresh();
    const { log, sink } = watcher();
    const stop = saver.watch(PAGE, sink);
    const show = vi.spyOn(snackbar, 'show');
    calls.geometry.mockImplementation(async (id: string, g: Geometry & { geomVersion: number }) => {
      if (id === 'a') throw down();
      return savedGeometry(id, g);
    });
    saver.queueGeometry(box('a'), at(48));
    await vi.advanceTimersByTimeAsync(0);
    expect(show.mock.calls.map((c) => c[0].text)).toEqual([SAVE_FAILED]);

    // The page closes: its model is let go; the change is the saver's to send
    stop();
    await vi.advanceTimersByTimeAsync(1000 + 2000 + 5000 + 10_000);
    expect(calls.geometry).toHaveBeenCalledTimes(5);
    saver.queueGeometry(box('b'), at(48));
    await vi.advanceTimersByTimeAsync(0);
    expect(saver.hasPending('b')).toBe(false);
    await vi.advanceTimersByTimeAsync(30_000 * 3);
    expect(calls.geometry.mock.calls.filter((c) => c[0] === 'a')).toHaveLength(8);
    expect(saver.hasPending('a')).toBe(true);
    // Not said again on each try, nor after another box saved
    expect(show).toHaveBeenCalledTimes(1);
    expect(log.server).toEqual([]);
    expect(log.built).toEqual([]);

    // Once it saves, a later failure is said again
    calls.geometry.mockImplementation(savedGeometry);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(saver.hasPending('a')).toBe(false);
    calls.geometry.mockRejectedValueOnce(down());
    saver.queueGeometry(box('a', { x: 48, geomVersion: 1 }), at(96));
    await vi.advanceTimersByTimeAsync(0);
    expect(show).toHaveBeenCalledTimes(2);
  });

  it('a create whose answer was lost is confirmed by its event, and one deleted elsewhere is not made again', async () => {
    fakeTimers();
    const { saver } = await fresh();
    const { log, sink } = watcher();
    saver.watch(PAGE, sink);
    const create = (id: string, text: string): BoxCreate => ({ id, pageId: PAGE, x: 8, y: 8, width: null, z: 0, doc: para(text) });

    // The answer lost; the event says it was made
    calls.create.mockRejectedValue(offline());
    saver.createBox(create('n', 'new'));
    await vi.advanceTimersByTimeAsync(0);
    expect(saver.unconfirmed('n')).toBe(true);
    saver.hear(upsert(box('n', { x: 8, y: 8, doc: para('new') })));
    expect(saver.unconfirmed('n')).toBe(false);
    expect(saver.hasPending('n')).toBe(false);
    expect(log.built).toContainEqual({ id: 'n', versions: { doc: 0, geom: 0 } });

    // The event heard while the create is out, then the answer lost: made all the same
    const out = deferred<Box>();
    calls.create.mockReturnValueOnce(out.promise);
    saver.createBox(create('o', 'other'));
    saver.hear(upsert(box('o', { x: 8, y: 8, doc: para('other') })));
    out.reject(offline());
    await vi.advanceTimersByTimeAsync(0);
    expect(saver.hasPending('o')).toBe(false);

    // Deleted in another tab before this one heard it was made: forgotten, never made again
    saver.createBox(create('m', 'mine'));
    await vi.advanceTimersByTimeAsync(0);
    saver.queueDoc(box('m'), para('mine, typed on'));
    saver.hear({ type: 'delete', entity: 'box', id: 'm' });
    expect(saver.hasPending('m')).toBe(false);
    expect(log.deleted).toEqual(['m']);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(calls.create.mock.calls.map((c) => (c[0] as BoxCreate).id)).toEqual(['n', 'o', 'm']);
    expect(calls.doc).not.toHaveBeenCalled();
  });

  it('a create that failed goes again with the newest text; an earlier try that landed is not a conflict, one edited since is', async () => {
    fakeTimers();
    const { saver } = await fresh();
    const { log, sink } = watcher();
    saver.watch(PAGE, sink);
    const create = (id: string, text: string): BoxCreate => ({ id, pageId: PAGE, x: 8, y: 8, width: null, z: 0, doc: para(text) });
    calls.doc.mockImplementation(savedDoc);

    // Typed on while the create is out, and on again after it failed: the next try carries all of it, and nothing older follows it
    const out = deferred<Box>();
    calls.create.mockReturnValueOnce(out.promise).mockImplementation(made);
    saver.createBox(create('a', 'B'));
    saver.queueDoc(box('a', { doc: para('B') }), para('Br'));
    out.reject(offline());
    await vi.advanceTimersByTimeAsync(0);
    saver.queueDoc(box('a', { doc: para('Br') }), para('Brand new'));
    await vi.advanceTimersByTimeAsync(DOC_DEBOUNCE_MS + RETRY_MS[0]);
    expect(calls.create.mock.calls.map((c) => (c[0] as BoxCreate).doc)).toEqual([para('B'), para('Brand new')]);
    expect(calls.doc).not.toHaveBeenCalled();
    expect(saver.hasPending('a')).toBe(false);

    // The first try landed (its answer lost); the box is untouched since: the newest text goes on top, no copy
    calls.create.mockReset();
    calls.create
      .mockRejectedValueOnce(offline())
      .mockResolvedValueOnce(box('b', { x: 8, y: 8, doc: para('first'), docVersion: 1, geomVersion: 1 }));
    saver.createBox(create('b', 'first'));
    await vi.advanceTimersByTimeAsync(0);
    saver.queueDoc(box('b', { doc: para('first') }), para('first, then more'));
    await vi.advanceTimersByTimeAsync(DOC_DEBOUNCE_MS + RETRY_MS[0]);
    expect(calls.create).toHaveBeenCalledTimes(2);
    expect(calls.doc.mock.calls).toEqual([['b', { doc: para('first, then more'), docVersion: 1 }]]);
    expect(log.added).toEqual([]);

    // Landed, then edited in another tab: the text from here is a conflict copy
    calls.create.mockReset();
    calls.create
      .mockRejectedValueOnce(offline())
      .mockResolvedValueOnce(box('c', { x: 8, y: 8, doc: para('theirs'), docVersion: 2, geomVersion: 1 }))
      .mockImplementation(made);
    saver.createBox(create('c', 'mine'));
    await vi.advanceTimersByTimeAsync(0);
    saver.queueDoc(box('c', { doc: para('mine') }), para('mine, typed on'));
    await vi.advanceTimersByTimeAsync(DOC_DEBOUNCE_MS + RETRY_MS[0]);
    expect(log.added.map((b) => [b.conflictOf, b.doc])).toEqual([['c', para('mine, typed on')]]);
  });

  it('a delete from here is its own: its event does not drop a box made again by an undo', async () => {
    const { saver } = await fresh();
    const { log, sink } = watcher();
    saver.watch(PAGE, sink);
    calls.remove.mockResolvedValue({ ok: true });
    calls.create.mockImplementation(made);
    saver.removeBox(box('a'));
    await vi.waitFor(() => expect(calls.remove).toHaveBeenCalledTimes(1));
    await settle();
    saver.createBox({ id: 'a', pageId: PAGE, x: 16, y: 16, width: null, z: 0, doc: para('a') });
    await vi.waitFor(() => expect(calls.create).toHaveBeenCalledTimes(1));
    saver.hear({ type: 'delete', entity: 'box', id: 'a' });
    expect(log.deleted).toEqual([]);
    await settle();
    expect(saver.hasPending('a')).toBe(false);
    // A later delete from elsewhere is not
    saver.hear({ type: 'delete', entity: 'box', id: 'a' });
    expect(log.deleted).toEqual(['a']);
  });

  it('a title that failed to save is kept and goes again; a stale one takes the server’s', async () => {
    fakeTimers();
    const { saver } = await fresh();
    const accepted: Page[] = [];
    saver.attach({ accept: (p) => accepted.push(p), pageVersion: () => 3 });
    calls.patchPage
      .mockRejectedValueOnce(offline())
      .mockImplementation(async (id: string, body: { version: number; title: string }) => pageRow({ id, title: body.title, version: body.version + 1 }));
    saver.queueTitle(pageRow({ version: 2 }), 'Typed');
    expect(saver.titleOf(PAGE)).toBe('Typed');
    await vi.advanceTimersByTimeAsync(TITLE_DEBOUNCE_MS);
    expect(calls.patchPage).toHaveBeenCalledTimes(1);
    // Kept (the field keeps showing it) until it is saved
    expect(saver.titleOf(PAGE)).toBe('Typed');
    await vi.advanceTimersByTimeAsync(RETRY_MS[0]);
    expect(calls.patchPage.mock.calls[1]).toEqual([PAGE, { version: 3, title: 'Typed' }]);
    expect(saver.titleOf(PAGE)).toBeUndefined();
    expect(accepted.at(-1)).toMatchObject({ title: 'Typed', version: 4 });

    calls.patchPage.mockRejectedValueOnce(stale(pageRow({ title: 'Theirs', version: 9 })));
    saver.queueTitle(pageRow({ version: 4 }), 'Mine');
    await saver.flushTitle(PAGE);
    expect(accepted.at(-1)).toMatchObject({ title: 'Theirs', version: 9 });
    expect(saver.titleOf(PAGE)).toBeUndefined();
  });

  it('a date set while a title waits goes with it in one write; a refused date is said as the date’s', async () => {
    fakeTimers();
    const { saver } = await fresh();
    saver.attach({ accept: () => {}, pageVersion: () => undefined });
    calls.patchPage.mockImplementation(async (id: string, body: { version: number }) => pageRow({ id, ...body, version: body.version + 1 }));
    saver.queueTitle(pageRow({ version: 1 }), 'Typed');
    saver.queueDate(pageRow({ version: 1 }), '2026-12-01T09:00:00.000Z');
    expect(saver.dateOf(PAGE)).toBe('2026-12-01T09:00:00.000Z');
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.patchPage.mock.calls).toEqual([[PAGE, { version: 1, title: 'Typed', pageDate: '2026-12-01T09:00:00.000Z' }]]);
    expect(saver.dateOf(PAGE)).toBeUndefined();
    expect(saver.hasAnyPending()).toBe(false);

    calls.patchPage.mockRejectedValueOnce(new ApiError(400, { error: 'invalid' }));
    saver.queueDate(pageRow({ version: 2 }), 'nonsense');
    await vi.advanceTimersByTimeAsync(0);
    expect(snackbar.message).toBe(DATE_FAILED);
    expect(saver.hasAnyPending()).toBe(false);
  });

  it('warns on leaving only when changes can’t outlive the tab and something is pending', async () => {
    const kept = new Saver({ store: memoryStore(), tab: 't' });
    await kept.restore();
    expect(kept.persistent).toBe(false);
    expect(warnOnLeave(kept)).toBe(false);
    calls.doc.mockRejectedValue(offline());
    kept.queueDoc(box('a'), para('typed'));
    expect(warnOnLeave(kept)).toBe(true);

    const { saver } = await fresh();
    await saver.restore();
    expect(saver.persistent).toBe(true);
    saver.queueDoc(box('a'), para('typed'));
    expect(warnOnLeave(saver)).toBe(false);
  });

  it('one status for the top bar: the stream down is Offline, other writes out are Saving…', () => {
    expect(saveState('saved', { online: true, saving: 0 })).toBe('saved');
    expect(saveState('saved', { online: true, saving: 1 })).toBe('saving');
    expect(saveState('saving', { online: true, saving: 0 })).toBe('saving');
    expect(saveState('saved', { online: false, saving: 0 })).toBe('offline');
    expect(saveState('offline', { online: true, saving: 2 })).toBe('offline');
  });
});
