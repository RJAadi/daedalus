import * as http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, migrate, type DatabaseSync } from '../src/db/db.ts';
import { LIVE_FROM } from '../src/repo/search.ts';
import { buildApp, type AppDeps } from '../src/http/app.ts';
import { EventBus } from '../src/events.ts';
import type { DocJSON, ISO } from '@daedalus/shared';
import type { FastifyInstance } from 'fastify';
import type { Clock } from '../src/config.ts';
import { vi } from 'vitest';

/** A migrated in-memory database. */
export function createTestDb(): DatabaseSync {
  const db = openDb(':memory:');
  migrate(db);
  return db;
}

/** A fixed instant, `minutes` after 2026-12-18 10:00 UTC. */
export function at(minutes: number): ISO {
  return new Date(Date.UTC(2026, 11, 18, 10, minutes)).toISOString();
}

/** A document of one paragraph per string. */
export function textDoc(...paragraphs: string[]): DocJSON {
  return {
    type: 'doc',
    content: paragraphs.map((text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })),
  };
}

/** A document holding one code block. */
export function codeDoc(code: string, language = 'shell'): DocJSON {
  return { type: 'doc', content: [{ type: 'code_block', attrs: { language }, content: [{ type: 'text', text: code }] }] };
}

/** Index rows matching an FTS5 `match` expression, over live (non-trashed) pages only. */
export function findLive(db: DatabaseSync, match: string): Array<{ pageId: string; boxId: string | null }> {
  return db
    .prepare(`SELECT search.page_id AS pageId, search.box_id AS boxId FROM ${LIVE_FROM} WHERE search MATCH ? ORDER BY rank`)
    .all(match) as Array<{ pageId: string; boxId: string | null }>;
}

/** All index rows matching `match`, trashed pages included. */
export function findAny(db: DatabaseSync, match: string): Array<{ pageId: string; boxId: string | null }> {
  return db
    .prepare('SELECT page_id AS pageId, box_id AS boxId FROM search WHERE search MATCH ? ORDER BY rank')
    .all(match) as Array<{ pageId: string; boxId: string | null }>;
}

export interface TestClock extends Clock {
  advance(ms: number): void;
  timers: ReturnType<typeof setTimeout>[];
}

/** A controllable clock for tests. */
export function createTestClock(start = 1734519600000): TestClock {
  let now = start;
  const timers: ReturnType<typeof setTimeout>[] = [];

  return {
    now: () => now,
    advance: (ms: number) => {
      now += ms;
    },
    setTimeout: (fn: () => void, delay: number) => {
      const timer = setTimeout(fn, delay);
      timers.push(timer);
      return timer;
    },
    clearTimeout: (timer: ReturnType<typeof setTimeout>) => {
      clearTimeout(timer);
      const index = timers.indexOf(timer);
      if (index >= 0) timers.splice(index, 1);
    },
    timers,
  };
}

export interface MakeAppOpts {
  db?: DatabaseSync;
  dataDir?: string;
  clock?: TestClock;
  webRoot?: string;
  config?: Partial<AppDeps['config']>;
}

export interface MakeAppResult {
  app: FastifyInstance;
  db: DatabaseSync;
  bus: EventBus;
  dataDir: string;
  clock: TestClock;
  close: () => Promise<void>;
}

/**
 * Creates a test app with an in-memory database and test clock.
 * The returned dataDir is a temp directory that is cleaned up on close().
 */
export function makeApp(opts: MakeAppOpts = {}): MakeAppResult {
  const db = opts.db || createTestDb();
  const dataDir = opts.dataDir || mkdtempSync(join(tmpdir(), 'daedalus-test-'));
  const clock = opts.clock || createTestClock();
  const bus = new EventBus();

  const config: AppDeps['config'] = {
    port: 4790,
    host: '127.0.0.1',
    dataDir,
    passcode: null,
    tz: null,
    trustProxy: false,
    version: '0.1.0-test',
    ...opts.config,
  };

  const app = buildApp({ db, bus, config, clock, webRoot: opts.webRoot });

  return {
    app,
    db,
    bus,
    dataDir,
    clock,
    close: async () => {
      await app.close();
      db.close();
      try {
        rmSync(dataDir, { recursive: true, force: true });
      } catch {
        // ignore cleanup errors
      }
    },
  };
}

/**
 * Runs `fn` while a trigger aborts every `statement` (e.g. 'DELETE ON board').
 * Used to test transaction rollback by forcing a failure partway through.
 *
 * @param when - Optional WHEN clause to conditionally fire the trigger
 */
export async function failing<T>(
  db: DatabaseSync,
  statement: string,
  fn: () => Promise<T>,
  when?: string
): Promise<T> {
  const whenClause = when ? `WHEN ${when}` : '';
  db.exec(
    `CREATE TRIGGER forced_failure BEFORE ${statement} ${whenClause} BEGIN SELECT RAISE(ABORT, 'forced failure'); END`
  );
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    return await fn();
  } finally {
    errors.mockRestore();
    db.exec('DROP TRIGGER forced_failure');
  }
}

/**
 * Synchronous version of failing() for non-async functions.
 * Sets up a trigger, runs `fn`, then cleans up. The trigger stays active
 * during `fn`, which is expected to throw.
 */
export function failingSync<T>(db: DatabaseSync, statement: string, fn: () => T, when?: string): T {
  const whenClause = when ? `WHEN ${when}` : '';
  db.exec(
    `CREATE TRIGGER forced_failure BEFORE ${statement} ${whenClause} BEGIN SELECT RAISE(ABORT, 'forced failure'); END`
  );
  try {
    return fn();
  } finally {
    db.exec('DROP TRIGGER forced_failure');
  }
}

/** A live `GET /api/events` stream over a real keep-alive connection. */
export interface LiveStream {
  /** Everything received so far. */
  readonly text: string;
  /** True once the response has ended or the connection broke. */
  readonly closed: boolean;
  /** Resolves on a clean end of the response; rejects if the connection breaks first (ECONNRESET, aborted). */
  readonly ended: Promise<void>;
  /** Resolves once the received text contains `needle`. */
  receive(needle: string): Promise<void>;
  destroy(): void;
}

/**
 * Opens `/api/events` on 127.0.0.1:`port` and resolves once `: connected` has
 * arrived. Rejects with the status code when the server answers anything but 200.
 */
export function openStream(port: number, cookie?: string): Promise<LiveStream> {
  const agent = new http.Agent({ keepAlive: true });
  let text = '';
  let closed = false;
  const waiters: { needle: string; resolve: () => void }[] = [];
  let resolveEnded!: () => void;
  let rejectEnded!: (error: Error) => void;
  const ended = new Promise<void>((resolve, reject) => {
    resolveEnded = resolve;
    rejectEnded = reject;
  });
  // A test that never awaits `ended` doesn't leave an unhandled rejection behind.
  ended.catch(() => {});

  return new Promise((resolve, reject) => {
    const req = http.get(
      { host: '127.0.0.1', port, path: '/api/events', agent, headers: cookie ? { cookie } : {} },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          agent.destroy();
          reject(new Error(`status ${res.statusCode}`));
          return;
        }
        const stream: LiveStream = {
          get text() {
            return text;
          },
          get closed() {
            return closed;
          },
          ended,
          receive(needle) {
            if (text.includes(needle)) return Promise.resolve();
            return new Promise((resolveWaiter) => waiters.push({ needle, resolve: resolveWaiter }));
          },
          destroy() {
            req.destroy();
            agent.destroy();
          },
        };
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => {
          text += chunk;
          for (const waiter of [...waiters]) {
            if (!text.includes(waiter.needle)) continue;
            waiters.splice(waiters.indexOf(waiter), 1);
            waiter.resolve();
          }
          if (text.includes(': connected\n\n')) resolve(stream);
        });
        // Each of these also rejects the open itself if `: connected` never came.
        res.on('end', () => {
          closed = true;
          resolveEnded();
          reject(new Error('the stream ended before : connected'));
        });
        res.on('error', (error) => {
          closed = true;
          rejectEnded(error);
          reject(error);
        });
        res.on('close', () => {
          if (closed) return;
          closed = true;
          const error = new Error('the connection closed before the response ended');
          rejectEnded(error);
          reject(error);
        });
      }
    );
    req.on('error', (error) => {
      closed = true;
      rejectEnded(error);
      reject(error);
    });
  });
}
