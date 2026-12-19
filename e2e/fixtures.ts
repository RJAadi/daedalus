/**
 * Fixtures for the end-to-end suite.
 *
 * Each worker runs the built server (global-setup.ts builds it) on a free
 * port with its own temporary DATA_DIR. Every test that uses `api` starts
 * from the same data, the first-run content: the worker backs it up once the
 * server is up and restores that before each test. A test that needs a
 * passcode (a restore keeps it) or other environment starts its own server
 * with `freshServer`. `stopServer()` and `startServer()` stop a server and
 * start it again on the same port and DATA_DIR, for restart tests.
 *
 * Every page is watched: a request or a WebSocket to an origin this run
 * didn't start (only the app servers launched here, and any server a spec
 * starts and names with `allowOrigin`, are its own; data:, blob: and about:
 * never leave the browser) fails the test, and so does an uncaught error. A
 * request that a Content-Security-Policy refuses (the draw.io files carry
 * one) is never sent: it goes in `refusedRequests` instead.
 */

import { test as base, expect, type BrowserContext, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { UPLOAD_HEADER, type BackupEntry, type Bootstrap, type Settings } from '@daedalus/shared';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const MAIN = join(ROOT, 'server', 'dist', 'main.js');
export const INDEX = join(ROOT, 'server', 'public', 'index.html');
const DRAWIO_VERSION: string = JSON.parse(readFileSync(join(ROOT, 'scripts', 'drawio.json'), 'utf8')).version;
export const DRAWIO_DIR = join(ROOT, 'server', 'vendor', 'drawio', DRAWIO_VERSION);

/** The server's zone and the browser's, so wall-clock times agree; the browser's locale and window. */
export const ZONE = 'Europe/Amsterdam';
export const LOCALE = 'en-GB';
export const VIEWPORT = { width: 1440, height: 900 };

/** Ports a developer's own servers use (the app's default, Vite, and others): never these. */
const RESERVED_PORTS = new Set([4790, 4780, 5173, 8765, 8090]);

/** Settings the server reads from the environment; a run never inherits them. */
const SERVER_ENV = ['PORT', 'HOST', 'DATA_DIR', 'DAEDALUS_PASSCODE', 'DAEDALUS_HOSTS', 'TZ', 'TRUST_PROXY'];

const STARTUP_MS = 15_000;
const STOP_MS = 5_000;

/** What the e2e suite needs on disk; a clear message for what is missing. */
export function missingBuild(): string | null {
  if (!existsSync(join(DRAWIO_DIR, 'index.html'))) {
    return `draw.io ${DRAWIO_VERSION} is missing from server/vendor/drawio: run \`npm run fetch:drawio\` (or \`npm run build\`)`;
  }
  if (!existsSync(MAIN) || !existsSync(INDEX)) return 'The e2e suite runs the built app: run `npm run build` first';
  return null;
}

/** A free port on loopback: bind port 0, read the port, close. */
export async function freePort(): Promise<number> {
  for (;;) {
    const port = await new Promise<number>((resolve, reject) => {
      const probe = createServer();
      probe.once('error', reject);
      probe.listen(0, '127.0.0.1', () => {
        const { port } = probe.address() as AddressInfo;
        probe.close(() => resolve(port));
      });
    });
    if (!RESERVED_PORTS.has(port)) return port;
  }
}

// ---- The API, as a script would use it ----

export class Api {
  readonly base: string;
  /** The session cookie once `login` has signed in. */
  private cookie: string | null = null;

  constructor(base: string) {
    this.base = base;
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return { ...(this.cookie ? { cookie: this.cookie } : {}), ...extra };
  }

  async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    // Every mutation sends the JSON content type, a bodiless one too (the server's CSRF guard)
    const json = method !== 'GET';
    const response = await fetch(this.base + path, {
      method,
      headers: this.headers(json ? { 'content-type': 'application/json' } : {}),
      body: json ? JSON.stringify(body ?? {}) : undefined,
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`${method} ${path} → ${response.status} ${text}`);
    return (text ? JSON.parse(text) : null) as T;
  }

  get = <T>(path: string) => this.call<T>('GET', path);
  post = <T>(path: string, body?: unknown) => this.call<T>('POST', path, body);
  patch = <T>(path: string, body?: unknown) => this.call<T>('PATCH', path, body);
  put = <T>(path: string, body?: unknown) => this.call<T>('PUT', path, body);
  delete = <T>(path: string, body?: unknown) => this.call<T>('DELETE', path, body);

  /** A raw-body upload (`/api/assets`, `/api/restore`), with the upload header. */
  async upload<T>(path: string, body: Uint8Array, contentType: string, extra: Record<string, string> = {}): Promise<T> {
    const response = await fetch(this.base + path, {
      method: 'POST',
      headers: this.headers({ 'content-type': contentType, [UPLOAD_HEADER]: '1', ...extra }),
      // A copy on its own ArrayBuffer: what fetch takes, whatever the bytes came from (a Buffer, say)
      body: new Uint8Array(body),
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`POST ${path} → ${response.status} ${text}`);
    return (text ? JSON.parse(text) : null) as T;
  }

  /** Bytes the server sends (a backup). */
  async bytes(path: string): Promise<Uint8Array> {
    const response = await fetch(this.base + path, { headers: this.headers() });
    if (!response.ok) throw new Error(`GET ${path} → ${response.status} ${await response.text()}`);
    return new Uint8Array(await response.arrayBuffer());
  }

  /** Sign in with the passcode; later calls carry the session cookie. */
  async login(passcode: string): Promise<void> {
    const response = await fetch(`${this.base}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ passcode }),
    });
    if (!response.ok) throw new Error(`login → ${response.status} ${await response.text()}`);
    const set = response.headers.getSetCookie().find((c) => c.startsWith('daedalus_session='));
    this.cookie = set ? set.split(';')[0] : null;
  }

  bootstrap = () => this.get<Bootstrap>('/api/bootstrap');
  settings = () => this.get<Settings>('/api/settings');
  patchSettings = (patch: unknown) => this.patch<Settings>('/api/settings', patch);

  /** Back up now and download the zip. */
  async backup(): Promise<Uint8Array> {
    const entry = await this.post<BackupEntry>('/api/backups');
    return this.bytes(`/api/backups/${encodeURIComponent(entry.name)}`);
  }

  /** Replace all data with a backup zip. */
  restore = (zip: Uint8Array) => this.upload<{ ok: boolean }>('/api/restore', zip, 'application/zip');
}

// ---- The server ----

export interface ServerOptions {
  /** DAEDALUS_PASSCODE: the first start sets it. */
  passcode?: string;
  /** More environment, such as TRUST_PROXY. */
  env?: Record<string, string>;
}

export interface Server {
  url: string;
  port: number;
  dataDir: string;
  /** Signed in already when the server has a passcode. */
  api: Api;
  passcode: string | null;
  /** Stop it (SIGTERM, as a restart would); DATA_DIR stays. */
  stopServer(): Promise<void>;
  /** Start it again on the same port and DATA_DIR. */
  startServer(): Promise<void>;
  /** Stop it and delete its DATA_DIR. */
  dispose(): Promise<void>;
}

function serverEnv(extra: Record<string, string>, port: number, dataDir: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of SERVER_ENV) delete env[key];
  return { ...env, PORT: String(port), HOST: '127.0.0.1', DATA_DIR: dataDir, TZ: ZONE, ...extra };
}

interface Running {
  child: ChildProcess;
  exited: Promise<void>;
}

/** Start the built server on `port`; resolves once it answers, or rejects with its output. */
async function spawnServer(port: number, dataDir: string, env: Record<string, string>): Promise<Running & { log: () => string }> {
  const child = spawn(process.execPath, [MAIN], { cwd: ROOT, env: serverEnv(env, port, dataDir), stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  const keep = (chunk: Buffer) => (log = (log + chunk.toString()).slice(-4000));
  child.stdout?.on('data', keep);
  child.stderr?.on('data', keep);
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
  const running = () => child.exitCode === null && child.signalCode === null;

  const deadline = Date.now() + STARTUP_MS;
  while (running() && Date.now() < deadline) {
    if (await fetch(`http://127.0.0.1:${port}/api/health`).then((r) => r.ok, () => false)) return { child, exited, log: () => log };
    await new Promise((r) => setTimeout(r, 100));
  }
  if (running()) child.kill('SIGKILL');
  await exited;
  const error = new Error(`The server didn't start on port ${port}:\n${log}`);
  (error as Error & { addressInUse?: boolean }).addressInUse = /EADDRINUSE/.test(log);
  throw error;
}

async function stopChild({ child, exited }: Running): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill('SIGTERM');
  const kill = setTimeout(() => child.kill('SIGKILL'), STOP_MS);
  await exited;
  clearTimeout(kill);
}

/** Start the built server with a fresh DATA_DIR. */
export async function launchServer(options: ServerOptions = {}): Promise<Server> {
  const missing = missingBuild();
  if (missing) throw new Error(missing);
  const dataDir = await mkdtemp(join(tmpdir(), 'daedalus-e2e-'));
  const env = { ...(options.env ?? {}), ...(options.passcode ? { DAEDALUS_PASSCODE: options.passcode } : {}) };

  // A port can be taken between the probe and the bind: then the server exits, and another port is tried
  let port = 0;
  let current: Running | null = null;
  for (let attempt = 1; !current; attempt++) {
    port = await freePort();
    try {
      current = await spawnServer(port, dataDir, env);
    } catch (error) {
      if (attempt < 3 && (error as { addressInUse?: boolean }).addressInUse) continue;
      await rm(dataDir, { recursive: true, force: true });
      throw error;
    }
  }

  const url = `http://127.0.0.1:${port}`;
  allowOrigin(url);
  const api = new Api(url);
  if (options.passcode) await api.login(options.passcode);

  return {
    url,
    port,
    dataDir,
    api,
    passcode: options.passcode ?? null,
    async stopServer() {
      if (current) await stopChild(current);
      current = null;
    },
    async startServer() {
      if (current) return;
      current = await spawnServer(port, dataDir, env);
    },
    async dispose() {
      if (current) await stopChild(current);
      current = null;
      await rm(dataDir, { recursive: true, force: true });
    },
  };
}

// ---- Fixtures ----

interface TestFixtures {
  /** The worker's server, reset to the first-run data for this test. */
  api: Api;
  /** A server of the test's own (a passcode, say), disposed of when the test ends. */
  freshServer: (options?: ServerOptions) => Promise<Server>;
  /** Uncaught errors in any page fail the test. */
  pageErrors: string[];
  /** Requests and WebSockets to origins this run didn't start; any fails the test. */
  outsideRequests: string[];
  /** Requests to such origins that a Content-Security-Policy refused, so the browser never sent them. */
  refusedRequests: string[];
}

interface WorkerFixtures {
  /** The worker's server, and the backup of its first-run data that each test starts from. */
  server: Server & { baseline: Uint8Array };
}

// ---- What a page may reach ----

/** The origins of the servers this run started: the app servers `launchServer` made, and those named with `allowOrigin`. */
const ownOrigins = new Set<string>();

/** A server a spec started itself (its origin, from any URL on it): its pages may reach it. */
export function allowOrigin(url: string): void {
  ownOrigins.add(new URL(url).origin);
}

/**
 * A URL that stays with this run: on the origin of a server it started (a
 * WebSocket's ws: or wss: counts as that origin's http: or https:), or one
 * the browser makes itself (data:, blob:, about:).
 */
export function isOwn(url: string): boolean {
  if (/^(data|blob|about):/.test(url)) return true;
  try {
    const { protocol, host } = new URL(url);
    const scheme = protocol === 'ws:' ? 'http:' : protocol === 'wss:' ? 'https:' : protocol;
    return (scheme === 'http:' || scheme === 'https:') && ownOrigins.has(`${scheme}//${host}`);
  } catch {
    return false;
  }
}

/**
 * Watch a browser context: every request and WebSocket its pages make to an
 * origin not this run's own goes in the list returned. Playwright reports a
 * WebSocket only once its handshake goes out, so one that can't connect (no
 * server, no network) is caught where it is made: every frame's WebSocket
 * tells the test its address first. Playwright also reports a request that a
 * Content-Security-Policy refuses, then fails it with `csp`: the browser never
 * sent it, so it moves from the list returned to `refused`.
 */
export async function trapOutside(context: BrowserContext, refused: string[] = []): Promise<string[]> {
  const outside: string[] = [];
  const trap = (url: string) => {
    if (!isOwn(url) && !outside.includes(url)) outside.push(url);
  };
  context.on('request', (request) => {
    if (!isOwn(request.url())) outside.push(request.url());
  });
  context.on('requestfailed', (request) => {
    const at = outside.indexOf(request.url());
    if (request.failure()?.errorText !== 'csp' || at < 0) return;
    outside.splice(at, 1);
    refused.push(request.url());
  });
  const watch = (page: Page) => page.on('websocket', (socket) => trap(socket.url()));
  context.pages().forEach(watch);
  context.on('page', watch);
  await context.exposeBinding('__trapWebSocket', (_source, url: string) => trap(url));
  await context.addInitScript(() => {
    const report = (window as unknown as { __trapWebSocket: (url: string) => void }).__trapWebSocket;
    window.WebSocket = new Proxy(window.WebSocket, {
      construct(target, args: [string | URL, (string | string[])?]) {
        const url = new URL(String(args[0]), location.href);
        if (url.protocol === 'http:' || url.protocol === 'https:') url.protocol = url.protocol === 'http:' ? 'ws:' : 'wss:';
        void report(url.href);
        return Reflect.construct(target, args);
      },
    });
  });
  return outside;
}

export const test = base.extend<TestFixtures, WorkerFixtures>({
  server: [
    async ({}, use) => {
      const server = await launchServer();
      const baseline = await server.api.backup();
      await use({ ...server, baseline });
      await server.dispose();
    },
    { scope: 'worker' },
  ],

  baseURL: async ({ server }, use) => use(server.url),

  api: async ({ server }, use) => {
    // Whatever the test before did, this one starts from the first-run data (a restart test leaves it running)
    await server.startServer();
    await server.api.restore(server.baseline);
    await use(server.api);
  },

  freshServer: async ({}, use) => {
    const started: Server[] = [];
    await use(async (options) => {
      const server = await launchServer(options);
      started.push(server);
      return server;
    });
    await Promise.all(started.map((s) => s.dispose()));
  },

  pageErrors: [
    async ({ context }, use) => {
      const errors: string[] = [];
      context.on('weberror', (e) => errors.push(String(e.error())));
      await use(errors);
      expect(errors, 'uncaught errors in the page').toEqual([]);
    },
    { auto: true },
  ],

  refusedRequests: async ({}, use) => use([]),

  outsideRequests: [
    async ({ context, refusedRequests }, use) => {
      const outside = await trapOutside(context, refusedRequests);
      await use(outside);
      expect(outside, 'requests that left the machine').toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };

// ---- Page helpers ----

/**
 * Open the app and wait until it is live (the shell with its event stream
 * open and the tree loaded, `data-live`) or Login is on screen. A change made
 * through `api` after this reaches the page.
 */
export async function openApp(page: Page, path = '/'): Promise<void> {
  await page.goto(path);
  await expect(page.locator('.shell[data-live], .login').first()).toBeVisible();
}

/** The resolved light/dark mode on the document root. */
export const mode = (page: Page) => page.evaluate(() => document.documentElement.dataset.mode);

/** The snackbar on screen. */
export const snackbar = (page: Page) => page.locator('.snackbar.is-on');

export const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
