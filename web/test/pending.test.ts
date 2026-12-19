import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import {
  memoryStore,
  openPendingStore,
  openPendingStoreInWorker,
  pendingKey,
  serveStore,
  workerStore,
  type PendingStore,
  type StorePort,
} from '../src/sync/pending.ts';

type Rec = { kind: 'box' | 'page'; id: string; text?: string };

const sorted = <T extends { key: string; tab: string }>(parts: T[]) => [...parts].sort((a, b) => (a.key + a.tab).localeCompare(b.key + b.tab));

/** What IndexedDB holds under a key, read as another tab would. */
function raw(factory: IDBFactory, key: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const open = factory.open('daedalus');
    open.onsuccess = () => {
      const get = open.result.transaction('pending').objectStore('pending').get(key);
      get.onsuccess = () => {
        resolve(get.result);
        open.result.close();
      };
      get.onerror = () => reject(get.error);
    };
    open.onerror = () => reject(open.error);
  });
}

/** A worker in this process: serveStore at the far end of a channel whose messages are copied and arrive a moment later. */
function workerChannel(factory: IDBFactory | undefined): StorePort {
  const deliver = (to: StorePort, message: unknown) => setTimeout(() => to.onmessage?.({ data: structuredClone(message) } as MessageEvent));
  const page: StorePort = { onmessage: null, postMessage: (message) => deliver(worker, message) };
  const worker: StorePort = { onmessage: null, postMessage: (message) => deliver(page, message) };
  serveStore(worker, factory);
  return page;
}

describe('the pending store', () => {
  it('keeps records in IndexedDB "daedalus", store "pending", keyed kind:id, across opens', async () => {
    const factory = new IDBFactory();
    const store = await openPendingStore<Rec>(factory);
    expect(store.persistent).toBe(true);
    await store.put('t1', { kind: 'box', id: 'a', text: 'one' });
    await store.put('t1', { kind: 'page', id: 'a', text: 'title' });
    await store.put('t1', { kind: 'box', id: 'a', text: 'two' });

    const again = await openPendingStore<Rec>(factory);
    expect(sorted(await again.all())).toEqual([
      { key: 'box:a', tab: 't1', record: { kind: 'box', id: 'a', text: 'two' } },
      { key: 'page:a', tab: 't1', record: { kind: 'page', id: 'a', text: 'title' } },
    ]);
    // The records are where other code (and other tabs) look for them
    expect(await raw(factory, pendingKey('box', 'a'))).toEqual({ kind: 'box', id: 'a', parts: { t1: { kind: 'box', id: 'a', text: 'two' } } });

    await again.delete('box:a', ['t1']);
    await again.delete('page:a', ['t1']);
    expect(await store.all()).toEqual([]);
    expect(await raw(factory, 'box:a')).toBeUndefined();
  });

  it('two tabs keep their own parts of one record: neither replaces nor deletes the other’s', async () => {
    const factory = new IDBFactory();
    const stores: Array<[string, PendingStore<Rec>, PendingStore<Rec>]> = [
      ['IndexedDB', await openPendingStore<Rec>(factory), await openPendingStore<Rec>(factory)],
      ['worker', await workerStore<Rec>(workerChannel(factory)), await workerStore<Rec>(workerChannel(factory))],
      ['memory', memoryStore<Rec>(), memoryStore<Rec>()],
    ];
    for (const [name, a, other] of stores) {
      // Both tabs' connections (one store object in memory)
      const b = name === 'memory' ? a : other;
      // Written at the same moment from both: each read-change-write is whole
      await Promise.all([a.put('A', { kind: 'box', id: 'x', text: 'typed in A' }), b.put('B', { kind: 'box', id: 'x', text: 'moved in B' })]);
      expect(sorted(await a.all()), name).toEqual([
        { key: 'box:x', tab: 'A', record: { kind: 'box', id: 'x', text: 'typed in A' } },
        { key: 'box:x', tab: 'B', record: { kind: 'box', id: 'x', text: 'moved in B' } },
      ]);
      // B's change saved: only B's part goes
      await b.delete('box:x', ['B']);
      expect(await a.all(), name).toEqual([{ key: 'box:x', tab: 'A', record: { kind: 'box', id: 'x', text: 'typed in A' } }]);
      // A third tab takes over A's part (A closed) in one write
      await b.put('C', { kind: 'box', id: 'x', text: 'typed in A' }, ['A']);
      expect(await a.all(), name).toEqual([{ key: 'box:x', tab: 'C', record: { kind: 'box', id: 'x', text: 'typed in A' } }]);
      await a.delete('box:x', ['C']);
      expect(await a.all(), name).toEqual([]);
    }
  });

  it('falls back to memory when indexedDB is missing and reports persistent=false', async () => {
    vi.stubGlobal('indexedDB', undefined);
    let store;
    try {
      store = await openPendingStore<Rec>();
    } finally {
      vi.unstubAllGlobals();
    }
    expect(store.persistent).toBe(false);
    await store.put('t', { kind: 'box', id: 'b', text: 'kept while the tab is open' });
    expect(await store.all()).toEqual([{ key: 'box:b', tab: 't', record: { kind: 'box', id: 'b', text: 'kept while the tab is open' } }]);
    await store.delete('box:b', ['t']);
    expect(await store.all()).toEqual([]);

    // An IndexedDB that refuses to open is the same as none
    const refusing = { open: () => { throw new DOMException('denied', 'SecurityError'); } } as unknown as IDBFactory;
    expect((await openPendingStore<Rec>(refusing)).persistent).toBe(false);
    expect(memoryStore().persistent).toBe(false);
  });

  it('in a worker: the records are where the page’s own store finds them, each write in the order made', async () => {
    const factory = new IDBFactory();
    const store = await workerStore<Rec>(workerChannel(factory));
    expect(store.persistent).toBe(true);
    // Typed fast: writes not waited for, the newest last
    await Promise.all(['o', 'on', 'one'].map((text) => store.put('t1', { kind: 'box', id: 'a', text })));
    await store.put('t1', { kind: 'page', id: 'a', text: 'title' });
    expect(await raw(factory, 'box:a')).toEqual({ kind: 'box', id: 'a', parts: { t1: { kind: 'box', id: 'a', text: 'one' } } });
    const direct = await openPendingStore<Rec>(factory);
    expect(sorted(await direct.all())).toEqual(sorted(await store.all()));
    expect(sorted(await store.all())).toEqual([
      { key: 'box:a', tab: 't1', record: { kind: 'box', id: 'a', text: 'one' } },
      { key: 'page:a', tab: 't1', record: { kind: 'page', id: 'a', text: 'title' } },
    ]);
    await store.delete('box:a', ['t1']);
    expect(await raw(factory, 'box:a')).toBeUndefined();
  });

  it('a worker without IndexedDB, or one that never answers, is given up on; the app’s store then opens on the page', async () => {
    await expect(workerStore<Rec>(workerChannel(undefined))).rejects.toThrow('No IndexedDB');

    vi.useFakeTimers();
    try {
      const silent: StorePort = { onmessage: null, postMessage: () => {} };
      const opening = workerStore<Rec>(silent);
      const failed = expect(opening).rejects.toThrow('didn’t answer');
      await vi.advanceTimersByTimeAsync(5000);
      await failed;
    } finally {
      vi.useRealTimers();
    }

    // A worker that goes: what was waiting fails (the saver then says changes only last while the tab is open)
    let stop!: (error: unknown) => void;
    const port = workerChannel(new IDBFactory());
    const store = await workerStore<Rec>(port, (fail) => (stop = fail));
    port.postMessage = () => {};
    const waiting = store.put('t1', { kind: 'box', id: 'a', text: 'lost with the worker' });
    stop(new Error('The worker stopped'));
    await expect(waiting).rejects.toThrow('The worker stopped');

    // No Worker here (jsdom): the page's own IndexedDB store
    expect(typeof Worker).toBe('undefined');
    const fallback = await openPendingStoreInWorker<Rec>();
    expect(fallback.persistent).toBe(true);
    await fallback.put('t1', { kind: 'box', id: 'z', text: 'here' });
    expect(await (await openPendingStore<Rec>()).all()).toContainEqual({ key: 'box:z', tab: 't1', record: { kind: 'box', id: 'z', text: 'here' } });
    await fallback.delete('box:z', ['t1']);
  });

  it('a worker that has failed: every later ask fails at once, and nothing more is sent to it', async () => {
    let stop!: (error: unknown) => void;
    const port = workerChannel(new IDBFactory());
    const store = await workerStore<Rec>(port, (fail) => (stop = fail));
    // The worker is gone: nothing sent to it is answered
    const posted = vi.fn();
    port.postMessage = posted;
    stop(new Error('The worker stopped'));

    const settled = (ask: Promise<unknown>) =>
      Promise.race([ask.then(() => 'resolved', (error: Error) => error.message), new Promise((done) => setTimeout(() => done('still waiting'), 50))]);
    expect(await settled(store.put('t1', { kind: 'box', id: 'b', text: 'after the worker went' }))).toBe('The worker stopped');
    expect(await settled(store.all())).toBe('The worker stopped');
    expect(await settled(store.delete('box:b', ['t1']))).toBe('The worker stopped');
    expect(posted).not.toHaveBeenCalled();
  });
});
