/**
 * Saving under strain: a reload and a server restart in the middle of an
 * edit lose nothing; two tabs typing in one box end with a conflict copy that
 * keeps both texts, while a move in one tab and typing in the other never
 * conflict; and a page put in Trash elsewhere stays open and keeps saving.
 * Every check of what was kept reads it back from the server.
 */

import type { Browser, BrowserContext, Page as PwPage } from '@playwright/test';
import { ulid } from 'ulid';
import { snap, type Box, type Page, type PageContent } from '@daedalus/shared';
import { expect, isLocal, LOCALE, openApp, test, VIEWPORT, ZONE, type Api } from './fixtures.ts';

const canvas = (page: PwPage) => page.locator('.canvas');
const boxes = (page: PwPage) => canvas(page).locator('.box');
const boxById = (page: PwPage, id: string) => canvas(page).locator(`.box[data-id="${id}"]`);
const status = (page: PwPage) => page.getByRole('banner').getByRole('status');

const text = (s: string) => ({ type: 'doc' as const, content: [{ type: 'paragraph', content: [{ type: 'text', text: s }] }] });
/** A box's text, as the server has it. */
const textOf = (b: Box | undefined) => (b ? JSON.stringify(b.doc).match(/"text":"([^"]*)"/g)?.map((t) => t.slice(8, -1)).join('') : undefined);

const serverBoxes = async (api: Api, pageId: string) => (await api.get<PageContent>(`/api/pages/${pageId}/content`)).boxes;

/** A new page in the first-run section with one box on it; its address. */
async function seedPage(api: Api, name: string, boxText: string) {
  const section = (await api.bootstrap()).sections[0];
  const made = await api.post<Page>('/api/pages', { sectionId: section.id, title: name });
  const box = await api.post<Box>('/api/boxes', { id: ulid(), pageId: made.id, x: 40, y: 40, width: null, z: 0, doc: text(boxText) });
  return { page: made, box, path: `/n/${section.notebookId}/s/${section.id}/p/${made.id}` };
}

async function open(page: PwPage, path: string, boxText: string) {
  await openApp(page, path);
  await expect(boxes(page)).toHaveCount(1);
  await expect(boxes(page).first()).toContainText(boxText);
}

/** Put the caret at the end of a box's text and type. */
async function typeAtEnd(page: PwPage, boxId: string, s: string) {
  const editor = boxById(page, boxId).locator('.ProseMirror');
  await editor.click();
  await page.keyboard.press('End');
  await page.keyboard.type(s);
}

/** Press on an empty spot of the canvas and type: a new box. */
async function typeNewBox(page: PwPage, x: number, y: number, s: string) {
  const c = (await canvas(page).boundingBox())!;
  await page.mouse.click(c.x + x, c.y + y);
  await page.keyboard.type(s);
}

/** A second browser on the same server, watched as the fixtures watch the first. */
async function secondTab(browser: Browser, baseURL: string) {
  const context = await browser.newContext({ baseURL, viewport: VIEWPORT, locale: LOCALE, timezoneId: ZONE });
  const errors: string[] = [];
  const outside: string[] = [];
  context.on('weberror', (e) => errors.push(String(e.error())));
  context.on('request', (r) => {
    if (!isLocal(r.url())) outside.push(r.url());
  });
  const page = await context.newPage();
  return {
    page,
    async close(c: BrowserContext = context) {
      await c.close();
      expect(errors, 'uncaught errors in the second tab').toEqual([]);
      expect(outside, 'requests that left the machine').toEqual([]);
    },
  };
}

/** Hold a tab's document writes until `release()`; `sent` once one is out. */
async function holdDocWrites(page: PwPage) {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let sent = 0;
  await page.route(/\/api\/boxes\/[^/]+\/doc$/, async (route) => {
    sent++;
    await gate;
    await route.continue();
  });
  return { release, sent: () => sent };
}

/** Every box write (create, move, text, delete). */
const boxWrites = (url: URL) => url.pathname.startsWith('/api/boxes');

/** The pending store's records, read in the page. */
const pendingCount = (page: PwPage) =>
  page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const req = indexedDB.open('daedalus');
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const all = db.transaction('pending').objectStore('pending').getAll();
          all.onsuccess = () => {
            resolve(all.result.length);
            db.close();
          };
        };
      })
  );

test('refresh mid-edit loses nothing', async ({ page, api }) => {
  const { page: p, box, path } = await seedPage(api, 'Refresh', 'Start');
  await open(page, path, 'Start');

  // The server can't be reached: what is typed waits in this browser
  await page.route(boxWrites, (route) => route.abort());
  await typeAtEnd(page, box.id, ' and more');
  await typeNewBox(page, 400, 300, 'Brand new');
  await expect.poll(() => pendingCount(page)).toBe(2);

  await page.reload();
  await expect(boxes(page)).toHaveCount(2);
  await expect(boxById(page, box.id)).toContainText('Start and more');
  await expect(boxes(page).filter({ hasText: 'Brand new' })).toHaveCount(1);

  // Reachable again: both go to the server
  await page.unroute(boxWrites);
  await expect
    .poll(async () => (await serverBoxes(api, p.id)).map(textOf).sort(), { timeout: 20_000 })
    .toEqual(['Brand new', 'Start and more']);
  await expect.poll(() => pendingCount(page)).toBe(0);
  await expect(status(page)).toHaveText('Saved');
});

test('server restart mid-edit: typing while stopped is saved after restart', async ({ page, api, server }) => {
  const { page: p, box, path } = await seedPage(api, 'Restart', 'Before');
  await open(page, path, 'Before');

  await server.stopServer();
  await expect(status(page)).toHaveText('Offline');
  await typeAtEnd(page, box.id, ' typed while stopped');
  await typeNewBox(page, 400, 300, 'New while stopped');
  await page.waitForTimeout(1500);
  await expect(status(page)).toHaveText('Offline');

  await server.startServer();
  await expect
    .poll(async () => (await serverBoxes(api, p.id)).map(textOf).sort(), { timeout: 45_000 })
    .toEqual(['Before typed while stopped', 'New while stopped']);
  await expect(status(page)).toHaveText('Saved', { timeout: 15_000 });
  // Nothing doubled once the stream is back
  await expect(boxes(page)).toHaveCount(2);
});

test("two tabs edit one box's text → conflict copy with both texts", async ({ page, api, browser, server }) => {
  const { page: p, box, path } = await seedPage(api, 'Two tabs', 'Shared');
  await open(page, path, 'Shared');
  const b = await secondTab(browser, server.url);
  await open(b.page, path, 'Shared');

  // B's write is held until A's has landed: B's is then stale
  const held = await holdDocWrites(b.page);
  await typeAtEnd(b.page, box.id, ' from B');
  await expect.poll(held.sent).toBe(1);
  // More typed in B after its write went out is kept too
  await b.page.keyboard.type(' and more');

  await typeAtEnd(page, box.id, ' from A');
  await expect.poll(async () => textOf(await serverBoxes(api, p.id).then((all) => all.find((x) => x.id === box.id)))).toBe('Shared from A');

  held.release();
  await expect.poll(async () => (await serverBoxes(api, p.id)).length).toBe(2);
  const all = await serverBoxes(api, p.id);
  const original = all.find((x) => x.id === box.id)!;
  const copy = all.find((x) => x.id !== box.id)!;
  expect(textOf(original)).toBe('Shared from A');
  expect(textOf(copy)).toBe('Shared from B and more');
  expect(copy.conflictOf).toBe(box.id);

  // Both tabs show the original with A's text and the copy with its chip
  for (const tab of [page, b.page]) {
    await expect(boxes(tab)).toHaveCount(2);
    await expect(boxById(tab, box.id)).toContainText('Shared from A');
    await expect(boxById(tab, copy.id)).toContainText('Shared from B and more');
    await expect(boxById(tab, copy.id).locator('.conflict-chip')).toHaveText(/^Conflicting copy · edited here at \d\d:\d\d$/);
  }

  // Keep this copy: an ordinary box again, everywhere
  await boxById(b.page, copy.id).getByRole('button', { name: 'Keep this copy' }).click();
  await expect.poll(async () => (await serverBoxes(api, p.id)).find((x) => x.id === copy.id)?.conflictOf).toBeNull();
  await expect(boxById(page, copy.id).locator('.conflict-chip')).toHaveCount(0);
  await expect(boxById(b.page, copy.id).locator('.conflict-chip')).toHaveCount(0);
  await b.close();
});

test('moving in one tab while typing in another → no conflict copy', async ({ page, api, browser, server }) => {
  const { page: p, box, path } = await seedPage(api, 'Move and type', 'Moving');
  await open(page, path, 'Moving');
  const b = await secondTab(browser, server.url);
  await open(b.page, path, 'Moving');

  // B types; its write is held until A's move has landed
  const held = await holdDocWrites(b.page);
  await typeAtEnd(b.page, box.id, ' typed');
  await expect.poll(held.sent).toBe(1);

  const frame = boxById(page, box.id);
  await frame.hover();
  const grip = frame.locator('.grip');
  await expect(grip).toHaveCSS('opacity', '1');
  const r = (await grip.boundingBox())!;
  await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
  await page.mouse.down();
  await page.mouse.move(r.x + r.width / 2 + 100, r.y + r.height / 2 + 80, { steps: 8 });
  await page.mouse.up();
  // Dropped on the 8 px grid: 40 + 100 → 136, 40 + 80 → 120
  const [x, y] = [snap(40 + 100, true), snap(40 + 80, true)];
  await expect.poll(async () => (await serverBoxes(api, p.id))[0]?.x).toBe(x);

  held.release();
  await expect.poll(async () => textOf((await serverBoxes(api, p.id))[0])).toBe('Moving typed');
  const all = await serverBoxes(api, p.id);
  expect(all).toHaveLength(1);
  expect([all[0].x, all[0].y, all[0].conflictOf]).toEqual([x, y, null]);

  // Each tab has both changes, and no copy
  for (const tab of [page, b.page]) {
    await expect(boxById(tab, box.id)).toContainText('Moving typed');
    await expect(boxes(tab)).toHaveCount(1);
    await expect(tab.locator('.conflict-chip')).toHaveCount(0);
  }
  await expect.poll(async () => (await boxById(b.page, box.id).evaluate((el) => (el as HTMLElement).style.left))).toBe(`${x}px`);
  await b.close();
});

test('page trashed in another tab keeps edits', async ({ page, api }) => {
  const { page: p, box, path } = await seedPage(api, 'Soon in Trash', 'Keep me');
  await open(page, path, 'Keep me');

  await api.delete(`/api/pages/${p.id}`);
  const banner = page.getByRole('status').filter({ hasText: 'This page is in Trash.' });
  await expect(banner).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Soon in Trash');
  expect(new URL(page.url()).pathname).toBe(path);

  // Box writes keep working on the trashed page
  await typeAtEnd(page, box.id, ' still saved');
  await expect.poll(async () => textOf((await serverBoxes(api, p.id))[0])).toBe('Keep me still saved');

  await banner.getByRole('button', { name: 'Restore' }).click();
  await expect(banner).toHaveCount(0);
  await expect.poll(async () => (await api.bootstrap()).pages.find((x) => x.id === p.id)?.deletedAt).toBeNull();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Soon in Trash');
  await expect(boxById(page, box.id)).toContainText('Keep me still saved');
});
