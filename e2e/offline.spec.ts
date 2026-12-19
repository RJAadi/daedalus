/**
 * The offline trap itself (fixtures.ts): a request or a WebSocket to any
 * origin this run didn't start fails the test, a loopback one on another
 * port and the app's own port under another name included, while the app's
 * own origin, data: and blob: pass.
 */

import { expect, freePort, isOwn, LOCALE, openApp, test, trapOutside, VIEWPORT, ZONE } from './fixtures.ts';

test('the trap names loopback ports the run didn’t start, other hosts and WebSockets; the app’s origin passes', async ({ browser, server }) => {
  const port = await freePort();
  const app = new URL(server.url);
  expect(isOwn(`${server.url}/api/health`)).toBe(true);
  expect(isOwn(`ws://${app.host}/socket`)).toBe(true);
  expect(isOwn('data:image/png;base64,AAAA')).toBe(true);
  expect(isOwn('blob:http://127.0.0.1/1234')).toBe(true);
  expect(isOwn(`http://127.0.0.1:${port}/`)).toBe(false);
  expect(isOwn(`http://localhost:${app.port}/`)).toBe(false);
  expect(isOwn(`https://${app.host}/`)).toBe(false);
  expect(isOwn('https://fonts.example.com/font.woff2')).toBe(false);
  expect(isOwn(`ws://127.0.0.1:${port}/`)).toBe(false);

  // In a browser: the app's own requests pass; a fetch and a WebSocket to a port nothing of this run listens on are caught
  const context = await browser.newContext({ baseURL: server.url, viewport: VIEWPORT, locale: LOCALE, timezoneId: ZONE });
  const outside = await trapOutside(context);
  const page = await context.newPage();
  await openApp(page);
  expect(outside).toEqual([]);
  await page.evaluate(async (port) => {
    await fetch(`http://127.0.0.1:${port}/beacon`).catch(() => null);
    await new Promise<void>((done) => {
      const socket = new WebSocket(`ws://127.0.0.1:${port}/live`);
      socket.onerror = socket.onclose = () => done();
    });
  }, port);
  await expect.poll(() => outside).toEqual([`http://127.0.0.1:${port}/beacon`, `ws://127.0.0.1:${port}/live`]);
  await context.close();
});

test.describe('the trap fails the test', () => {
  // Each of these must fail, on the trap's check alone
  test.fail();

  test('on a request to a loopback port the run didn’t start', async ({ page }) => {
    const port = await freePort();
    await openApp(page);
    await page.evaluate((port) => fetch(`http://127.0.0.1:${port}/beacon`).catch(() => null), port);
  });

  test('on a WebSocket to a loopback port the run didn’t start', async ({ page }) => {
    const port = await freePort();
    await openApp(page);
    await page.evaluate(
      (port) =>
        new Promise<void>((done) => {
          const socket = new WebSocket(`ws://127.0.0.1:${port}/live`);
          socket.onerror = socket.onclose = () => done();
        }),
      port
    );
  });
});
