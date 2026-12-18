import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { makeApp } from './helpers.ts';
import type { MakeAppResult } from './helpers.ts';

describe('static', () => {
  let testApp: MakeAppResult | null = null;
  let webRoot: string;

  beforeEach(() => {
    webRoot = join(process.cwd(), 'server', 'test', 'fixtures', 'test-web-root');
    rmSync(webRoot, { recursive: true, force: true });
    mkdirSync(webRoot, { recursive: true });
    writeFileSync(join(webRoot, 'index.html'), '<html><body>Test SPA</body></html>');
  });

  afterEach(async () => {
    if (testApp) {
      await testApp.close();
      testApp = null;
    }
    rmSync(webRoot, { recursive: true, force: true });
  });

  it('/drawio/index.html has frame-ancestors self and nosniff', async () => {
    testApp = makeApp();
    const { app, close } = testApp;

    const response = await app.inject({
      method: 'GET',
      url: '/drawio/index.html',
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-security-policy']).toContain("frame-ancestors 'self'");
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['cache-control']).toBe('public, max-age=86400');
  });

  it('unknown non-api path serves index.html', async () => {
    testApp = makeApp({ webRoot });
    const { app } = testApp;

    const response = await app.inject({
      method: 'GET',
      url: '/some-route',
    });

    expect(response.statusCode).toBe(200);
    expect(response.body).toContain('Test SPA');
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
