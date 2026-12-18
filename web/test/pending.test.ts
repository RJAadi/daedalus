import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import { memoryStore, openPendingStore, pendingKey, type PendingStore } from '../src/sync/pending.ts';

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
    const stores: Array<[string, PendingStore<Rec>]> = [
      ['IndexedDB', await openPendingStore<Rec>(factory)],
      ['memory', memoryStore<Rec>()],
    ];
    for (const [name, a] of stores) {
      // Both tabs' connections (one store object in memory)
      const b = name === 'IndexedDB' ? await openPendingStore<Rec>(factory) : a;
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
});
