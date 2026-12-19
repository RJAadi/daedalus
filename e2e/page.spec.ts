/**
 * The free-form page: a press on an empty spot puts a caret there and the
 * box exists once something is typed; boxes are dragged by their grip (on
 * the 8 px grid, or freely with Alt), sized at their right edge, stacked from
 * the box menu, selected together, nudged, deleted and brought back; the page
 * grows to fit; the background follows Settings; and the header's title
 * saves as it is typed. Drags are real mouse events, and every check of what
 * was kept reads it back from the server.
 */

import type { Locator, Page as PwPage } from '@playwright/test';
import { ulid } from 'ulid';
import { snap, type Box, type Page, type PageContent } from '@daedalus/shared';
import { expect, openApp, snackbar, test, type Api } from './fixtures.ts';

const canvas = (page: PwPage) => page.locator('.canvas');
const boxes = (page: PwPage) => canvas(page).locator('.box');
const boxById = (page: PwPage, id: string) => canvas(page).locator(`.box[data-id="${id}"]`);
const title = (page: PwPage) => page.getByRole('heading', { level: 1 });

const text = (s: string) => ({ type: 'doc' as const, content: [{ type: 'paragraph', content: [{ type: 'text', text: s }] }] });

/** A new page in the first-run section, with boxes on it, opened. */
async function openPage(page: PwPage, api: Api, name: string, seed: Array<Partial<Box> & { text?: string }> = []) {
  const boot = await api.bootstrap();
  const section = boot.sections[0];
  const made = await api.post<Page>('/api/pages', { sectionId: section.id, title: name });
  const ids: string[] = [];
  for (const [i, b] of seed.entries()) {
    const id = ulid();
    ids.push(id);
    await api.post<Box>('/api/boxes', {
      id,
      pageId: made.id,
      x: b.x ?? 16,
      y: b.y ?? 16,
      width: b.width ?? null,
      z: b.z ?? i,
      doc: text(b.text ?? `Box ${i + 1}`),
    });
  }
  await openApp(page, `/n/${section.notebookId}/s/${section.id}/p/${made.id}`);
  await expect(title(page)).toHaveText(name);
  await expect(boxes(page)).toHaveCount(seed.length);
  return { page: made, ids };
}

const content = (api: Api, pageId: string) => api.get<PageContent>(`/api/pages/${pageId}/content`);
const serverBoxes = async (api: Api, pageId: string) => (await content(api, pageId)).boxes;
const serverBox = async (api: Api, id: string, pageId: string) => (await serverBoxes(api, pageId)).find((b) => b.id === id);

/** Where a box sits on the canvas, in canvas pixels. */
async function placeOf(page: PwPage, box: Locator) {
  const c = (await canvas(page).boundingBox())!;
  const b = (await box.boundingBox())!;
  return { x: Math.round(b.x - c.x), y: Math.round(b.y - c.y), w: b.width, h: b.height };
}

/** Press on a point of the canvas (canvas pixels). */
async function pressAt(page: PwPage, x: number, y: number) {
  const c = (await canvas(page).boundingBox())!;
  await page.mouse.click(c.x + x, c.y + y);
}

/** Drag from the middle of an element by (dx, dy), with real mouse events. */
async function dragBy(page: PwPage, handle: Locator, dx: number, dy: number) {
  const r = (await handle.boundingBox())!;
  const x0 = r.x + r.width / 2;
  const y0 = r.y + r.height / 2;
  await page.mouse.move(x0, y0);
  await page.mouse.down();
  await page.mouse.move(x0 + dx / 2, y0 + dy / 2, { steps: 6 });
  await page.mouse.move(x0 + dx, y0 + dy, { steps: 6 });
  await page.mouse.up();
}

/** A box's grip: shown on hover. */
async function grip(page: PwPage, box: Locator) {
  await box.hover();
  const g = box.locator('.grip');
  await expect(g).toHaveCSS('opacity', '1');
  return g;
}

test('click empty spot, type, reload: box is there at the snapped point', async ({ page, api }) => {
  const { page: p } = await openPage(page, api, 'First box');
  const posts: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/api/boxes')) posts.push(r.url());
  });

  // A caret at the press: the box's text starts there, on the 8 px grid
  await pressAt(page, 205, 133);
  await expect(boxes(page)).toHaveCount(1);
  await expect(boxes(page).locator('.ProseMirror')).toBeFocused();
  // Nothing exists until something is typed
  await page.waitForTimeout(150);
  expect(posts).toEqual([]);
  expect(await serverBoxes(api, p.id)).toEqual([]);

  await page.keyboard.type('Hello box');
  await expect.poll(async () => (await serverBoxes(api, p.id)).map((b) => [b.x, b.y, b.width, JSON.stringify(b.doc)])).toEqual([
    [200, 104, null, JSON.stringify(text('Hello box'))],
  ]);

  await page.reload();
  await expect(boxes(page)).toHaveCount(1);
  await expect(boxes(page).first()).toContainText('Hello box');
  const at = await placeOf(page, boxes(page).first());
  expect([at.x, at.y]).toEqual([200, 104]);
});

test('clicking away from an empty box leaves nothing', async ({ page, api }) => {
  const { page: p } = await openPage(page, api, 'Empty boxes');
  const posts: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/api/boxes')) posts.push(r.url());
  });

  await pressAt(page, 100, 100);
  await expect(boxes(page)).toHaveCount(1);
  // Pressing somewhere else: the empty box goes, and a caret waits at the new spot
  await pressAt(page, 500, 300);
  await expect(boxes(page)).toHaveCount(1);
  expect((await placeOf(page, boxes(page).first())).x).toBe(snap(500 - 8, true));
  // Esc leaves that one too: nothing is left
  await page.keyboard.press('Escape');
  await expect(boxes(page)).toHaveCount(0);

  // Typed, then emptied again: removed when it loses focus, on the server too
  await pressAt(page, 300, 200);
  await page.keyboard.type('x');
  await expect.poll(async () => (await serverBoxes(api, p.id)).length).toBe(1);
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Escape');
  await expect(boxes(page)).toHaveCount(0);
  await expect.poll(async () => (await serverBoxes(api, p.id)).length).toBe(0);
  expect(posts).toHaveLength(1);
});

test('drag with snap and with Alt', async ({ page, api }) => {
  const { page: p, ids } = await openPage(page, api, 'Dragging', [{ x: 16, y: 16, text: 'Drag me by the grip' }]);
  const box = boxById(page, ids[0]);

  // On the grid: 16 + 45 → 64, 16 + 29 → 48
  await dragBy(page, await grip(page, box), 45, 29);
  await expect.poll(async () => (await serverBox(api, ids[0], p.id))?.x).toBe(64);
  expect((await serverBox(api, ids[0], p.id))?.y).toBe(48);
  expect(await placeOf(page, box)).toMatchObject({ x: 64, y: 48 });
  // A drag leaves the box selected
  await expect(box).toHaveClass(/is-sel/);

  // With Alt held: exactly where it was let go, in whole pixels
  await page.keyboard.down('Alt');
  await dragBy(page, await grip(page, box), 13, 7);
  await page.keyboard.up('Alt');
  await expect.poll(async () => (await serverBox(api, ids[0], p.id))?.x).toBe(77);
  expect((await serverBox(api, ids[0], p.id))?.y).toBe(55);

  // Kept across a reload
  await page.reload();
  expect(await placeOf(page, boxById(page, ids[0]))).toMatchObject({ x: 77, y: 55 });
});

test('resize width and the 120 px minimum', async ({ page, api }) => {
  const { page: p, ids } = await openPage(page, api, 'Resizing', [{ x: 16, y: 16, text: 'A box whose width is set by hand' }]);
  const box = boxById(page, ids[0]);
  const w0 = (await placeOf(page, box)).w;
  expect((await serverBox(api, ids[0], p.id))?.width).toBeNull();

  await box.hover();
  await dragBy(page, box.locator('.rz'), 101, 0);
  const wide = snap(w0 + 101, true);
  await expect.poll(async () => (await serverBox(api, ids[0], p.id))?.width).toBe(wide);
  expect((await placeOf(page, box)).w).toBe(wide);
  // Height follows the content: the text now fits on fewer lines, never more
  expect(await box.evaluate((el) => el.style.height)).toBe('');

  // Not narrower than 120 px
  await box.hover();
  await dragBy(page, box.locator('.rz'), -1000, 0);
  await expect.poll(async () => (await serverBox(api, ids[0], p.id))?.width).toBe(120);
  expect((await placeOf(page, box)).w).toBe(120);
});

test('overlap and Bring to front', async ({ page, api }) => {
  const { page: p, ids } = await openPage(page, api, 'Stacking', [
    { x: 16, y: 16, z: 0, text: 'Underneath: a longer line of text so the two boxes overlap' },
    { x: 48, y: 40, z: 1, text: 'On top' },
  ]);
  const [under, over] = ids;
  const topAt = (x: number, y: number) =>
    page.evaluate(
      ([x, y]) => (document.elementFromPoint(x, y)?.closest('.box') as HTMLElement | null)?.dataset.id ?? null,
      [x, y]
    );
  const c = (await canvas(page).boundingBox())!;
  const overlap = [c.x + 64, c.y + 52] as const;
  expect(await topAt(...overlap)).toBe(over);

  const first = boxById(page, under);
  await first.hover();
  await first.getByRole('button', { name: 'Box options' }).click();
  const menu = page.getByRole('menu');
  await expect(menu.getByRole('menuitem')).toHaveText(['Bring to front', 'Send to back', /Delete box/]);
  await menu.getByRole('menuitem', { name: 'Bring to front' }).click();

  await expect.poll(() => topAt(...overlap)).toBe(under);
  await expect.poll(async () => (await serverBox(api, under, p.id))?.z).toBe(2);

  // And back underneath
  await first.hover();
  await first.getByRole('button', { name: 'Box options' }).click();
  await page.getByRole('menu').getByRole('menuitem', { name: 'Send to back' }).click();
  await expect.poll(async () => (await serverBox(api, under, p.id))?.z).toBe(0);
  await expect.poll(() => topAt(...overlap)).toBe(over);
});

test('multi-select, nudge and Delete with Undo', async ({ page, api }) => {
  const { page: p, ids } = await openPage(page, api, 'Selecting', [
    { x: 16, y: 16, text: 'First' },
    { x: 16, y: 200, text: 'Second' },
    { x: 400, y: 16, text: 'Third' },
  ]);
  const [a, b, c] = ids;

  await (await grip(page, boxById(page, a))).click();
  await (await grip(page, boxById(page, b))).click({ modifiers: ['Shift'] });
  await expect(boxById(page, a)).toHaveClass(/is-sel/);
  await expect(boxById(page, b)).toHaveClass(/is-sel/);
  await expect(boxById(page, c)).not.toHaveClass(/is-sel/);

  // Arrows move the selection one grid step each
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  await expect.poll(async () => (await serverBoxes(api, p.id)).map((x) => [x.id, x.x, x.y])).toEqual([
    [a, 32, 24],
    [b, 32, 208],
    [c, 400, 16],
  ]);

  await page.keyboard.press('Delete');
  await expect(boxes(page)).toHaveCount(1);
  await expect(snackbar(page)).toContainText('2 boxes deleted');
  await expect.poll(async () => (await serverBoxes(api, p.id)).map((x) => x.id)).toEqual([c]);

  await snackbar(page).getByRole('button', { name: 'Undo' }).click();
  await expect(boxes(page)).toHaveCount(3);
  // The same boxes, where they were, holding what they held
  await expect.poll(async () => (await serverBoxes(api, p.id)).map((x) => [x.id, x.x, x.y, JSON.stringify(x.doc)])).toEqual([
    [a, 32, 24, JSON.stringify(text('First'))],
    [b, 32, 208, JSON.stringify(text('Second'))],
    [c, 400, 16, JSON.stringify(text('Third'))],
  ]);

  // With no box being typed in, Ctrl+Z undoes page operations: here the nudges
  await (await grip(page, boxById(page, c))).click();
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await serverBoxes(api, p.id)).map((x) => [x.x, x.y])).toEqual([
    [16, 16],
    [16, 200],
    [400, 16],
  ]);
  await page.keyboard.press('Control+Shift+z');
  await expect.poll(async () => (await serverBox(api, a, p.id))?.x).toBe(32);

  // One box: "Box deleted"
  await (await grip(page, boxById(page, c))).click();
  await page.keyboard.press('Delete');
  await expect(snackbar(page)).toContainText('Box deleted');
});

test('page grows when a box is dragged past the right edge', async ({ page, api }) => {
  const { page: p, ids } = await openPage(page, api, 'Growing', [{ x: 16, y: 16, text: 'Off to the right, past the edge of the sheet' }]);
  const scroller = page.locator('.sheet-scroll');
  const sizes = () => scroller.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
  const before = await sizes();
  expect(before.scroll).toBe(before.client);

  const box = boxById(page, ids[0]);
  const sheet = (await scroller.boundingBox())!;
  const g = (await (await grip(page, box)).boundingBox())!;
  // Let go with the box's right edge past the sheet's (short of the edge where a drag scrolls the page along)
  await dragBy(page, await grip(page, box), sheet.x + sheet.width - 64 - (g.x + g.width / 2), 0);

  await expect.poll(async () => (await serverBox(api, ids[0], p.id))?.x ?? 0).toBeGreaterThan(400);
  const at = await placeOf(page, box);
  expect(at.x + at.w).toBeGreaterThan(before.client);
  await expect.poll(async () => (await sizes()).scroll).toBeGreaterThanOrEqual(Math.floor(at.x + at.w + 400));
  // The clipped edge fades, and the page scrolls sideways to the rest
  await expect(scroller).toHaveClass(/more-r/);
  await scroller.evaluate((el) => el.scrollTo({ left: el.scrollWidth }));
  await expect(box).toBeInViewport();
});

test('dots background', async ({ page, api }) => {
  await openPage(page, api, 'Backgrounds', [{ x: 16, y: 16, text: 'On the grid' }]);
  await expect(canvas(page)).toHaveAttribute('data-bg', 'plain');
  await expect(canvas(page)).toHaveCSS('background-image', 'none');

  // Settings changes it, live: dots on every second grid point from the canvas origin
  await api.patchSettings({ page: { background: 'dots' } });
  await expect(canvas(page)).toHaveAttribute('data-bg', 'dots');
  await expect(canvas(page)).toHaveCSS('background-image', /radial-gradient/);
  await expect(canvas(page)).toHaveCSS('background-size', '16px 16px');

  // Ruled lines on every third, the body line height
  await api.patchSettings({ page: { background: 'ruled' } });
  await expect(canvas(page)).toHaveAttribute('data-bg', 'ruled');
  await expect(canvas(page)).toHaveCSS('background-image', /linear-gradient/);
  await expect(canvas(page)).toHaveCSS('background-size', '100% 24px');

  // Never on the page head
  await expect(page.locator('.page-head')).toHaveCSS('background-image', 'none');
});

test('Esc leaves a box and keeps it selected, a second Esc deselects; Ctrl+Z undoes making it', async ({ page, api }) => {
  const { page: p } = await openPage(page, api, 'Leaving');
  await pressAt(page, 120, 120);
  await page.keyboard.type('Kept');
  await expect.poll(async () => (await serverBoxes(api, p.id)).length).toBe(1);

  // Inside the box, Ctrl+Z is the text's own undo (typing after a pause is its own step)
  await page.waitForTimeout(700);
  await page.keyboard.type('!');
  await page.keyboard.press('Control+z');
  await expect(boxes(page).first()).toHaveText('Kept');

  await page.keyboard.press('Escape');
  await expect(boxes(page).first()).toHaveClass(/is-sel/);
  await expect(boxes(page).locator('.ProseMirror')).not.toBeFocused();
  await page.keyboard.press('Escape');
  await expect(boxes(page).first()).not.toHaveClass(/is-sel/);

  // No box focused: Ctrl+Z undoes the page operation that made it
  await page.keyboard.press('Control+z');
  await expect(boxes(page)).toHaveCount(0);
  await expect.poll(async () => (await serverBoxes(api, p.id)).length).toBe(0);
  await page.keyboard.press('Control+Shift+z');
  await expect(boxes(page)).toHaveCount(1);
  await expect.poll(async () => (await serverBoxes(api, p.id)).map((b) => JSON.stringify(b.doc))).toEqual([JSON.stringify(text('Kept'))]);
});

test('the title saves as typed, and a rename from elsewhere waits until it is left', async ({ page, api }) => {
  const { page: p } = await openPage(page, api, 'Draft title');
  const pageRow = async () => (await api.bootstrap()).pages.find((x) => x.id === p.id)!;

  await title(page).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' two');
  await expect.poll(async () => (await pageRow()).title).toBe('Draft title two');
  // No line breaks in a title
  await page.keyboard.press('Enter');
  await expect(title(page)).not.toBeFocused();
  await expect(title(page)).toHaveText('Draft title two');

  // Renamed elsewhere while this field is being typed in: what is typed stays
  await title(page).click();
  await page.keyboard.press('End');
  const row = await pageRow();
  await api.patch(`/api/pages/${p.id}`, { version: row.version, title: 'Renamed in another tab' });
  await expect(page.getByRole('tree', { name: 'Pages' }).getByRole('treeitem', { name: 'Renamed in another tab' })).toBeVisible();
  await expect(title(page)).toHaveText('Draft title two');
  // Left without a change: the newer name shows
  await page.keyboard.press('Tab');
  await expect(title(page)).toHaveText('Renamed in another tab');

  // Emptied: the placeholder, and the title saved as ""
  await title(page).click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Backspace');
  await expect.poll(async () => (await pageRow()).title).toBe('');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { level: 1, name: 'Untitled page' })).toBeVisible();
});

test('a box is named by its first line and says when it is selected; the keys are said too', async ({ page, api }) => {
  const { ids } = await openPage(page, api, 'Named boxes', [
    { x: 16, y: 16, text: 'Rotate the SA keys' },
    { x: 16, y: 200, text: 'Check the pods' },
  ]);
  await expect(page.getByRole('group', { name: 'Rotate the SA keys', exact: true })).toHaveAttribute('aria-roledescription', 'box');
  await expect(boxById(page, ids[1])).toHaveAccessibleName('Check the pods');
  const status = page.locator('.sheet-scroll ~ [role="status"]');
  await expect(status).toHaveText('');

  // Selected from its text with Escape: described as selected, and the status says what the keys do
  await boxById(page, ids[0]).locator('.ProseMirror').click();
  await page.keyboard.press('Escape');
  await expect(boxById(page, ids[0])).toBeFocused();
  await expect(boxById(page, ids[0])).toHaveAccessibleDescription('Selected');
  await expect(status).toHaveText('Box selected. Arrows move it, Shift+Left and Shift+Right change its width, Enter edits it, Delete removes it.');
  await expect(boxById(page, ids[1])).toHaveAccessibleDescription('');
  await page.keyboard.press('Escape');
  await expect(status).toHaveText('');
  await expect(boxById(page, ids[0])).toHaveAccessibleDescription('');
});

test('Shift+Left and Shift+Right set a selected box’s width a grid step at a time; a pixel with snapping off', async ({ page, api }) => {
  const { page: p, ids } = await openPage(page, api, 'Keyboard widths', [{ x: 16, y: 16, width: 240, text: 'Wider and narrower' }]);
  const box = boxById(page, ids[0]);
  await box.locator('.ProseMirror').click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(async () => (await serverBox(api, ids[0], p.id))?.width).toBe(256);
  await expect.poll(async () => Math.round((await box.boundingBox())!.width)).toBe(256);
  await page.keyboard.press('Shift+ArrowLeft');
  await expect.poll(async () => (await serverBox(api, ids[0], p.id))?.width).toBe(248);
  // The place stays; the height follows the text
  expect((await serverBox(api, ids[0], p.id))?.x).toBe(16);
  // Steps in a row are one undo
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await serverBox(api, ids[0], p.id))?.width).toBe(240);

  await api.patchSettings({ editor: { snap: false } });
  await expect.poll(() => page.evaluate(() => document.activeElement?.classList.contains('box'))).toBe(true);
  await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(async () => (await serverBox(api, ids[0], p.id))?.width).toBe(241);
  await api.patchSettings({ editor: { snap: true } });
});

test('a box deleted from the keyboard: the snackbar takes no focus once gone, and focus on it goes back', async ({ page, api }) => {
  const { ids } = await openPage(page, api, 'Snackbar focus', [
    { x: 16, y: 16, text: 'Goes' },
    { x: 16, y: 200, text: 'Stays' },
  ]);
  await boxById(page, ids[0]).locator('.ProseMirror').click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Delete');
  await expect(snackbar(page)).toContainText('Box deleted');
  await expect(canvas(page)).toBeFocused();
  // Into the snackbar by the keyboard, and out again with Dismiss: focus goes back to the page
  await snackbar(page).getByRole('button', { name: 'Dismiss' }).focus();
  await page.keyboard.press('Enter');
  await expect(snackbar(page)).toHaveCount(0);
  await expect(canvas(page)).toBeFocused();
  // What is left of it while it slides away is out of the accessibility tree, and inert
  const bar = page.locator('.snackbar');
  await expect(bar.getByRole('button')).toHaveCount(0);
  expect(await bar.locator('button').evaluateAll((els) => els.map((b) => (b as HTMLElement).inert))).toEqual([true, true]);
  await bar.locator('.snackbar-close').evaluate((b) => (b as HTMLElement).focus());
  await expect(bar.locator('.snackbar-close')).not.toBeFocused();
});

test('keyboard focus on the title and a box’s text shows the 2 px ring; a click shows the hairline only', async ({ page, api }) => {
  const { ids } = await openPage(page, api, 'Focus rings', [{ x: 16, y: 16, text: 'Ring me' }]);
  const title = page.getByRole('heading', { level: 1 });
  const text = boxById(page, ids[0]).locator('.ProseMirror');
  const ring = (l: Locator) => l.evaluate((el) => {
    const s = getComputedStyle(el);
    return s.outlineStyle === 'none' ? 'none' : `${s.outlineWidth} ${s.outlineStyle}`;
  });

  // Clicked: the hairline, no ring
  await title.click();
  await expect(title).toBeFocused();
  expect(await ring(title)).toBe('none');
  await text.click();
  expect(await ring(boxById(page, ids[0]))).toBe('none');

  // From the keyboard: Escape leaves the text (the box selected), Enter goes back in; the box shows the ring
  await page.keyboard.press('Escape');
  await page.keyboard.press('Enter');
  await expect(text).toBeFocused();
  expect(await ring(boxById(page, ids[0]))).toBe('2px solid');
  // Skip to page, from the keyboard, lands on the title: the ring
  await page.getByRole('link', { name: 'Skip to page' }).focus();
  await page.keyboard.press('Enter');
  await expect(title).toBeFocused();
  expect(await ring(title)).toBe('2px solid');
});
