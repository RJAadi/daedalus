/**
 * Static file serving for SPA and draw.io
 */

import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync, readFileSync } from 'node:fs';
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import fastifyStatic from '@fastify/static';

declare const __DRAWIO_VERSION__: string | undefined;

/** The draw.io version: inlined at build time, read from scripts/drawio.json in dev/tests */
function getDrawioVersion(): string {
  if (typeof __DRAWIO_VERSION__ === 'string') return __DRAWIO_VERSION__;

  // Dev/test: read from scripts/drawio.json
  const thisFile = fileURLToPath(import.meta.url);
  const repoRoot = join(dirname(thisFile), '..', '..', '..');
  const drawioJsonPath = join(repoRoot, 'scripts', 'drawio.json');
  const drawioConfig = JSON.parse(readFileSync(drawioJsonPath, 'utf8'));
  return drawioConfig.version;
}

/** The draw.io version (computed once at startup) */
export const DRAWIO_VERSION = getDrawioVersion();

/**
 * Resolves the vendor directory path for draw.io files.
 * In dev: app/server/vendor/drawio/<version>/
 * In bundle: app/server/vendor/drawio/<version>/ (beside server/dist/)
 */
function getDrawioVendorDir(): string {
  // In dev (tsx): server/src/http/static.ts is at app/server/src/http/static.ts
  //   -> ../../../vendor/drawio/<version> is at app/server/vendor/drawio/<version> ✓
  // In bundle: server/dist/main.js is at app/server/dist/main.js
  //   -> ../vendor/drawio/<version> is at app/server/vendor/drawio/<version> ✓
  const thisFile = fileURLToPath(import.meta.url);
  const thisDir = dirname(thisFile);

  // Try bundle path first (server/dist/main.js -> ../vendor/drawio/<version>)
  let vendorDir = join(thisDir, '..', 'vendor', 'drawio', DRAWIO_VERSION);
  if (existsSync(vendorDir)) return vendorDir;

  // Try dev path (server/src/http/static.ts -> ../../../vendor/drawio/<version>)
  vendorDir = join(thisDir, '..', '..', '..', 'vendor', 'drawio', DRAWIO_VERSION);
  if (existsSync(vendorDir)) return vendorDir;

  // Not found - provide clear error
  throw new Error(
    `Draw.io vendor directory not found at ${vendorDir}. ` +
    `Run 'npm run fetch:drawio' to download draw.io v${DRAWIO_VERSION}.`
  );
}

/** The draw.io vendor directory (computed once at startup, fails early if missing) */
export const DRAWIO_VENDOR_DIR = getDrawioVendorDir();

/**
 * Registers static file serving for:
 * - /drawio/* from DRAWIO_VENDOR_DIR
 * - SPA from webRoot (if it exists)
 */
export function registerStatic(app: FastifyInstance, webRoot?: string): void {
  // Serve draw.io files from vendor directory
  app.register(fastifyStatic, {
    root: DRAWIO_VENDOR_DIR,
    prefix: '/drawio/',
    decorateReply: false,
    setHeaders: (reply: FastifyReply, _path: string) => {
      reply.header('Content-Security-Policy', "frame-ancestors 'self'");
      reply.header('X-Frame-Options', 'SAMEORIGIN');
      reply.header('X-Content-Type-Options', 'nosniff');
      reply.header('Cache-Control', 'public, max-age=86400');
    },
  });

  // Serve SPA if webRoot exists
  if (webRoot && existsSync(webRoot)) {
    app.register(fastifyStatic, {
      root: webRoot,
      prefix: '/',
    });

    // SPA fallback: serve index.html for non-API, non-drawio GET/HEAD routes
    app.setNotFoundHandler((request: FastifyRequest, reply: FastifyReply) => {
      const path = request.url.split('?')[0];
      const method = request.method;

      // /api/* and /drawio/* always return JSON 404
      if (isApiPath(path) || path.startsWith('/drawio')) {
        return reply.status(404).send({ error: 'not_found' });
      }

      // SPA fallback only for GET/HEAD
      if (method === 'GET' || method === 'HEAD') {
        return reply.sendFile('index.html');
      }

      // Other methods → 404
      reply.status(404).send({ error: 'not_found' });
    });
  } else {
    // No static files, just handle API 404s
    app.setNotFoundHandler((_request: FastifyRequest, reply: FastifyReply) => {
      reply.status(404).send({ error: 'not_found' });
    });

    // Only warn if webRoot was explicitly configured (not the default guess)
    if (webRoot && webRoot !== getDefaultWebRoot()) {
      console.log(`Static web root not found: ${webRoot}, skipping static file serving`);
    }
  }
}

/**
 * Whether `url` is under /api, judged on its decoded path as the router
 * matches it, so `/%61pi/…` counts. A path that doesn't decode counts too.
 */
function isApiPath(url: string): boolean {
  try {
    return decodeURIComponent(url).startsWith('/api');
  } catch {
    return true;
  }
}

/**
 * The built web app beside the server directory. From the bundle in
 * server/dist that is server/public, where the build puts it. Under tsx (npm
 * run dev) this file is in server/src/http, so it is server/src/public, which
 * doesn't exist: static serving is skipped, and Vite's dev server serves the app.
 */
function getDefaultWebRoot(): string {
  const thisFile = fileURLToPath(import.meta.url);
  const thisDir = dirname(thisFile);
  return join(thisDir, '..', 'public');
}
