/**
 * Saving under strain: a reload and a server restart in the middle of an
 * edit lose nothing; two tabs typing in one box end with a conflict copy that
 * keeps both texts, while a move in one tab and typing in the other never
 * conflict; a duplicated tab gets its own id, so neither tab's change
 * replaces the other's; a box deleted elsewhere while typing here keeps the
 * text as a copy; a box the server refuses says why; and a page another tab
 * puts in Trash stays open here, says so with Restore, and keeps saving its
 * boxes' text, moves and new boxes. Every check of what was kept reads it back
 * from the server.
 */

import type { Browser, BrowserContext, Page as PwPage } from '@playwright/test';
import { ulid } from 'ulid';
import { snap, type Box, type Page, type PageContent, type TrashEntry } from '@daedalus/shared';
import { expect, LOCALE, openApp, test, trapOutside, VIEWPORT, ZONE, type Api } from './fixtures.ts';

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
  const outside = await trapOutside(context);
  context.on('weberror', (e) => errors.push(String(e.error())));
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

/** Drag a box by its grip; where it lands, on the 8 px grid. */
async function dragBox(page: PwPage, boxId: string, dx: number, dy: number) {
  const frame = boxById(page, boxId);
  await frame.hover();
  const grip = frame.locator('.grip');
  await expect(grip).toHaveCSS('opacity', '1');
  const r = (await grip.boundingBox())!;
  await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
  await page.mouse.down();
  await page.mouse.move(r.x + r.width / 2 + dx, r.y + r.height / 2 + dy, { steps: 8 });
  await page.mouse.up();
}

/** This tab's id, as its session keeps it. */
const tabOf = (page: PwPage) => page.evaluate(() => sessionStorage.getItem('daedalus:tab'));

/** The tabs holding a part of a pending record, read in the page. */
const partsOf = (page: PwPage, key: string) =>
  page.evaluate(
    (key) =>
      new Promise<string[]>((resolve, reject) => {
        const req = indexedDB.open('daedalus');
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const get = db.transaction('pending').objectStore('pending').get(key);
          get.onsuccess = () => {
            resolve(Object.keys((get.result as { parts?: object } | undefined)?.parts ?? {}).sort());
            db.close();
          };
        };
      }),
    key
  );

/** The text of each tab's part of a pending record, read in the page. */
const pendingTexts = async (page: PwPage, key: string) =>
  (
    await page.evaluate(
      (key) =>
        new Promise<unknown[]>((resolve, reject) => {
          const req = indexedDB.open('daedalus');
          req.onerror = () => reject(req.error);
          req.onsuccess = () => {
            const db = req.result;
            const get = db.transaction('pending').objectStore('pending').get(key);
            get.onsuccess = () => {
              resolve(Object.values((get.result as { parts?: Record<string, { doc?: unknown }> } | undefined)?.parts ?? {}).map((part) => part.doc));
              db.close();
            };
          };
        }),
      key
    )
  ).map((doc) => textOf({ doc } as Box));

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

test('a tab closed right after typing: the next tab brings the text back', async ({ page, context, api }, info) => {
  const { page: p, box, path } = await seedPage(api, 'Closed mid-edit', 'Begun');
  const typed = 'Begun and the last words';
  await open(page, path, 'Begun');
  // The pending store in use is the worker's, not the page's own
  await expect.poll(() => page.workers().map((w) => new URL(w.url()).pathname)).toContainEqual(expect.stringMatching(/\/pending\.worker-[\w-]+\.js$/));

  // While this tab is open the server gets none of its document writes; the next tab's are held until the gate opens
  const docWrites = /\/api\/boxes\/[^/]+\/doc$/;
  await page.route(docWrites, (route) => route.abort());
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));

  // Typed, and the tab closed at once (as a person closes it: beforeunload, pagehide), nothing waited for
  await typeAtEnd(page, box.id, ' and the last words');
  await page.close({ runBeforeUnload: true });

  const next = await context.newPage();
  await next.route(docWrites, async (route) => {
    await gate;
    await route.continue();
  });
  await openApp(next, path);
  await expect(boxById(next, box.id)).toContainText(typed);
  // The closed tab's last write is in this browser's store
  expect(await pendingTexts(next, `box:${box.id}`)).toEqual([typed]);
  // The closed tab's pagehide flush may have reached the server as the tab went (a request made then isn't routed)
  const flushed = textOf((await serverBoxes(api, p.id))[0]) === typed;

  // Let go: the next tab sends what it took over; one box, the text once, no copy
  release();
  await expect.poll(async () => (await serverBoxes(api, p.id)).map(textOf)).toEqual([typed]);
  await expect(status(next)).toHaveText('Saved');
  await expect.poll(() => pendingCount(next)).toBe(0);
  const recovered = flushed
    ? 'the pagehide flush reached the server; the next tab took over the pending store’s copy and sent the same text'
    : 'the pending store, taken over by the next tab (the pagehide flush didn’t reach the server)';
  info.annotations.push({ type: 'recovered by', description: recovered });
  console.log(`[close] ${recovered}`);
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

  await dragBox(page, box.id, 100, 80);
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

test('a duplicated tab gets its own id: text typed in one and a move in the other, both offline, both kept', async ({ page, api, context }) => {
  const { page: p, box, path } = await seedPage(api, 'Duplicated', 'Twice');
  await open(page, path, 'Twice');
  const original = await tabOf(page);
  expect(original).toBeTruthy();

  // Duplicate tab: the new tab starts with a copy of the session, the tab id in it
  const dup = await context.newPage();
  await dup.addInitScript((id) => {
    if (!sessionStorage.getItem('daedalus:tab')) sessionStorage.setItem('daedalus:tab', id);
  }, original!);
  await open(dup, path, 'Twice');
  await expect.poll(() => tabOf(dup)).not.toBe(original);
  const own = (await tabOf(dup))!;

  // The server out of reach for both: text typed in one, the box moved in the other; each keeps its own part
  await context.route(boxWrites, (route) => route.abort());
  await typeAtEnd(page, box.id, ' typed');
  await dragBox(dup, box.id, 100, 80);
  await expect.poll(() => partsOf(dup, `box:${box.id}`)).toEqual([original, own].sort());

  // The typing tab closes first; the server is back, the other tab reloads: both changes arrive
  await page.close();
  await context.unroute(boxWrites);
  await dup.reload();
  await expect.poll(async () => textOf((await serverBoxes(api, p.id))[0])).toBe('Twice typed');
  const [x, y] = [snap(40 + 100, true), snap(40 + 80, true)];
  await expect.poll(async () => (await serverBoxes(api, p.id)).map((b) => [b.x, b.y])).toEqual([[x, y]]);
  await expect(status(dup)).toHaveText('Saved');
  await expect.poll(() => pendingCount(dup)).toBe(0);
});

test('box deleted in another tab while typing here keeps the text as a copy', async ({ page, api }) => {
  const { page: p, box, path } = await seedPage(api, 'Deleted elsewhere', 'Doomed');
  await open(page, path, 'Doomed');

  // Typed here, its write still on the way when another tab deletes the box
  const held = await holdDocWrites(page);
  await typeAtEnd(page, box.id, ' but kept');
  await expect.poll(held.sent).toBe(1);
  await api.delete(`/api/boxes/${box.id}`);

  // The text comes back as a new box in its place, a conflicting copy of the deleted one
  await expect.poll(async () => (await serverBoxes(api, p.id)).length).toBe(1);
  const [copy] = await serverBoxes(api, p.id);
  expect(copy.id).not.toBe(box.id);
  expect([textOf(copy), copy.conflictOf, copy.x, copy.y]).toEqual(['Doomed but kept', box.id, 40, 40]);
  await expect(boxes(page)).toHaveCount(1);
  await expect(boxById(page, box.id)).toHaveCount(0);
  await expect(boxById(page, copy.id)).toContainText('Doomed but kept');
  await expect(boxById(page, copy.id).locator('.conflict-chip')).toHaveText(/^Conflicting copy · edited here at \d\d:\d\d$/);

  // The deleted box's write, let go, changes nothing (it is gone); the caret went with the text: typing goes on in the copy
  held.release();
  await page.keyboard.type(' and more');
  await expect.poll(async () => textOf((await serverBoxes(api, p.id))[0])).toBe('Doomed but kept and more');
  await expect(status(page)).toHaveText('Saved');
  await expect.poll(() => pendingCount(page)).toBe(0);

  // After a reload: still the copy, with its chip, and nothing else
  await page.reload();
  await expect(boxes(page)).toHaveCount(1);
  await expect(boxById(page, copy.id)).toContainText('Doomed but kept and more');
  await expect(boxById(page, copy.id).locator('.conflict-chip')).toBeVisible();
  expect(await serverBoxes(api, p.id)).toHaveLength(1);
});

test('a box the server refuses says why, and the top bar says Not saved', async ({ page, api }) => {
  const { page: p, box, path } = await seedPage(api, 'Refused', 'Big');
  await open(page, path, 'Big');

  const height = () => boxById(page, box.id).evaluate((el) => el.getBoundingClientRect().height);
  const tall = await height();
  await page.route(/\/api\/boxes\/[^/]+\/doc$/, (route) => route.fulfill({ status: 413, contentType: 'application/json', body: JSON.stringify({ error: 'too_large' }) }));
  await typeAtEnd(page, box.id, ' and bigger');
  await expect(status(page)).toHaveText('Not saved');
  await expect(status(page)).toHaveAttribute('data-tip', 'A box couldn’t be saved. Open it to see why.');
  const frame = boxById(page, box.id);
  const note = frame.locator('.refused');
  await expect(note).toHaveText('This box is too large to save (5 MB limit).');
  await expect(frame).toHaveAttribute('aria-describedby', (await note.getAttribute('id'))!);
  // On the box's top edge, out of its flow: the box keeps its height, so it runs into no box below
  expect(await height()).toBe(tall);
  const [chip, edge] = await Promise.all([note.boundingBox(), frame.boundingBox()]);
  expect(chip!.y).toBeLessThan(edge!.y);
  expect(chip!.y + chip!.height).toBeLessThanOrEqual(edge!.y + 16);
  // Kept here as typed
  await expect(frame).toContainText('Big and bigger');
  expect(textOf((await serverBoxes(api, p.id))[0])).toBe('Big');

  // The chip lets a press through to the grip under it: a drag that starts on it moves the box
  await frame.hover();
  await expect(frame.locator('.grip')).toHaveCSS('opacity', '1');
  // Where the chip and the grip overlap: the box's top edge, near its left
  const from = { x: chip!.x + 16, y: edge!.y + 6 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 80, from.y + 40, { steps: 8 });
  await page.mouse.up();
  const moved = (await frame.boundingBox())!;
  expect(moved.x - edge!.x).toBeGreaterThanOrEqual(72);
  expect(moved.y - edge!.y).toBeGreaterThanOrEqual(32);
  await frame.locator('.ProseMirror').click();
  await page.keyboard.press('End');

  // Made acceptable again: saved, and the marks go
  await page.unroute(/\/api\/boxes\/[^/]+\/doc$/);
  await page.keyboard.press('Backspace');
  await expect.poll(async () => textOf((await serverBoxes(api, p.id))[0])).toBe('Big and bigge');
  await expect(status(page)).toHaveText('Saved');
  await expect(note).toHaveCount(0);
  await expect(frame).not.toHaveAttribute('aria-describedby');
});

test('page trashed in another tab keeps edits', async ({ page, api, browser, server }) => {
  const { page: p, box, path } = await seedPage(api, 'Soon in Trash', 'Keep me');
  await open(page, path, 'Keep me');
  const b = await secondTab(browser, server.url);
  await open(b.page, path, 'Keep me');

  // The other tab deletes the page from its list
  const otherRow = b.page.getByRole('tree', { name: 'Pages' }).getByRole('treeitem', { name: 'Soon in Trash', exact: true });
  await otherRow.click({ button: 'right' });
  await b.page.getByRole('menuitem', { name: 'Delete' }).click();
  await expect(otherRow).toHaveCount(0);
  await expect.poll(async () => (await api.get<TrashEntry[]>('/api/trash')).map((e) => e.id)).toContain(p.id);

  // This tab keeps it open, saying it is in Trash, with Restore
  const banner = page.getByRole('status').filter({ hasText: 'This page is in Trash.' });
  await expect(banner).toBeVisible();
  await expect(banner.getByRole('button', { name: 'Restore' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Soon in Trash');
  expect(new URL(page.url()).pathname).toBe(path);

  // Box writes keep working on the trashed page: text, a move and a new box
  await typeAtEnd(page, box.id, ' still saved');
  await expect.poll(async () => textOf((await serverBoxes(api, p.id))[0])).toBe('Keep me still saved');
  await dragBox(page, box.id, 100, 80);
  const [x, y] = [snap(40 + 100, true), snap(40 + 80, true)];
  await expect.poll(async () => (await serverBoxes(api, p.id)).find((b) => b.id === box.id)).toMatchObject({ x, y });
  await typeNewBox(page, 400, 400, 'Made in Trash');
  await expect.poll(async () => (await serverBoxes(api, p.id)).map(textOf).sort()).toEqual(['Keep me still saved', 'Made in Trash']);
  await expect(status(page)).toHaveText('Saved');
  expect((await api.get<TrashEntry[]>('/api/trash')).map((e) => e.id)).toContain(p.id);

  // Restore: out of Trash with everything written meanwhile, here and in the other tab's list
  await banner.getByRole('button', { name: 'Restore' }).click();
  await expect(banner).toHaveCount(0);
  await expect.poll(async () => (await api.bootstrap()).pages.find((x) => x.id === p.id)?.deletedAt).toBeNull();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Soon in Trash');
  await expect(boxById(page, box.id)).toContainText('Keep me still saved');
  await expect(boxes(page)).toHaveCount(2);
  await expect(otherRow).toBeVisible();
  await b.close();
});
