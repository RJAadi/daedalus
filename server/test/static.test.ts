import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { writeFileSync, rmSync, mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DRAWIO_VENDOR_DIR, DRAWIO_VERSION, drawioVendorDir } from '../src/http/static.ts';
import { makeApp } from './helpers.ts';
import type { MakeAppResult } from './helpers.ts';

describe('static', () => {
  let testApp: MakeAppResult | null = null;
  let webRoot: string;

  beforeEach(() => {
    webRoot = mkdtempSync(join(tmpdir(), 'daedalus-static-test-'));
    writeFileSync(join(webRoot, 'index.html'), '<html><body>Test SPA</body></html>');
  });

  afterEach(async () => {
    if (testApp) {
      await testApp.close();
      testApp = null;
    }
    rmSync(webRoot, { recursive: true, force: true });
  });

  it('/drawio/index.html has frame-ancestors self, SAMEORIGIN, and nosniff', async () => {
    testApp = makeApp();
    const { app } = testApp;

    const response = await app.inject({
      method: 'GET',
      url: '/drawio/index.html',
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-security-policy']).toContain("frame-ancestors 'self'");
    expect(response.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['cache-control']).toBe('public, max-age=86400');
  });

  it('every draw.io file carries a policy that lets it fetch from the app’s own origin only', async () => {
    testApp = makeApp();
    const { app } = testApp;

    for (const url of ['/drawio/index.html', '/drawio/js/app.min.js', '/drawio/js/mermaid/drawio-mermaid.min.js', '/drawio/styles/grapheditor.css']) {
      const response = await app.inject({ method: 'GET', url });
      expect(response.statusCode, url).toBe(200);
      expect(response.headers['content-security-policy'], url).toBe(
        "default-src 'self' data: blob:; " +
          "script-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob:; " +
          "style-src 'self' 'unsafe-inline' data: blob:; " +
          "object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'"
      );
    }

    // No directive names a host or a scheme that reaches one: 'self', data: and blob: are the only places
    const policy = String((await app.inject({ method: 'GET', url: '/drawio/index.html' })).headers['content-security-policy']);
    const sources = policy.split(';').flatMap((directive) => directive.trim().split(/\s+/).slice(1));
    const places = sources.filter((s) => !["'unsafe-inline'", "'unsafe-eval'"].includes(s));
    expect([...new Set(places)].sort()).toEqual(["'none'", "'self'", 'blob:', 'data:']);
  });

  it('/drawio/no-such-file.js returns 404 JSON', async () => {
    testApp = makeApp({ webRoot });
    const { app } = testApp;

    const response = await app.inject({
      method: 'GET',
      url: '/drawio/no-such-file.js',
    });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ error: 'not_found' });
  });

  it('unknown non-api GET path serves index.html', async () => {
    testApp = makeApp({ webRoot });
    const { app } = testApp;

    const response = await app.inject({
      method: 'GET',
      url: '/some-route',
    });

    expect(response.statusCode).toBe(200);
    expect(response.body).toContain('Test SPA');
  });

  it('unknown non-api POST path returns 404 JSON', async () => {
    testApp = makeApp({ webRoot });
    const { app } = testApp;

    const response = await app.inject({
      method: 'POST',
      url: '/some-route',
      headers: { 'content-type': 'application/json' },
      payload: {},
    });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ error: 'not_found' });
  });

  it('/api/unknown is 404 JSON', async () => {
    testApp = makeApp();
    const { app } = testApp;

    const response = await app.inject({
      method: 'GET',
      url: '/api/unknown',
    });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ error: 'not_found' });
  });

  it('/api/unknown is 404 JSON even with webRoot present', async () => {
    testApp = makeApp({ webRoot });
    const { app } = testApp;

    const response = await app.inject({
      method: 'GET',
      url: '/api/unknown',
    });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ error: 'not_found' });
  });

  it('drawio files do not require auth', async () => {
    testApp = makeApp();
    const { app, db } = testApp;
    const { seed } = await import('../src/seed.ts');
    const { createTestClock } = await import('./helpers.ts');

    // Seed with passcode to enable auth
    await seed(db, createTestClock(), 'test1234');

    // drawio should be accessible without auth
    const response = await app.inject({
      method: 'GET',
      url: '/drawio/index.html',
    });

    expect(response.statusCode).toBe(200);
  });
});

describe('draw.io vendor directory', () => {
  const serverDir = fileURLToPath(new URL('..', import.meta.url));
  const expected = join(serverDir, 'vendor', 'drawio', DRAWIO_VERSION);

  it('is server/vendor/drawio/<version> from the bundle (server/dist) and from source (server/src/http)', () => {
    expect(drawioVendorDir(join(serverDir, 'dist'), DRAWIO_VERSION)).toBe(expected);
    expect(drawioVendorDir(join(serverDir, 'src', 'http'), DRAWIO_VERSION)).toBe(expected);
  });

  it('is the one the running source resolved, and holds the fetched files', () => {
    expect(DRAWIO_VENDOR_DIR).toBe(expected);
    expect(existsSync(join(DRAWIO_VENDOR_DIR, 'index.html'))).toBe(true);
  });
});
