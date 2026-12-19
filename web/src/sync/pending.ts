/**
 * The pending store: changes made in this browser that the server hasn't
 * confirmed yet, so a refresh, a closed tab or a server restart doesn't lose
 * them. They live in IndexedDB (database `daedalus`, store `pending`), one
 * record per thing being saved, keyed `${kind}:${id}` (`box:…`, `page:…`).
 *
 * Tabs of one browser share the store, and two of them can be saving the
 * same box (text typed in one, a move in the other). So a record holds a
 * part per tab: a tab writes and forgets only its own part, in one
 * transaction (read, change its part, write back), and the record goes with
 * its last part. A tab taking over a closed tab's part drops that part in the
 * same write.
 *
 * The app's store does this IndexedDB work in a worker, so copying a big
 * record in and out doesn't hold up typing (openPendingStoreInWorker).
 *
 * Where IndexedDB is missing, refused (some private modes) or doesn't answer
 * in time, the store keeps its records in memory instead and `persistent` is
 * false: they still go to the server, but not if the tab closes first, and
 * the app says so.
 */

/** What is being saved: a box (its create, document, geometry, delete) or a page (its title and date). */
export type PendingKind = 'box' | 'page';

export interface PendingRecord {
  kind: PendingKind;
  id: string;
}

/** One tab's part of a record. */
export interface PendingPart<T extends PendingRecord = PendingRecord> {
  key: string;
  tab: string;
  record: T;
}

export interface PendingStore<T extends PendingRecord = PendingRecord> {
  /** False when the records only live as long as this tab. */
  readonly persistent: boolean;
  /** Keep this tab's part of a record (it replaces this tab's part only); `drop`: other tabs' parts taken over, gone in the same write. */
  put(tab: string, record: T, drop?: readonly string[]): Promise<void>;
  /** Forget these tabs' parts of a record; the record goes with its last part. */
  delete(key: string, tabs: readonly string[]): Promise<void>;
  /** Every part kept, with its tab. */
  all(): Promise<PendingPart<T>[]>;
}

export const pendingKey = (kind: PendingKind, id: string): string => `${kind}:${id}`;

/** A record as it is kept: its parts, by tab. */
interface Stored<T> {
  kind: PendingKind;
  id: string;
  parts: Record<string, T>;
}

/** A kept value read back: a record of parts (one written as a single tab's record reads as that tab's part). */
function readStored<T extends PendingRecord>(value: unknown): Stored<T> | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Partial<Stored<T>> & { tab?: unknown };
  if (typeof v.kind !== 'string' || typeof v.id !== 'string') return null;
  if (v.parts && typeof v.parts === 'object') return { kind: v.kind, id: v.id, parts: { ...v.parts } };
  return { kind: v.kind, id: v.id, parts: { [typeof v.tab === 'string' ? v.tab : '']: value as T } };
}

/** This tab's part in, the parts taken over out. */
function withPart<T extends PendingRecord>(known: Stored<T> | null, tab: string, record: T, drop: readonly string[]): Stored<T> {
  const parts = { ...(known?.parts ?? {}) };
  for (const other of drop) delete parts[other];
  parts[tab] = record;
  return { kind: record.kind, id: record.id, parts };
}

/** These tabs' parts out; null when none is left. */
function withoutParts<T>(known: Stored<T> | null, tabs: readonly string[]): Stored<T> | null {
  if (!known) return null;
  const parts = { ...known.parts };
  for (const tab of tabs) delete parts[tab];
  return Object.keys(parts).length ? { ...known, parts } : null;
}

function partsOf<T extends PendingRecord>(stored: Stored<T>): PendingPart<T>[] {
  const key = pendingKey(stored.kind, stored.id);
  return Object.entries(stored.parts).map(([tab, record]) => ({ key, tab, record }));
}

const DB_NAME = 'daedalus';
const STORE = 'pending';
const DB_VERSION = 1;
/** An open that hasn't answered by then (blocked by another tab, a broken profile) falls back to memory. */
const OPEN_TIMEOUT_MS = 3000;

/** A store that lasts as long as the tab. */
export function memoryStore<T extends PendingRecord = PendingRecord>(): PendingStore<T> {
  const records = new Map<string, Stored<T>>();
  return {
    persistent: false,
    async put(tab, record, drop = []) {
      const key = pendingKey(record.kind, record.id);
      records.set(key, withPart(records.get(key) ?? null, tab, record, drop));
    },
    async delete(key, tabs) {
      const left = withoutParts(records.get(key) ?? null, tabs);
      if (left) records.set(key, left);
      else records.delete(key);
    },
    async all() {
      return [...records.values()].flatMap(partsOf);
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
  const finished = (tx: IDBTransaction) =>
    new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
    });
  /** Read a record, change it, write it back (or delete it), in one transaction: another tab's write can't come between. */
  const update = (key: string, change: (known: Stored<T> | null) => Stored<T> | null): Promise<void> => {
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    const read = store.get(key);
    read.onsuccess = () => {
      const next = change(readStored<T>(read.result));
      if (next) store.put(next, key);
      else store.delete(key);
    };
    return finished(tx);
  };
  return {
    persistent: true,
    put(tab, record, drop = []) {
      return update(pendingKey(record.kind, record.id), (known) => withPart(known, tab, record, drop));
    },
    delete(key, tabs) {
      return update(key, (known) => withoutParts(known, tabs));
    },
    async all() {
      const tx = db.transaction(STORE, 'readonly');
      const [values] = await Promise.all([done(tx.objectStore(STORE).getAll()), finished(tx)]);
      return values.map((v) => readStored<T>(v)).filter((v): v is Stored<T> => v !== null).flatMap(partsOf);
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

// ---- In a worker ----
//
// Copying a record into IndexedDB and back out is the page's own work: for a
// box holding a 20,000-line log, some 15 ms on every keystroke. So the page
// hands each write to a worker (pending.worker.ts), which does the same
// read-change-write there; the page only copies the record into the message.

/** One end of a channel to the worker (a Worker, or the worker's own scope). */
export interface StorePort {
  postMessage(message: unknown): void;
  onmessage: ((event: MessageEvent) => void) | null;
}

type Ask =
  | { id: number; op: 'open' }
  | { id: number; op: 'put'; tab: string; record: PendingRecord; drop: readonly string[] }
  | { id: number; op: 'delete'; key: string; tabs: readonly string[] }
  | { id: number; op: 'all' };
type Answer = { id: number; ok: true; value?: unknown } | { id: number; ok: false; error: string };

/**
 * The worker's side: IndexedDB's store, opened when the page asks, doing what
 * the page asks in the order it asks (each write's transaction is made in
 * that order, so the newest write is the last).
 */
export function serveStore(port: StorePort, factory: IDBFactory | undefined): void {
  let store: Promise<PendingStore> = Promise.reject(new Error('The pending store isn’t open'));
  store.catch(() => {});
  port.onmessage = ({ data }) => {
    const ask = data as Ask;
    const answer = (value?: unknown) => port.postMessage({ id: ask.id, ok: true, value } satisfies Answer);
    const fail = (error: unknown) => port.postMessage({ id: ask.id, ok: false, error: String(error) } satisfies Answer);
    if (ask.op === 'open') {
      store = factory ? openDatabase(factory).then((db) => databaseStore(db)) : Promise.reject(new Error('No IndexedDB'));
      store.then(() => answer(), fail);
      return;
    }
    store
      .then((s): Promise<unknown> => (ask.op === 'put' ? s.put(ask.tab, ask.record, ask.drop) : ask.op === 'delete' ? s.delete(ask.key, ask.tabs) : s.all()))
      .then(answer, fail);
  };
}

/** Longer than the worker's own wait for IndexedDB to open: a worker that never answers is given up on after this. */
const WORKER_TIMEOUT_MS = OPEN_TIMEOUT_MS + 2000;

/**
 * The page's side: a store whose IndexedDB work runs at the other end of
 * `port`. It rejects when the worker can't open IndexedDB, or doesn't answer;
 * `onfail` is given a way to fail every write still waiting (the worker went).
 * Once that has run, every later ask fails at once with the same error, since
 * a worker that went never answers: the saver then knows its changes only
 * last while the tab is open.
 */
export function workerStore<T extends PendingRecord = PendingRecord>(
  port: StorePort,
  onfail?: (fail: (error: unknown) => void) => void
): Promise<PendingStore<T>> {
  let next = 0;
  /** Why the worker went, once it has. */
  let failed: { error: unknown } | null = null;
  const waiting = new Map<number, { resolve: (value: unknown) => void; reject: (error: unknown) => void }>();
  port.onmessage = ({ data }) => {
    const answer = data as Answer;
    const w = waiting.get(answer.id);
    if (!w) return;
    waiting.delete(answer.id);
    if (answer.ok) w.resolve(answer.value);
    else w.reject(new Error(answer.error));
  };
  onfail?.((error) => {
    failed ??= { error };
    for (const w of waiting.values()) w.reject(error);
    waiting.clear();
  });
  type Message = Ask extends infer A ? (A extends Ask ? Omit<A, 'id'> : never) : never;
  const ask = <R>(message: Message): Promise<R> =>
    new Promise<R>((resolve, reject) => {
      if (failed) {
        reject(failed.error);
        return;
      }
      const id = ++next;
      waiting.set(id, { resolve: resolve as (value: unknown) => void, reject });
      try {
        port.postMessage({ ...message, id });
      } catch (error) {
        waiting.delete(id);
        reject(error);
      }
    });
  const store: PendingStore<T> = {
    persistent: true,
    put: (tab, record, drop = []) => ask<void>({ op: 'put', tab, record, drop: [...drop] }),
    delete: (key, tabs) => ask<void>({ op: 'delete', key, tabs: [...tabs] }),
    all: () => ask<PendingPart<T>[]>({ op: 'all' }),
  };
  return new Promise<PendingStore<T>>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('The pending store’s worker didn’t answer')), WORKER_TIMEOUT_MS);
    ask<void>({ op: 'open' }).then(
      () => {
        clearTimeout(timer);
        resolve(store);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

/** The pending store with its IndexedDB work in a worker; where that can't be, as openPendingStore. */
export async function openPendingStoreInWorker<T extends PendingRecord = PendingRecord>(): Promise<PendingStore<T>> {
  if (typeof Worker === 'undefined') return openPendingStore<T>();
  let worker: Worker | null = null;
  try {
    const started = new Worker(new URL('./pending.worker.ts', import.meta.url), { type: 'module', name: 'pending-store' });
    worker = started;
    return await workerStore<T>(started, (fail) => {
      started.onerror = (event) => {
        event.preventDefault();
        fail(new Error(event.message || 'The pending store’s worker stopped'));
      };
    });
  } catch {
    worker?.terminate();
    return openPendingStore<T>();
  }
}
