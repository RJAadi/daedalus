/**
 * Static file serving for SPA and draw.io
 */

import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync, readFileSync } from 'node:fs';
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import fastifyStatic from '@fastify/static';

/**
 * Resolves the draw.io version and vendor directory path.
 * Reads from scripts/drawio.json relative to the repo root.
 */
function getDrawioConfig(): { version: string; vendorDir: string } {
  // In dev (tsx): server/src/http/static.ts is at app/server/src/http/static.ts
  //   -> ../../../scripts/drawio.json is at app/scripts/drawio.json ✓
  // In bundle: server/dist/main.js is at app/server/dist/main.js
  //   -> ../../scripts/drawio.json is at app/scripts/drawio.json ✓
  const thisFile = fileURLToPath(import.meta.url);
  const thisDir = dirname(thisFile);
  // From dist/main.js: .. -> dist, .. -> server, .. -> app
  // From src/http/static.ts: .. -> http, .. -> src, .. -> server, .. -> app
  // So we need to go up until we find scripts/drawio.json
  let repoRoot = join(thisDir, '..', '..');
  let drawioJsonPath = join(repoRoot, 'scripts', 'drawio.json');

  // If not found, try one more level up (for src/http/static.ts case)
  if (!existsSync(drawioJsonPath)) {
    repoRoot = join(thisDir, '..', '..', '..');
    drawioJsonPath = join(repoRoot, 'scripts', 'drawio.json');
  }

  if (!existsSync(drawioJsonPath)) {
    throw new Error(`drawio.json not found at ${drawioJsonPath}`);
  }

  const drawioConfig = JSON.parse(readFileSync(drawioJsonPath, 'utf8'));
  const version = drawioConfig.version;
  const vendorDir = join(repoRoot, 'server', 'vendor', 'drawio', version);

  return { version, vendorDir };
}

/**
 * Registers static file serving for:
 * - /drawio/* from server/vendor/drawio/<version>/
 * - SPA from webRoot (if it exists)
 */
export function registerStatic(app: FastifyInstance, webRoot?: string): void {
  const { vendorDir } = getDrawioConfig();

  // Serve draw.io files from vendor directory
  app.register(fastifyStatic, {
    root: vendorDir,
    prefix: '/drawio/',
    decorateReply: false,
    setHeaders: (reply: FastifyReply, _path: string) => {
      reply.header('Content-Security-Policy', "frame-ancestors 'self'");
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

    // SPA fallback: serve index.html for non-API routes
    app.setNotFoundHandler((request: FastifyRequest, reply: FastifyReply) => {
      if (!isApiPath(request.url)) {
        reply.sendFile('index.html');
      } else {
        reply.status(404).send({ error: 'not_found' });
      }
    });
  } else {
    // No static files, just handle API 404s
    app.setNotFoundHandler((_request: FastifyRequest, reply: FastifyReply) => {
      reply.status(404).send({ error: 'not_found' });
    });

    if (webRoot) {
      console.log(`Static web root not found: ${webRoot}, skipping static file serving`);
    }
  }
}

/**
 * Whether `url` is under /api, judged on its decoded path as the router
 * matches it, so `/%61pi/…` counts. A path that doesn't decode counts too.
 */
function isApiPath(url: string): boolean {
  const path = url.split('?')[0];
  try {
    return decodeURIComponent(path).startsWith('/api');
  } catch {
    return true;
  }
}

/**
 * Returns the draw.io version from scripts/drawio.json
 */
export function getDrawioVersion(): string {
  const { version } = getDrawioConfig();
  return version;
}
