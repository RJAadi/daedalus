/**
 * The pending store's worker: the page's writes to IndexedDB, done off the
 * page's thread (pending.ts, serveStore).
 */

import { serveStore, type StorePort } from './pending.ts';

const scope = self as unknown as StorePort & { indexedDB?: IDBFactory };
serveStore(scope, scope.indexedDB);
