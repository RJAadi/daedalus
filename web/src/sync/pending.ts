/**
 * The pending store: changes made in this browser that the server hasn't
 * confirmed yet, so a refresh, a closed tab or a server restart doesn't lose
 * them. They live in IndexedDB (database `daedalus`, store `pending`), one
 * record per thing being saved, keyed `${kind}:${id}` (`box:…`, `page:…`).
 *
 * Where IndexedDB is missing, refused (some private modes) or doesn't answer
 * in time, the store keeps its records in memory instead and `persistent` is
 * false: they still go to the server, but not if the tab closes first, and
 * the app says so.
 */

/** What is being saved: a box (its create, document, geometry, delete) or a page (its title). */
export type PendingKind = 'box' | 'page';

export interface PendingRecord {
  kind: PendingKind;
  id: string;
}

export interface PendingStore<T extends PendingRecord = PendingRecord> {
  /** False when the records only live as long as this tab. */
  readonly persistent: boolean;
  /** Keep a record (it replaces the one with the same key). */
  put(record: T): Promise<void>;
  /** Forget a record by its key. */
  delete(key: string): Promise<void>;
  /** Every record kept. */
  all(): Promise<T[]>;
}

export const pendingKey = (kind: PendingKind, id: string): string => `${kind}:${id}`;

const DB_NAME = 'daedalus';
const STORE = 'pending';
const DB_VERSION = 1;
/** An open that hasn't answered by then (blocked by another tab, a broken profile) falls back to memory. */
const OPEN_TIMEOUT_MS = 3000;

/** A store that lasts as long as the tab. */
export function memoryStore<T extends PendingRecord = PendingRecord>(): PendingStore<T> {
  const records = new Map<string, T>();
  return {
    persistent: false,
    async put(record) {
      records.set(pendingKey(record.kind, record.id), record);
    },
    async delete(key) {
      records.delete(key);
    },
    async all() {
      return [...records.values()];
    },
  };
}

function done<R>(request: IDBRequest<R>): Promise<R> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function openDatabase(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      settled = true;
      reject(new Error('IndexedDB did not open in time'));
    }, OPEN_TIMEOUT_MS);
    let request: IDBOpenDBRequest;
    try {
      request = factory.open(DB_NAME, DB_VERSION);
    } catch (error) {
      clearTimeout(timer);
      reject(error);
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    request.onsuccess = () => {
      clearTimeout(timer);
      // Too late: the app went on without it
      if (settled) request.result.close();
      else resolve(request.result);
    };
    request.onerror = () => {
      clearTimeout(timer);
      reject(request.error);
    };
  });
}

function databaseStore<T extends PendingRecord>(db: IDBDatabase): PendingStore<T> {
  // Another tab upgrading the database: let it (this tab's records are in its saver's memory too)
  db.onversionchange = () => db.close();
  const run = <R>(mode: IDBTransactionMode, act: (store: IDBObjectStore) => IDBRequest<R>): Promise<R> => {
    const tx = db.transaction(STORE, mode);
    const result = done(act(tx.objectStore(STORE)));
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => result.then(resolve, reject);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
    });
  };
  return {
    persistent: true,
    async put(record) {
      await run('readwrite', (s) => s.put(record, pendingKey(record.kind, record.id)));
    },
    async delete(key) {
      await run('readwrite', (s) => s.delete(key));
    },
    async all() {
      return (await run('readonly', (s) => s.getAll())) as T[];
    },
  };
}

/** The pending store: IndexedDB when it can be opened, else memory (`persistent` false). */
export async function openPendingStore<T extends PendingRecord = PendingRecord>(
  factory: IDBFactory | undefined = globalThis.indexedDB
): Promise<PendingStore<T>> {
  if (!factory) return memoryStore<T>();
  try {
    return databaseStore<T>(await openDatabase(factory));
  } catch {
    return memoryStore<T>();
  }
}
