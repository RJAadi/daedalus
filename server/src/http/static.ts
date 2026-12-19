/**
 * Static file serving for SPA and draw.io
 */

import { basename, dirname, join } from 'node:path';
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
 * Where the pinned draw.io files are: server/vendor/drawio/<version>/, where
 * scripts/fetch-drawio.mjs puts them. `moduleDir` is the directory this module
 * runs from: server/dist for the bundle (build.mjs), server/src/http under tsx
 * and Vitest.
 */
export function drawioVendorDir(moduleDir: string, version: string): string {
  const serverDir = basename(moduleDir) === 'dist' ? dirname(moduleDir) : dirname(dirname(moduleDir));
  return join(serverDir, 'vendor', 'drawio', version);
}

/** The draw.io files' directory, checked once at startup so a missing fetch fails early. */
export const DRAWIO_VENDOR_DIR = drawioVendorDir(dirname(fileURLToPath(import.meta.url)), DRAWIO_VERSION);
if (!existsSync(DRAWIO_VENDOR_DIR)) {
  throw new Error(
    `draw.io ${DRAWIO_VERSION} not found in ${DRAWIO_VENDOR_DIR}. Run 'npm run fetch:drawio' to download it.`
  );
}

/**
 * The Content-Security-Policy of every file under /drawio/. Its fetch
 * directives allow the app's own origin, data: and blob: only, so the editor
 * can't reach another host whatever feature is used (the web font of a
 * Mermaid diagram, for one): the browser refuses the request before it is made.
 * Inline script, eval and inline style stay allowed: draw.io evaluates
 * stencil and style code (mxUtils.eval) and styles its interface inline.
 * object-src would fall back to default-src; it is 'none', since the editor
 * loads no plugins. base-uri and form-action don't fall back to default-src,
 * so they are set too. The app may frame the editor; no other site may.
 */
export const DRAWIO_CSP = [
  "default-src 'self' data: blob:",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob:",
  "style-src 'self' 'unsafe-inline' data: blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
].join('; ');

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
      reply.header('Content-Security-Policy', DRAWIO_CSP);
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
export function isApiPath(url: string): boolean {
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
