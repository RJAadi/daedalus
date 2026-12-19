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
const { Saver, DATE_FAILED, DOC_DEBOUNCE_MS, REFUSED, RETRY_MS, SAVE_FAILED, TITLE_DEBOUNCE_MS, TOO_LARGE, saveState, warnOnLeave } = await import('../src/sync/saver.svelte.ts');
type BoxSink = import('../src/sync/saver.svelte.ts').BoxSink;
const { memoryStore, openPendingStore } = await import('../src/sync/pending.ts');
type PendingStore = import('../src/sync/pending.ts').PendingStore;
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
    replaced: [] as [string, Box][],
  };
  const sink: BoxSink = {
    server: (b) => log.server.push(b),
    built: (id, _answer, versions, shown) => log.built.push({ id, versions, ...(shown ? { shown } : {}) }),
    adopt: (b, parts) => log.adopt.push([b, parts]),
    added: (b) => log.added.push(b),
    deleted: (id) => log.deleted.push(id),
    replaced: (from, copy) => log.replaced.push([from, copy]),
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
  localStorage.clear();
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

  it('keepNow (the tab going): a change waiting behind a store write is handed to the store at once, newest last', async () => {
    // A store that does its writes in the order given, the first two held
    const kept = memoryStore();
    const first = deferred<void>();
    const second = deferred<void>();
    const given: string[] = [];
    let queue = Promise.resolve();
    const textIn = (record: unknown) => (record as { doc: ReturnType<typeof para> }).doc.content[0].content[0].text;
    const store: PendingStore = {
      persistent: true,
      put(tab, record, drop) {
        given.push(textIn(record));
        const held = given.length === 1 ? first.promise : given.length === 2 ? second.promise : null;
        queue = queue.then(() => held).then(() => kept.put(tab, record, drop));
        return queue;
      },
      delete: (key, tabs) => (queue = queue.then(() => kept.delete(key, tabs))),
      all: () => kept.all(),
    };
    const saver = new Saver({ store, tab: 'tab-1' });
    calls.doc.mockReturnValue(new Promise(() => {}));

    saver.queueDoc(box('a'), para('o'));
    await vi.waitFor(() => expect(given).toEqual(['o']));
    saver.queueDoc(box('a'), para('on'));
    saver.queueDoc(box('a'), para('one'));
    await settle();
    // Waiting for the first write to answer
    expect(given).toEqual(['o']);
    saver.keepNow();
    expect(given).toEqual(['o', 'one']);

    // persisted() waits for the write handed over too
    first.resolve();
    let done = false;
    void saver.persisted().then(() => (done = true));
    await settle();
    expect(done).toBe(false);
    second.resolve();
    await vi.waitFor(() => expect(done).toBe(true));
    expect(await kept.all()).toEqual([{ key: 'box:a', tab: 'tab-1', record: expect.objectContaining({ doc: para('one') }) }]);
    // Not written again once the first answers
    expect(given).toEqual(['o', 'one']);
    // Nothing waiting: nothing to hand over
    saver.keepNow();
    expect(given).toEqual(['o', 'one']);
  });

  it('413 keeps the pending edit and reports too_large', async () => {
    const { saver, store } = await fresh();
    calls.doc.mockRejectedValue(new ApiError(413, { error: 'too_large' }));
    calls.geometry.mockImplementation(savedGeometry);
    saver.queueDoc(box('a'), para('far too much'));
    await saver.flush('a');
    expect(calls.doc).toHaveBeenCalledTimes(1);
    expect(saver.hasPending('a')).toBe(true);
    expect(saver.refusal('a')).toBe('too_large');
    expect(snackbar.message).toBe(TOO_LARGE);
    // Not saved, and the top bar says so (no other write is out)
    expect(saver.status).toBe('unsaved');
    await saver.persisted();
    expect(await store.all()).toEqual([
      { key: 'box:a', tab: 'tab-1', record: expect.objectContaining({ kind: 'box', id: 'a', doc: para('far too much'), refused: 'too_large' }) },
    ]);

    // Not sent again on a reconnect or when the page closes; the box's moves still save
    saver.retryAll();
    await saver.flush();
    saver.queueGeometry(box('a'), at(48));
    await vi.waitFor(() => expect(calls.geometry).toHaveBeenCalledTimes(1));
    await settle();
    expect(calls.doc).toHaveBeenCalledTimes(1);
    expect(saver.refusal('a')).toBe('too_large');
    expect(saver.status).toBe('unsaved');

    // Made smaller: it saves, and the mark goes
    calls.doc.mockImplementation(savedDoc);
    saver.queueDoc(box('a', { geomVersion: 1 }), para('small'));
    await saver.flush('a');
    expect(calls.doc.mock.calls[1]).toEqual(['a', { doc: para('small'), docVersion: 0 }]);
    expect(saver.refusal('a')).toBeUndefined();
    expect(saver.hasPending('a')).toBe(false);
    expect(saver.status).toBe('saved');
  });

  it('a document over 5 MB is kept and marked without being sent; a refused one (400) does not hold up its box', async () => {
    const { saver } = await fresh();
    saver.queueDoc(box('a'), para('x'.repeat(5 * 1024 * 1024)));
    await saver.flush('a');
    expect(calls.doc).not.toHaveBeenCalled();
    expect(saver.refusal('a')).toBe('too_large');
    expect(saver.hasPending('a')).toBe(true);
    expect(saver.status).toBe('unsaved');

    calls.doc.mockRejectedValue(new ApiError(400, { error: 'invalid' }));
    calls.geometry.mockImplementation(savedGeometry);
    saver.queueDoc(box('b'), para('odd'));
    saver.queueGeometry(box('b'), at(64));
    await saver.flush('b');
    expect(calls.doc).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(calls.geometry).toHaveBeenCalledTimes(1));
    // Marked like one too large, with its own message; not saved, and the status says so
    expect(snackbar.message).toBe(REFUSED);
    expect(saver.refusal('b')).toBe('invalid');
    saver.retryAll();
    await saver.flush();
    expect(calls.doc).toHaveBeenCalledTimes(1);
    expect(saver.status).toBe('unsaved');
    expect(saveState(saver.status, { online: true, saving: 0 })).toBe('unsaved');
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

  it('woken (the network back, the tab shown) while writes can’t reach the server: they go at once; server errors keep their pause', async () => {
    fakeTimers();
    const { saver } = await fresh();
    calls.geometry.mockRejectedValueOnce(offline()).mockRejectedValueOnce(offline()).mockRejectedValueOnce(offline()).mockImplementation(savedGeometry);
    saver.queueGeometry(box('a'), at(48));
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(1000);
    await vi.advanceTimersByTimeAsync(2000);
    expect(calls.geometry).toHaveBeenCalledTimes(3);
    expect(saver.status).toBe('offline');
    // The next pause is 5 s: woken, it goes now
    saver.wake();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.geometry).toHaveBeenCalledTimes(4);
    expect(saver.status).toBe('saved');

    // A server error (not unreachable): woken, it still waits out its pause
    calls.geometry.mockRejectedValueOnce(new ApiError(503, { error: 'unavailable' })).mockImplementation(savedGeometry);
    saver.queueGeometry(box('a', { x: 48, geomVersion: 1 }), at(96));
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.geometry).toHaveBeenCalledTimes(5);
    saver.wake();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.geometry).toHaveBeenCalledTimes(5);
    await vi.advanceTimersByTimeAsync(1000);
    expect(calls.geometry).toHaveBeenCalledTimes(6);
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
    expect((await store.all()).map((p) => [p.key, p.tab]).sort()).toEqual([
      ['box:a', 'tab-1'],
      ['box:gone', 'tab-1'],
      ['box:new', 'tab-1'],
      ['page:' + PAGE, 'tab-1'],
    ]);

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

    // Deleted in another tab before this one heard it was made, with nothing typed since: forgotten, never made again
    saver.createBox(create('k', 'seen there'));
    await vi.advanceTimersByTimeAsync(0);
    saver.hear({ type: 'delete', entity: 'box', id: 'k' });
    expect(saver.hasPending('k')).toBe(false);
    expect(log.deleted).toEqual(['k']);

    // With text typed here since: that text isn't lost, it comes back as a copy (a new box, never the one deleted)
    saver.createBox(create('m', 'mine'));
    await vi.advanceTimersByTimeAsync(0);
    saver.queueDoc(box('m', { x: 8, y: 8 }), para('mine, typed on'));
    calls.create.mockImplementation(made);
    saver.hear({ type: 'delete', entity: 'box', id: 'm' });
    expect(saver.hasPending('m')).toBe(false);
    await vi.advanceTimersByTimeAsync(120_000);
    const ids = calls.create.mock.calls.map((c) => (c[0] as BoxCreate).id);
    expect(ids.slice(0, 4)).toEqual(['n', 'o', 'k', 'm']);
    expect(ids.slice(4).every((id) => !['k', 'm'].includes(id))).toBe(true);
    expect(calls.create.mock.calls.at(-1)?.[0]).toMatchObject({ x: 8, y: 8, doc: para('mine, typed on'), conflictOf: 'm' });
    expect(log.replaced.map(([from, copy]) => [from, copy.conflictOf])).toEqual([['m', 'm']]);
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
    saver.attach({ accept: (p) => accepted.push(p) });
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
    expect(calls.patchPage.mock.calls[1]).toEqual([PAGE, { version: 2, title: 'Typed' }]);
    expect(saver.titleOf(PAGE)).toBeUndefined();
    expect(accepted.at(-1)).toMatchObject({ title: 'Typed', version: 3 });

    calls.patchPage.mockRejectedValueOnce(stale(pageRow({ title: 'Theirs', version: 9 })));
    saver.queueTitle(pageRow({ version: 3 }), 'Mine');
    await saver.flushTitle(PAGE);
    expect(accepted.at(-1)).toMatchObject({ title: 'Theirs', version: 9 });
    expect(saver.titleOf(PAGE)).toBeUndefined();
  });

  it('a date set while a title waits goes with it in one write; a refused date is said as the date’s', async () => {
    fakeTimers();
    const { saver } = await fresh();
    saver.attach({ accept: () => {} });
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
    // A box that couldn't be saved: Not saved, whatever else is going (offline says why the rest waits)
    expect(saveState('unsaved', { online: true, saving: 2 })).toBe('unsaved');
    expect(saveState('unsaved', { online: false, saving: 0 })).toBe('offline');
  });
});

describe('the saver, tabs and boxes gone elsewhere', () => {
  it('two tabs keep their own pending parts of a box: a move saved in one never drops text waiting in the other, which the next tab sends once it closes', async () => {
    fakeTimers();
    const factory = new IDBFactory();
    const a = new Saver({ store: await openPendingStore(factory), tab: 'A' });
    const b = new Saver({ store: await openPendingStore(factory), tab: 'B' });
    const parts = async () => (await (await openPendingStore(factory)).all()).map((p) => [p.key, p.tab, (p.record as { doc?: unknown }).doc ?? null]).sort();

    // Both offline: A types in the box, B moves it; neither replaces the other's part
    calls.doc.mockRejectedValue(offline());
    calls.geometry.mockRejectedValue(offline());
    a.queueDoc(box('x'), para('typed in A'));
    b.queueGeometry(box('x'), at(64));
    await vi.advanceTimersByTimeAsync(0);
    await Promise.all([a.persisted(), b.persisted()]);
    expect(await parts()).toEqual([
      ['box:x', 'A', para('typed in A')],
      ['box:x', 'B', null],
    ]);

    // B's move saves (A's text still in its typing pause): only B's part goes
    calls.geometry.mockReset().mockImplementation(savedGeometry);
    b.retryAll();
    await vi.advanceTimersByTimeAsync(0);
    expect(b.hasPending('x')).toBe(false);
    await b.persisted();
    expect(await parts()).toEqual([['box:x', 'A', para('typed in A')]]);

    // A closes before its text went: the next tab to open sends it, and the store empties
    calls.doc.mockReset().mockImplementation(savedDoc);
    const c = new Saver({ store: await openPendingStore(factory), tab: 'C' });
    await c.restore();
    await c.flush();
    expect(calls.doc.mock.calls).toEqual([['x', { doc: para('typed in A'), docVersion: 0 }]]);
    await c.persisted();
    expect(await parts()).toEqual([]);
  });

  it('a box deleted in another tab while text typed here is unsaved comes back as a conflict copy where it was; with nothing unsaved it stays deleted', async () => {
    fakeTimers();
    const { saver } = await fresh();
    const { log, sink } = watcher();
    saver.watch(PAGE, sink);
    calls.doc.mockRejectedValue(offline());
    calls.geometry.mockRejectedValue(offline());
    calls.create.mockImplementation(made);

    saver.queueDoc(box('a', { x: 40, y: 80, width: 200, z: 2 }), para('typed here'));
    const typedAt = Date.now();
    await vi.advanceTimersByTimeAsync(DOC_DEBOUNCE_MS + 60_000);
    saver.hear({ type: 'delete', entity: 'box', id: 'a' });
    expect(saver.hasPending('a')).toBe(false);
    expect(log.replaced).toHaveLength(1);
    const [from, copy] = log.replaced[0];
    expect(from).toBe('a');
    expect(copy).toMatchObject({ pageId: PAGE, x: 40, y: 80, width: 200, z: 2, doc: para('typed here'), conflictOf: 'a' });
    expect(copy.id).not.toBe('a');
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.create.mock.calls).toEqual([[{ id: copy.id, pageId: PAGE, x: 40, y: 80, width: 200, z: 2, doc: para('typed here'), conflictOf: 'a' }]]);
    // The chip says when the text was typed here, not when the copy reached the server
    expect(saver.copyEditedAt(copy.id)).toBe(new Date(typedAt).toISOString());
    expect(log.deleted).toEqual([]);

    // Only a move waiting: nothing of the text is lost, so it stays deleted
    saver.queueGeometry(box('b'), at(64));
    await vi.advanceTimersByTimeAsync(0);
    saver.hear({ type: 'delete', entity: 'box', id: 'b' });
    expect(log.deleted).toEqual(['b']);
    expect(saver.hasPending('b')).toBe(false);

    // The delete heard as a 404 on the text's own write: the same
    calls.doc.mockReset().mockRejectedValue(new ApiError(404, { error: 'not_found' }));
    saver.queueDoc(box('c', { x: 8, y: 300 }), para('typed before the 404'));
    await saver.flush('c');
    expect(log.replaced.map(([f, c]) => [f, c.doc, c.y])).toEqual([
      ['a', para('typed here'), 80],
      ['c', para('typed before the 404'), 300],
    ]);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.create).toHaveBeenCalledTimes(2);
  });

  it('a conflict copy says when its text was typed here, even when it reached the server much later (and after a reload)', async () => {
    fakeTimers();
    const store = memoryStore();
    const saver = new Saver({ store, tab: 't' });
    calls.doc.mockRejectedValueOnce(offline()).mockRejectedValueOnce(offline()).mockRejectedValueOnce(stale(box('a', { docVersion: 3, doc: para('theirs') })));
    calls.create.mockImplementation(made);
    saver.queueDoc(box('a'), para('mine'));
    const typedAt = new Date(Date.now()).toISOString();
    await vi.advanceTimersByTimeAsync(DOC_DEBOUNCE_MS + 1000 + 2000);
    expect(calls.create).toHaveBeenCalledTimes(1);
    const copy = calls.create.mock.calls[0][0] as BoxCreate;
    expect(saver.copyEditedAt(copy.id)).toBe(typedAt);
    expect(new Saver({ store, tab: 't' }).copyEditedAt(copy.id)).toBe(typedAt);

    // Kept or deleted, it is no longer a copy: forgotten
    saver.hear(upsert(box(copy.id, { ...copy, conflictOf: null })));
    expect(saver.copyEditedAt(copy.id)).toBeUndefined();
  });

  it('two tabs’ conflict copies keep their times side by side, and each tab shows the other’s', async () => {
    fakeTimers();
    // Both tabs open before either makes a copy
    const a = new Saver({ store: memoryStore(), tab: 'A' });
    const b = new Saver({ store: memoryStore(), tab: 'B' });
    calls.create.mockImplementation(made);
    calls.doc.mockRejectedValueOnce(stale(box('x', { docVersion: 3, doc: para('theirs') })));
    a.queueDoc(box('x'), para('from A'));
    const aTyped = new Date(Date.now()).toISOString();
    await vi.advanceTimersByTimeAsync(DOC_DEBOUNCE_MS);
    await vi.advanceTimersByTimeAsync(5000);
    calls.doc.mockRejectedValueOnce(stale(box('y', { docVersion: 3, doc: para('theirs') })));
    b.queueDoc(box('y'), para('from B'));
    const bTyped = new Date(Date.now()).toISOString();
    await vi.advanceTimersByTimeAsync(DOC_DEBOUNCE_MS);
    const [fromA, fromB] = calls.create.mock.calls.map((c) => c[0] as BoxCreate);
    expect([fromA.conflictOf, fromB.conflictOf]).toEqual(['x', 'y']);

    // Neither tab's note of its copy replaced the other's
    const later = new Saver({ store: memoryStore(), tab: 'C' });
    expect([later.copyEditedAt(fromA.id), later.copyEditedAt(fromB.id)]).toEqual([aTyped, bTyped]);
    // A copy made in the other tab shows its time here once it is heard of
    b.hear(upsert(box(fromA.id, { ...fromA })));
    expect(b.copyEditedAt(fromA.id)).toBe(aTyped);
    // One tab forgetting its copy leaves the other's
    a.hear(upsert(box(fromA.id, { ...fromA, conflictOf: null })));
    expect(new Saver({ store: memoryStore(), tab: 'D' }).copyEditedAt(fromB.id)).toBe(bTyped);
  });

  it('an offline title goes with the version it was typed on, so a newer rename elsewhere wins', async () => {
    fakeTimers();
    const { saver } = await fresh();
    const accepted: Page[] = [];
    saver.attach({ accept: (p) => accepted.push(p) });
    const theirs = pageRow({ title: 'Renamed elsewhere', version: 5 });
    calls.patchPage.mockRejectedValueOnce(offline()).mockImplementation(async (_id: string, body: { version: number }) => {
      if (body.version !== 5) throw stale(theirs);
      return pageRow({ ...body, version: 6 });
    });
    saver.queueTitle(pageRow({ version: 2 }), 'Typed offline');
    await vi.advanceTimersByTimeAsync(TITLE_DEBOUNCE_MS);
    // Meanwhile renamed in another tab (version 5); typed on here
    saver.queueTitle(pageRow({ version: 5 }), 'Typed offline, more');
    await vi.advanceTimersByTimeAsync(TITLE_DEBOUNCE_MS + RETRY_MS[0]);
    expect(calls.patchPage.mock.calls.map((c) => (c[1] as { version: number }).version)).toEqual([2, 2]);
    expect(accepted.at(-1)).toEqual(theirs);
    expect(saver.titleOf(PAGE)).toBeUndefined();
    expect(saver.hasAnyPending()).toBe(false);
  });

  it('an answer for a box forgotten meanwhile is dropped, and its failure is not kept (the status doesn’t stick on Offline)', async () => {
    fakeTimers();
    const { saver } = await fresh();
    const { log, sink } = watcher();
    saver.watch(PAGE, sink);
    const out = deferred<Box>();
    calls.geometry.mockReturnValueOnce(out.promise);
    saver.queueGeometry(box('g'), at(64));
    await vi.advanceTimersByTimeAsync(0);
    saver.hear({ type: 'delete', entity: 'box', id: 'g' });
    out.resolve(box('g', { x: 64, geomVersion: 1 }));
    await vi.advanceTimersByTimeAsync(0);
    expect(log.server).toEqual([]);
    expect(log.built).toEqual([]);

    const lost = deferred<Box>();
    calls.geometry.mockReturnValueOnce(lost.promise);
    saver.queueGeometry(box('h'), at(64));
    await vi.advanceTimersByTimeAsync(0);
    saver.hear({ type: 'delete', entity: 'box', id: 'h' });
    lost.reject(offline());
    await vi.advanceTimersByTimeAsync(0);
    expect(saver.status).toBe('saved');
    await vi.advanceTimersByTimeAsync(120_000);
    expect(calls.geometry).toHaveBeenCalledTimes(2);
  });

  it('a page renamed in the page list goes through the saver: kept while offline, then sent', async () => {
    const { renamePage } = await import('../src/nav/actions.ts');
    const { saver: appSaver } = await import('../src/sync/saver.svelte.ts');
    calls.patchPage.mockRejectedValue(offline());
    void renamePage(pageRow({ version: 3 }), 'Renamed in the list');
    await vi.waitFor(() => expect(calls.patchPage).toHaveBeenCalledTimes(1));
    expect(calls.patchPage.mock.calls[0]).toEqual([PAGE, { version: 3, title: 'Renamed in the list' }]);
    expect(appSaver.titleOf(PAGE)).toBe('Renamed in the list');
    await vi.waitFor(() => expect(appSaver.status).toBe('offline'));
    expect(appSaver.hasAnyPending()).toBe(true);
    calls.patchPage.mockReset().mockImplementation(async (id: string, body: { version: number; title: string }) => pageRow({ id, ...body, version: 4 }));
    appSaver.retryAll();
    await vi.waitFor(() => expect(appSaver.hasAnyPending()).toBe(false));
    expect(appSaver.titleOf(PAGE)).toBeUndefined();
  });
});

/** Web Locks as a browser keeps them across its tabs: one holder per name, `ifAvailable`, and a tab's lock let go when it closes. */
class FakeLocks {
  private held = new Set<string>();
  private waiting = new Map<string, Array<() => void>>();

  async request(name: string, a: unknown, b?: unknown): Promise<unknown> {
    const options = (typeof a === 'function' ? {} : a) as { ifAvailable?: boolean };
    const cb = (typeof a === 'function' ? a : b) as (lock: { name: string } | null) => unknown;
    if (this.held.has(name)) {
      if (options.ifAvailable) return cb(null);
      await new Promise<void>((resolve) => this.waiting.set(name, [...(this.waiting.get(name) ?? []), resolve]));
    }
    this.held.add(name);
    try {
      return await cb({ name });
    } finally {
      this.release(name);
    }
  }

  async query() {
    return { held: [...this.held].map((name) => ({ name })) };
  }

  /** The tab holding it closed. */
  close(tab: string): void {
    this.release(`daedalus:tab:${tab}`);
  }

  private release(name: string): void {
    const next = this.waiting.get(name)?.shift();
    if (next) next();
    else this.held.delete(name);
  }
}

describe('the saver, hardened', () => {
  let locks: FakeLocks;
  const withLocks = () => {
    locks = new FakeLocks();
    vi.stubGlobal('navigator', { locks });
  };
  afterEach(() => vi.unstubAllGlobals());

  const partsIn = async (factory: IDBFactory) =>
    (await (await openPendingStore(factory)).all()).map((p) => [p.key, p.tab, (p.record as { doc?: unknown }).doc ?? null]);
  const notFound = () => new ApiError(404, { error: 'not_found' });
  /** A tab that closes next: its writes are refused without a retry (a retry would go on in a test, not in a closed tab). */
  const closing = () => new ApiError(401, { error: 'unauthorized' });
  /** Boot a saver as its tab opens (the wait for a busy tab id runs on fake time). */
  async function boot(...savers: InstanceType<typeof Saver>[]) {
    const booted = Promise.all(savers.map((s) => s.restore()));
    await vi.advanceTimersByTimeAsync(1000);
    await booted;
  }

  it('a duplicated tab (its session copied, tab id and all) takes a new id: its changes never replace the original tab’s; a reload keeps its id', async () => {
    fakeTimers();
    withLocks();
    const factory = new IDBFactory();
    const a = new Saver({ store: await openPendingStore(factory), tab: 'T' });
    const b = new Saver({ store: await openPendingStore(factory), tab: 'T' });
    await boot(a, b);
    expect(a.tab).toBe('T');
    expect(b.tab).not.toBe('T');
    expect(sessionStorage.getItem('daedalus:tab')).toBe(b.tab);

    // Both offline: A types in the box, B moves it; two parts
    calls.doc.mockRejectedValue(closing());
    calls.geometry.mockRejectedValue(offline());
    a.queueDoc(box('x'), para('typed in A'));
    b.queueGeometry(box('x'), at(64));
    await vi.advanceTimersByTimeAsync(0);
    await Promise.all([a.persisted(), b.persisted()]);
    expect((await partsIn(factory)).sort()).toEqual(
      [
        ['box:x', 'T', para('typed in A')],
        ['box:x', b.tab, null],
      ].sort()
    );

    // A closes; B's move saves: A's text is still there, for the next tab to send
    locks.close('T');
    calls.geometry.mockReset().mockImplementation(savedGeometry);
    b.retryAll();
    await vi.advanceTimersByTimeAsync(0);
    await b.persisted();
    expect(await partsIn(factory)).toEqual([['box:x', 'T', para('typed in A')]]);
    calls.doc.mockReset().mockImplementation(savedDoc);
    // (Its id free, the next tab doesn't wait: no time passes, A's typing pause never ends)
    const c = new Saver({ store: await openPendingStore(factory), tab: 'C' });
    await c.restore();
    await c.flush();
    expect(calls.doc.mock.calls).toEqual([['x', { doc: para('typed in A'), docVersion: 0 }]]);

    // A reload: the session's id is free again, and kept
    sessionStorage.setItem('daedalus:tab', 'R');
    const reloaded = new Saver({ store: memoryStore() });
    await reloaded.restore();
    expect(reloaded.tab).toBe('R');
  });

  it('without Web Locks every page load is a new tab: a copied session id is never shared', async () => {
    vi.stubGlobal('navigator', {});
    sessionStorage.setItem('daedalus:tab', 'copied');
    const one = new Saver({ store: memoryStore() });
    const two = new Saver({ store: memoryStore() });
    await Promise.all([one.restore(), two.restore()]);
    expect(one.tab).not.toBe('copied');
    expect(two.tab).not.toBe('copied');
    expect(one.tab).not.toBe(two.tab);
  });

  it('two tabs closed while the server was down, text typed in one and the box deleted later in the other: the delete goes, the text stays as a copy in its place', async () => {
    fakeTimers();
    const factory = new IDBFactory();
    for (const fn of Object.values(calls)) fn.mockRejectedValue(offline());
    const a = new Saver({ store: await openPendingStore(factory), tab: 'A' });
    const b = new Saver({ store: await openPendingStore(factory), tab: 'B' });
    a.queueDoc(box('x', { x: 40, y: 80, width: 200, z: 2 }), para('typed in A'));
    // Typed and then deleted in one tab: deleted on purpose, nothing kept
    a.queueDoc(box('y'), para('typed, then deleted'));
    await vi.advanceTimersByTimeAsync(DOC_DEBOUNCE_MS + 1000);
    a.removeBox(box('y'));
    b.removeBox(box('x', { x: 40, y: 80, width: 200, z: 2 }));
    await vi.advanceTimersByTimeAsync(0);
    await Promise.all([a.persisted(), b.persisted()]);

    for (const fn of Object.values(calls)) fn.mockReset();
    calls.remove.mockResolvedValue({ ok: true });
    calls.create.mockImplementation(made);
    const c = new Saver({ store: await openPendingStore(factory), tab: 'C' });
    await c.restore();
    await c.flush();
    expect(calls.remove.mock.calls.map((call) => call[0]).sort()).toEqual(['x', 'y']);
    expect(calls.create.mock.calls.map((call) => call[0])).toEqual([
      expect.objectContaining({ x: 40, y: 80, width: 200, z: 2, doc: para('typed in A'), conflictOf: 'x' }),
    ]);
    expect(calls.doc).not.toHaveBeenCalled();
  });

  it('two closed tabs’ different texts for one box: the newest goes to the box, the other is a copy 24 px right of it; a create the server already had is no copy', async () => {
    fakeTimers();
    const factory = new IDBFactory();
    const where = { x: 100, y: 40, width: 300, z: 2 };
    for (const fn of Object.values(calls)) fn.mockRejectedValue(offline());
    const a = new Saver({ store: await openPendingStore(factory), tab: 'A' });
    const b = new Saver({ store: await openPendingStore(factory), tab: 'B' });
    a.queueDoc(box('x', where), para('from A'));
    // A made a box; its create went out (its answer lost); B saw it made and moved it
    a.createBox({ id: 'n', pageId: PAGE, x: 8, y: 8, width: null, z: 0, doc: para('made in A') });
    await vi.advanceTimersByTimeAsync(DOC_DEBOUNCE_MS + 1000);
    b.queueDoc(box('x', where), para('from B'));
    b.queueGeometry(box('n', { x: 8, y: 8, doc: para('made in A'), docVersion: 1, geomVersion: 1 }), at(200, 8));
    await vi.advanceTimersByTimeAsync(DOC_DEBOUNCE_MS);
    await Promise.all([a.persisted(), b.persisted()]);
    expect(calls.create).toHaveBeenCalled();

    for (const fn of Object.values(calls)) fn.mockReset();
    calls.create.mockImplementation(made);
    calls.doc.mockImplementation(savedDoc);
    calls.geometry.mockImplementation(savedGeometry);
    const c = new Saver({ store: await openPendingStore(factory), tab: 'C' });
    await c.restore();
    await c.flush();
    expect(calls.doc.mock.calls).toEqual([['x', { doc: para('from B'), docVersion: 0 }]]);
    expect(calls.geometry.mock.calls).toEqual([['n', { ...at(200, 8), geomVersion: 1 }]]);
    expect(calls.create.mock.calls.map((call) => call[0])).toEqual([
      expect.objectContaining({ x: 100 + 300 + 24, y: 40, width: 300, z: 3, doc: para('from A'), conflictOf: 'x' }),
    ]);
  });

  it('two tabs booting at once take a closed tab’s part once: a box deleted meanwhile comes back as one copy, not two', async () => {
    fakeTimers();
    withLocks();
    const factory = new IDBFactory();
    calls.doc.mockRejectedValue(closing());
    const closed = new Saver({ store: await openPendingStore(factory), tab: 'closed' });
    await boot(closed);
    closed.queueDoc(box('x'), para('typed before closing'));
    await vi.advanceTimersByTimeAsync(DOC_DEBOUNCE_MS);
    await closed.persisted();
    locks.close('closed');

    calls.doc.mockReset().mockRejectedValue(notFound());
    calls.create.mockImplementation(made);
    const a = new Saver({ store: await openPendingStore(factory), tab: 'A' });
    const b = new Saver({ store: await openPendingStore(factory), tab: 'B' });
    await boot(a, b);
    await Promise.all([a.flush(), b.flush()]);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.doc).toHaveBeenCalledTimes(1);
    expect(calls.create.mock.calls.map((call) => call[0])).toEqual([expect.objectContaining({ doc: para('typed before closing'), conflictOf: 'x' })]);
  });

  it('a title waiting while this browser moved the page (its version moved, its title didn’t) goes again on the new version; one renamed elsewhere loses; the date the same', async () => {
    fakeTimers();
    const { saver } = await fresh();
    const accepted: Page[] = [];
    saver.attach({ accept: (p) => accepted.push(p) });
    const D1 = '2026-12-01T09:00:00.000Z';
    const D2 = '2026-12-02T09:00:00.000Z';
    const answer = async (id: string, body: { version: number }) => pageRow({ id, ...body, version: body.version + 1 });

    // Moved here meanwhile: version 5, the title as it was
    calls.patchPage.mockRejectedValueOnce(stale(pageRow({ version: 5, sectionId: 'moved' }))).mockImplementation(answer);
    saver.queueTitle(pageRow({ version: 2 }), 'Mine');
    await saver.flushTitle(PAGE);
    expect(calls.patchPage.mock.calls).toEqual([
      [PAGE, { version: 2, title: 'Mine' }],
      [PAGE, { version: 5, title: 'Mine' }],
    ]);
    expect(accepted.at(-1)).toMatchObject({ title: 'Mine', version: 6 });
    expect(saver.titleOf(PAGE)).toBeUndefined();

    // A date, the page renamed elsewhere meanwhile (not its date): the date still goes
    calls.patchPage.mockReset().mockRejectedValueOnce(stale(pageRow({ version: 8, title: 'Renamed elsewhere' }))).mockImplementation(answer);
    saver.queueDate(pageRow({ version: 6, pageDate: T }), D1);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.patchPage.mock.calls).toEqual([
      [PAGE, { version: 6, pageDate: D1 }],
      [PAGE, { version: 8, pageDate: D1 }],
    ]);
    expect(saver.hasAnyPending()).toBe(false);

    // Title and date waiting; the title changed elsewhere, the date didn't: theirs for the title, the date goes
    calls.patchPage.mockReset().mockRejectedValueOnce(stale(pageRow({ version: 12, title: 'Theirs', pageDate: T }))).mockImplementation(answer);
    saver.queueTitle(pageRow({ version: 9, title: 'A page', pageDate: T }), 'Also mine');
    saver.queueDate(pageRow({ version: 9, title: 'A page', pageDate: T }), D2);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.patchPage.mock.calls).toEqual([
      [PAGE, { version: 9, title: 'Also mine', pageDate: D2 }],
      [PAGE, { version: 12, pageDate: D2 }],
    ]);
    expect(accepted.some((p) => p.title === 'Theirs')).toBe(true);
    expect(saver.titleOf(PAGE)).toBeUndefined();

    // The date changed elsewhere too: the server's copy wins, nothing goes again
    calls.patchPage.mockReset().mockRejectedValueOnce(stale(pageRow({ version: 20, pageDate: D1 }))).mockImplementation(answer);
    saver.queueDate(pageRow({ version: 13, pageDate: T }), D2);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.patchPage).toHaveBeenCalledTimes(1);
    expect(accepted.at(-1)).toMatchObject({ version: 20, pageDate: D1 });
    expect(saver.hasAnyPending()).toBe(false);
  });

  it('a conflict copy says when its text was typed, not when its box was last moved', async () => {
    fakeTimers();
    const { saver } = await fresh();
    calls.doc.mockRejectedValue(offline());
    calls.geometry.mockImplementation(savedGeometry);
    calls.create.mockImplementation(made);
    saver.queueDoc(box('a'), para('mine'));
    const typedAt = new Date(Date.now()).toISOString();
    await vi.advanceTimersByTimeAsync(DOC_DEBOUNCE_MS + 60_000);
    saver.queueGeometry(box('a'), at(64));
    await vi.advanceTimersByTimeAsync(60_000);
    // And one deleted elsewhere, moved after its text was typed
    saver.queueDoc(box('b'), para('mine too'));
    const typedB = new Date(Date.now()).toISOString();
    await vi.advanceTimersByTimeAsync(DOC_DEBOUNCE_MS + 60_000);
    saver.queueGeometry(box('b'), at(96));
    await vi.advanceTimersByTimeAsync(0);

    calls.doc.mockReset().mockImplementation(async (id: string) => {
      throw id === 'a' ? stale(box('a', { docVersion: 3, doc: para('theirs') })) : offline();
    });
    saver.retryAll();
    await vi.advanceTimersByTimeAsync(0);
    saver.hear({ type: 'delete', entity: 'box', id: 'b' });
    await vi.advanceTimersByTimeAsync(0);
    const copies = calls.create.mock.calls.map((call) => call[0] as BoxCreate);
    expect(copies.map((c) => [c.conflictOf, saver.copyEditedAt(c.id)]).sort()).toEqual([
      ['a', typedAt],
      ['b', typedB],
    ]);
  });
});

describe('the saver and a restored backup', () => {
  /** A saver on a store in memory, the store kept to look into. */
  function inMemory() {
    const store = memoryStore();
    return { saver: new Saver({ store, tab: 'tab-1' }), store };
  }

  it('drops what was waiting at the reset: no text, create, move, title or delete from before it is sent, and the store keeps none of it', async () => {
    fakeTimers();
    const { saver, store } = inMemory();
    calls.create.mockRejectedValue(offline());
    calls.geometry.mockRejectedValue(offline());
    calls.remove.mockRejectedValue(offline());
    calls.doc.mockImplementation(savedDoc);
    calls.patchPage.mockImplementation(async (_id: string, body: Partial<Page>) => pageRow(body));

    // Offline: a create the server hasn't confirmed, a move and a delete, all to go again; text waiting for its typing pause, and a title
    saver.createBox({ id: 'new', pageId: PAGE, x: 16, y: 16, width: null, z: 0, doc: para('made before') });
    saver.queueGeometry(box('b', { geomVersion: 2 }), at(300));
    saver.removeBox(box('c'));
    await vi.advanceTimersByTimeAsync(0);
    expect([calls.create, calls.geometry, calls.remove].map((c) => c.mock.calls.length)).toEqual([1, 1, 1]);
    saver.queueDoc(box('a', { docVersion: 3 }), para('typed before'));
    saver.queueTitle(pageRow(), 'Title before');
    await saver.persisted();
    expect((await store.all()).map((p) => p.key).sort()).toEqual(['box:a', 'box:b', 'box:c', 'box:new', `page:${PAGE}`]);
    expect(saver.status).toBe('offline');

    saver.hear({ type: 'reset' });
    expect(saver.hasAnyPending()).toBe(false);
    expect(saver.unconfirmed('new')).toBe(false);
    expect(saver.titleOf(PAGE)).toBeUndefined();
    expect(saver.status).toBe('saved');

    // Long after every pause and retry: nothing from before the reset went
    await vi.advanceTimersByTimeAsync(RETRY_MS.reduce((a, b) => a + b, 0) + DOC_DEBOUNCE_MS + TITLE_DEBOUNCE_MS);
    expect([calls.create, calls.geometry, calls.remove].map((c) => c.mock.calls.length)).toEqual([1, 1, 1]);
    expect(calls.doc).not.toHaveBeenCalled();
    expect(calls.patchPage).not.toHaveBeenCalled();
    await saver.persisted();
    expect(await store.all()).toEqual([]);
  });

  it('what this tab took over from a closed tab goes too, from the store as well', async () => {
    const { saver, store } = await fresh();
    calls.doc.mockRejectedValue(offline());
    const left = {
      kind: 'box' as const,
      id: 'a',
      pageId: PAGE,
      tab: 'closed-tab',
      create: null,
      onServer: 'yes' as const,
      doc: para('left by a closed tab'),
      docBase: 2,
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
    await store.put('closed-tab', left);
    await saver.restore();
    await vi.waitFor(() => expect(calls.doc).toHaveBeenCalledTimes(1));

    saver.hear({ type: 'reset' });
    await saver.persisted();
    expect(await store.all()).toEqual([]);
    await saver.flush();
    expect(calls.doc).toHaveBeenCalledTimes(1);
  });

  it('a change made right after the reset is saved as usual', async () => {
    const { saver, store } = inMemory();
    calls.doc.mockImplementation(savedDoc);
    calls.create.mockImplementation(made);
    saver.queueDoc(box('a', { docVersion: 3 }), para('typed before'));
    saver.hear({ type: 'reset' });

    saver.queueDoc(box('a', { docVersion: 1, doc: para('As it was') }), para('typed after'));
    saver.createBox({ id: 'after', pageId: PAGE, x: 16, y: 200, width: null, z: 1, doc: para('made after') });
    await saver.flush();
    expect(calls.doc.mock.calls).toEqual([['a', { doc: para('typed after'), docVersion: 1 }]]);
    expect(calls.create.mock.calls.map((c) => (c[0] as BoxCreate).id)).toEqual(['after']);
    expect(saver.hasAnyPending()).toBe(false);
    await saver.persisted();
    expect(await store.all()).toEqual([]);
  });

  it('a write on its way at the reset: its answer changes nothing, and a change made after it still goes', async () => {
    const { saver } = inMemory();
    const { log, sink } = watcher();
    saver.watch(PAGE, sink);
    const out = deferred<Box>();
    calls.doc.mockReturnValueOnce(out.promise).mockImplementation(savedDoc);
    saver.queueDoc(box('a', { docVersion: 3 }), para('typed before'));
    void saver.flush('a');
    await vi.waitFor(() => expect(calls.doc).toHaveBeenCalledTimes(1));

    saver.hear({ type: 'reset' });
    saver.queueDoc(box('a', { docVersion: 1, doc: para('As it was') }), para('typed after'));
    const flushed = saver.flush('a');
    out.resolve(box('a', { docVersion: 4, doc: para('typed before') }));
    await flushed;
    expect(calls.doc.mock.calls[1]).toEqual(['a', { doc: para('typed after'), docVersion: 1 }]);
    // The old write's answer told the page nothing
    expect(log.built.map((b) => b.versions.doc)).toEqual([2]);
    expect(saver.hasPending('a')).toBe(false);
  });
});
