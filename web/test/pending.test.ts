import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import { memoryStore, openPendingStore, pendingKey } from '../src/sync/pending.ts';

type Rec = { kind: 'box' | 'page'; id: string; text?: string };

describe('the pending store', () => {
  it('keeps records in IndexedDB "daedalus", store "pending", keyed kind:id, across opens', async () => {
    const store = await openPendingStore<Rec>();
    expect(store.persistent).toBe(true);
    await store.put({ kind: 'box', id: 'a', text: 'one' });
    await store.put({ kind: 'page', id: 'a', text: 'title' });
    await store.put({ kind: 'box', id: 'a', text: 'two' });

    const again = await openPendingStore<Rec>();
    expect((await again.all()).sort((x, y) => x.kind.localeCompare(y.kind))).toEqual([
      { kind: 'box', id: 'a', text: 'two' },
      { kind: 'page', id: 'a', text: 'title' },
    ]);
    // The records are where other code (and other tabs) look for them
    const raw = await new Promise<unknown>((resolve, reject) => {
      const open = indexedDB.open('daedalus');
      open.onsuccess = () => {
        const get = open.result.transaction('pending').objectStore('pending').get(pendingKey('box', 'a'));
        get.onsuccess = () => resolve(get.result);
        get.onerror = () => reject(get.error);
      };
      open.onerror = () => reject(open.error);
    });
    expect(raw).toEqual({ kind: 'box', id: 'a', text: 'two' });

    await again.delete('box:a');
    await again.delete('page:a');
    expect(await store.all()).toEqual([]);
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
    await store.put({ kind: 'box', id: 'b', text: 'kept while the tab is open' });
    expect(await store.all()).toEqual([{ kind: 'box', id: 'b', text: 'kept while the tab is open' }]);
    await store.delete('box:b');
    expect(await store.all()).toEqual([]);

    // An IndexedDB that refuses to open is the same as none
    const refusing = { open: () => { throw new DOMException('denied', 'SecurityError'); } } as unknown as IDBFactory;
    expect((await openPendingStore<Rec>(refusing)).persistent).toBe(false);
    expect(memoryStore().persistent).toBe(false);
  });
});
