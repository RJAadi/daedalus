/**
 * Images: a PNG pasted (as the clipboard carries it) or dropped on the page
 * becomes a box holding it; a wide one is scaled down to fit its box; the
 * corner handle resizes it with its aspect kept; a double-click opens it full
 * size and Escape closes that; the same image pasted twice is kept once; the
 * insert bar's Image picks a file; and a file that isn't an image, or an
 * upload that fails, leaves nothing behind and says so. The images are drawn
 * in the page (a canvas), so their sizes are known.
 */

import type { Locator, Page as PwPage } from '@playwright/test';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
import { ulid } from 'ulid';
import type { Asset, Box, DocJSON, Page, PageContent } from '@daedalus/shared';
import { expect, openApp, snackbar, test, type Api } from './fixtures.ts';

const canvas = (page: PwPage) => page.locator('.canvas');
const boxes = (page: PwPage) => canvas(page).locator('.box');
const images = (page: PwPage) => canvas(page).locator('.image img');
const viewer = (page: PwPage) => page.getByRole('dialog', { name: 'Image' });
const insertImage = (page: PwPage) => page.getByRole('toolbar', { name: 'Insert' }).getByRole('button', { name: 'Image' });

type ImageAttrs = { assetId: string; displayWidth: number | null; alt: string };
const imageDoc = (assetId: string, displayWidth: number | null = null): DocJSON => ({
  type: 'doc',
  content: [{ type: 'image', attrs: { assetId, displayWidth, alt: '' } }],
});

/** A new page in the first-run section with these box documents (at a set width, or none), opened. */
async function openPage(page: PwPage, api: Api, title: string, docs: DocJSON[] = [], width: number | null = null) {
  const boot = await api.bootstrap();
  const section = boot.sections[0];
  const made = await api.post<Page>('/api/pages', { sectionId: section.id, title });
  for (const [i, doc] of docs.entries()) {
    await api.post<Box>('/api/boxes', { id: ulid(), pageId: made.id, x: 40, y: 40 + i * 400, width, z: i, doc });
  }
  await openApp(page, `/n/${section.notebookId}/s/${section.id}/p/${made.id}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
  await expect(boxes(page)).toHaveCount(docs.length);
  return made;
}

const serverBoxes = async (api: Api, pageId: string): Promise<Box[]> => (await api.get<PageContent>(`/api/pages/${pageId}/content`)).boxes;
const nodeTypes = (doc: DocJSON) => (doc.content ?? []).map((n) => (n as { type: string }).type);
const imagesIn = (doc: DocJSON): ImageAttrs[] =>
  (doc.content ?? []).flatMap((n) => {
    const node = n as { type: string; attrs?: ImageAttrs };
    return node.type === 'image' && node.attrs ? [node.attrs] : [];
  });

/** A PNG drawn in the page: w × h, a field in one hue with a diagonal band, as base64. */
function drawPng(page: PwPage, w: number, h: number, hue = 210): Promise<string> {
  return page.evaluate(
    async ({ w, h, hue }) => {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const g = c.getContext('2d')!;
      g.fillStyle = `hsl(${hue} 70% 55%)`;
      g.fillRect(0, 0, w, h);
      g.strokeStyle = `hsl(${(hue + 150) % 360} 80% 40%)`;
      g.lineWidth = Math.max(8, Math.round(Math.min(w, h) / 8));
      g.beginPath();
      g.moveTo(0, 0);
      g.lineTo(w, h);
      g.stroke();
      const blob = await new Promise<Blob>((done) => c.toBlob((b) => done(b!), 'image/png'));
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let s = '';
      for (const b of bytes) s += String.fromCharCode(b);
      return btoa(s);
    },
    { w, h, hue }
  );
}

/** A paste into what has focus, of files only (as a screenshot tool leaves the clipboard). */
function pasteFile(page: PwPage, b64: string, name = 'image.png', type = 'image/png') {
  return page.evaluate(
    ({ b64, name, type }) => {
      const data = new DataTransfer();
      data.items.add(new File([Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0))], name, { type }));
      const target = document.activeElement ?? document.body;
      target.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    },
    { b64, name, type }
  );
}

/** Files dropped at (x, y) on the canvas. */
async function dropFile(page: PwPage, at: { x: number; y: number }, b64: string, name: string, type: string) {
  const files = await page.evaluateHandle(
    ({ b64, name, type }) => {
      const data = new DataTransfer();
      data.items.add(new File([Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0))], name, { type }));
      return data;
    },
    { b64, name, type }
  );
  await canvas(page).dispatchEvent('dragover', { dataTransfer: files, clientX: at.x, clientY: at.y });
  await canvas(page).dispatchEvent('drop', { dataTransfer: files, clientX: at.x, clientY: at.y });
}

/** A press on an empty spot: the caret there, in a box that exists once something is typed or pasted. */
async function caretOnCanvas(page: PwPage, x: number, y: number) {
  const c = (await canvas(page).boundingBox())!;
  await page.mouse.click(c.x + x, c.y + y);
  await expect(boxes(page).last().locator('.ProseMirror')).toBeFocused();
  return { x: c.x + x, y: c.y + y };
}

/** The image shows: loaded, with its own size. */
async function expectLoaded(img: Locator) {
  await expect(img).toBeVisible();
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => (el.complete ? el.naturalWidth : 0))).toBeGreaterThan(0);
}

/** An image stored through the API, from a PNG drawn in the page. */
async function seedImage(page: PwPage, api: Api, w: number, h: number): Promise<Asset> {
  const b64 = await drawPng(page, w, h);
  return api.upload<Asset>('/api/assets', Buffer.from(b64, 'base64'), 'image/png', { 'X-Filename': 'seed.png' });
}

test('paste a PNG (DataTransfer) → image box', async ({ page, api }) => {
  const made = await openPage(page, api, 'Image paste page');
  const png = await drawPng(page, 320, 180);
  const at = await caretOnCanvas(page, 200, 120);
  const uploaded = page.waitForResponse((r) => r.url().endsWith('/api/assets') && r.request().method() === 'POST');
  await pasteFile(page, png);
  const asset = (await (await uploaded).json()) as Asset;
  expect(asset.mime).toBe('image/png');

  await expect(images(page)).toHaveCount(1);
  await expectLoaded(images(page));
  await expect(images(page)).toHaveAttribute('src', `/api/assets/${asset.id}`);
  // At its own size, where the caret was put
  const shown = (await images(page).boundingBox())!;
  expect(Math.round(shown.width)).toBe(320);
  expect(Math.round(shown.height)).toBe(180);
  expect(Math.abs(shown.x - at.x)).toBeLessThanOrEqual(24);
  expect(Math.abs(shown.y - at.y)).toBeLessThanOrEqual(32);

  await expect.poll(async () => (await serverBoxes(api, made.id)).map((b) => imagesIn(b.doc))).toEqual([[{ assetId: asset.id, displayWidth: null, alt: '' }]]);
  // What is stored is what was pasted
  expect(Buffer.from(await api.bytes(`/api/assets/${asset.id}`)).toString('base64')).toBe(png);
});

test('a wide image is scaled down to fit its box', async ({ page, api }) => {
  await openPage(page, api, 'Image wide page');
  const png = await drawPng(page, 1600, 400, 30);
  await caretOnCanvas(page, 48, 40);
  await pasteFile(page, png, 'wide.png');
  await expectLoaded(images(page));
  const box = (await boxes(page).first().boundingBox())!;
  const shown = (await images(page).boundingBox())!;
  expect(shown.width).toBeLessThan(box.width);
  expect(box.width).toBeLessThanOrEqual(640);
  expect(shown.height / shown.width).toBeCloseTo(400 / 1600, 2);
});

test('drop a PNG on an empty spot → an image box at the drop point', async ({ page, api }) => {
  const made = await openPage(page, api, 'Image drop page');
  const png = await drawPng(page, 200, 120, 120);
  const c = (await canvas(page).boundingBox())!;
  const at = { x: c.x + 360, y: c.y + 220 };
  await dropFile(page, at, png, 'dropped.png', 'image/png');
  await expectLoaded(images(page));
  const shown = (await images(page).boundingBox())!;
  expect(Math.abs(shown.x - at.x)).toBeLessThanOrEqual(24);
  expect(Math.abs(shown.y - at.y)).toBeLessThanOrEqual(32);
  await expect.poll(async () => (await serverBoxes(api, made.id)).map((b) => nodeTypes(b.doc))).toEqual([['image']]);
});

test('a PNG dropped on a code block goes into its box beside the block, the code untouched', async ({ page, api }) => {
  const code = 'kubectl get pods -n demo\n\tindented line';
  const made = await openPage(page, api, 'Image on code page', [
    { type: 'doc', content: [{ type: 'code_block', attrs: { language: 'shell', languageSource: 'user', lineNumbers: null }, content: [{ type: 'text', text: code }] }] },
  ]);
  const content = canvas(page).locator('.cm-content');
  await expect(content).toBeVisible();
  const png = await drawPng(page, 120, 80, 0);
  const files = await page.evaluateHandle((b64) => {
    const data = new DataTransfer();
    data.items.add(new File([Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0))], 'onto-code.png', { type: 'image/png' }));
    return data;
  }, png);
  const at = (await content.boundingBox())!;
  const point = { dataTransfer: files, clientX: at.x + 40, clientY: at.y + 8 };
  await content.dispatchEvent('dragover', point);
  await content.dispatchEvent('drop', point);

  await expectLoaded(images(page));
  await expect.poll(async () => nodeTypes((await serverBoxes(api, made.id))[0].doc)).toEqual(['code_block', 'image']);
  const [box] = await serverBoxes(api, made.id);
  const block = (box.doc.content ?? []).find((n) => (n as { type: string }).type === 'code_block') as { content: { text: string }[] };
  expect(block.content.map((t) => t.text).join('')).toBe(code);
  expect(await content.evaluate((el) => (el as HTMLElement).innerText.replace(/\n$/, ''))).toBe(code);
});

test('resize keeps aspect', async ({ page, api }) => {
  await openApp(page);
  const asset = await seedImage(page, api, 400, 300);
  const made = await openPage(page, api, 'Image resize page', [imageDoc(asset.id)]);
  const img = images(page);
  await expectLoaded(img);
  await img.click();
  const handle = canvas(page).locator('.image .fig-handle');
  await expect(handle).toBeVisible();

  const before = (await img.boundingBox())!;
  expect(Math.round(before.width)).toBe(400);
  const h = (await handle.boundingBox())!;
  await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
  await page.mouse.down();
  await page.mouse.move(h.x + h.width / 2 - 60, h.y + h.height / 2, { steps: 4 });
  await page.mouse.move(h.x + h.width / 2 - 160, h.y + h.height / 2 + 40, { steps: 4 });
  await page.mouse.up();

  await expect.poll(async () => Math.round((await img.boundingBox())!.width)).toBe(240);
  const after = (await img.boundingBox())!;
  expect(after.height / after.width).toBeCloseTo(300 / 400, 2);
  await expect.poll(async () => imagesIn((await serverBoxes(api, made.id))[0].doc)[0]?.displayWidth).toBe(240);

  // Back from the server after a reload, at the width it was given, the same shape
  await page.reload();
  await expectLoaded(img);
  const kept = (await img.boundingBox())!;
  expect(Math.round(kept.width)).toBe(240);
  expect(Math.round(kept.height)).toBe(180);
});

/** The corner handle of the selected picture dragged by dx: where the pointer was on each step, and the handle then. */
async function dragHandle(page: PwPage, dx: number, steps: number[]) {
  const handle = canvas(page).locator('.fig-handle').first();
  const h = (await handle.boundingBox())!;
  const x0 = h.x + h.width / 2;
  const y0 = h.y + h.height / 2;
  await page.mouse.move(x0, y0);
  await page.mouse.down();
  const seen: { pointer: number; handle: number }[] = [];
  for (const step of steps) {
    await page.mouse.move(x0 + step, y0 + step * 0.1, { steps: 3 });
    const now = (await handle.boundingBox())!;
    seen.push({ pointer: x0 + step, handle: now.x + now.width / 2 });
  }
  await page.mouse.move(x0 + dx, y0 + dx * 0.1, { steps: 3 });
  await page.mouse.up();
  return seen;
}

/** The most a box without a set width lets its text be: its widest less its padding. */
const autoRoom = (box: Locator) =>
  box.evaluate((el) => {
    const css = getComputedStyle(el);
    return parseFloat(css.maxWidth) - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);
  });

test('a resize past what the box can show stops there: the width kept is the width shown', async ({ page, api }) => {
  await openApp(page);
  const asset = await seedImage(page, api, 400, 300);
  const made = await openPage(page, api, 'Image resize cap page', [imageDoc(asset.id)]);
  const img = images(page);
  await expectLoaded(img);
  await img.click();
  const most = await autoRoom(boxes(page).first());
  expect(most).toBe(624);

  // Under the pointer on the way, then held at the most the box can show as the pointer goes on
  const seen = await dragHandle(page, 450, [100, 200, 300, 450]);
  expect(Math.abs(seen[0].handle - seen[0].pointer)).toBeLessThanOrEqual(2);
  expect(Math.abs(seen[1].handle - seen[1].pointer)).toBeLessThanOrEqual(2);
  expect(seen[3].handle).toBeLessThan(seen[3].pointer - 100);
  await expect.poll(async () => imagesIn((await serverBoxes(api, made.id))[0].doc)[0]?.displayWidth).toBe(most);
  expect(Math.round((await img.boundingBox())!.width)).toBe(most);
  // The box itself is as it was: no width of its own
  expect((await serverBoxes(api, made.id))[0].width).toBeNull();

  await page.reload();
  await expectLoaded(img);
  expect(Math.round((await img.boundingBox())!.width)).toBe(most);
});

test('in a box with a set width, a resize goes as wide as that width allows', async ({ page, api }) => {
  await openApp(page);
  const asset = await seedImage(page, api, 400, 300);
  const made = await openPage(page, api, 'Image resize wide box page', [imageDoc(asset.id)], 900);
  const img = images(page);
  await expectLoaded(img);
  await img.click();
  await dragHandle(page, 400, []);
  await expect.poll(async () => imagesIn((await serverBoxes(api, made.id))[0].doc)[0]?.displayWidth).toBe(800);
  const shown = (await img.boundingBox())!;
  expect(Math.round(shown.width)).toBe(800);
  expect(Math.round(shown.height)).toBe(600);
});

test('viewer opens and closes', async ({ page, api }) => {
  await openApp(page);
  const asset = await seedImage(page, api, 2400, 1500);
  await openPage(page, api, 'Image viewer page', [imageDoc(asset.id, 300)]);
  await expectLoaded(images(page));

  await images(page).dblclick();
  await expect(viewer(page)).toBeVisible();
  const big = viewer(page).locator('img');
  await expectLoaded(big);
  await expect(viewer(page)).toContainText('2400 × 1500');
  // Larger than the window: fitted, the aspect kept (its laid-out size: the dialog scales in as it opens); a
  // press shows it at its actual size, scrolling, and the bar's button fits it again
  const laidOut = () => big.evaluate((el: HTMLImageElement) => ({ w: el.offsetWidth, h: el.offsetHeight }));
  const fitted = await laidOut();
  expect(fitted.w).toBeLessThan(1440);
  expect(fitted.h / fitted.w).toBeCloseTo(1500 / 2400, 2);
  await big.click();
  await expect.poll(async () => (await laidOut()).w).toBe(2400);
  const stage = viewer(page).locator('.iv-stage');
  expect(await stage.evaluate((el) => el.scrollWidth > el.clientWidth && el.scrollLeft > 0)).toBe(true);
  await viewer(page).getByRole('button', { name: 'Fit to window' }).click();
  await expect.poll(laidOut).toEqual(fitted);
  // The bar's Actual size, with no point pressed: the middle of the image in the middle of the stage
  await viewer(page).getByRole('button', { name: 'Actual size' }).click();
  await expect.poll(async () => (await laidOut()).w).toBe(2400);
  const off = () =>
    stage.evaluate((el) => ({ x: el.scrollLeft - (el.scrollWidth - el.clientWidth) / 2, y: el.scrollTop - (el.scrollHeight - el.clientHeight) / 2 }));
  await expect.poll(async () => Math.max(...Object.values(await off()).map(Math.abs))).toBeLessThanOrEqual(1);
  await viewer(page).getByRole('button', { name: 'Fit to window' }).click();
  await expect.poll(laidOut).toEqual(fitted);

  await page.keyboard.press('Escape');
  await expect(viewer(page)).toHaveCount(0);
  // Focus is back in the box, the image as it was
  await expect(boxes(page).first().locator('.ProseMirror')).toBeFocused();
  await expect(images(page)).toHaveCount(1);
});

test('Enter on a selected image opens the viewer; Escape gives focus back to the box', async ({ page, api }) => {
  await openApp(page);
  const asset = await seedImage(page, api, 400, 300);
  const made = await openPage(page, api, 'Image Enter page', [imageDoc(asset.id, 300)]);
  await expectLoaded(images(page));
  await images(page).click();
  await page.keyboard.press('Enter');
  await expect(viewer(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(viewer(page)).toHaveCount(0);
  await expect(boxes(page).first().locator('.ProseMirror')).toBeFocused();
  expect((await serverBoxes(api, made.id)).map((b) => nodeTypes(b.doc))).toEqual([['image']]);
});

/** A PNG with a pHYs chunk at these pixels per metre (macOS writes 5669, 144 DPI, for a Retina screenshot), as base64. */
function withDensity(b64: string, perMetre: number): string {
  const png = Buffer.from(b64, 'base64');
  const data = Buffer.alloc(9);
  data.writeUInt32BE(perMetre, 0);
  data.writeUInt32BE(perMetre, 4);
  data.writeUInt8(1, 8);
  const body = Buffer.concat([Buffer.from('pHYs', 'latin1'), data]);
  const chunk = Buffer.alloc(4 + body.length + 4);
  chunk.writeUInt32BE(data.length, 0);
  body.copy(chunk, 4);
  chunk.writeUInt32BE(crc32(body), 4 + body.length);
  // After the signature (8) and the header chunk (25)
  return Buffer.concat([png.subarray(0, 33), chunk, png.subarray(33)]).toString('base64');
}

test('a Retina screenshot (a 144 DPI PNG) goes in at half its pixels', async ({ page, api }) => {
  const made = await openPage(page, api, 'Image retina page');
  const shot = withDensity(await drawPng(page, 640, 400, 270), 5669);
  await caretOnCanvas(page, 48, 40);
  await pasteFile(page, shot, 'Screenshot 2026-12-19 at 10.24.10.png');
  await expectLoaded(images(page));
  await expect.poll(async () => (await serverBoxes(api, made.id)).flatMap((b) => imagesIn(b.doc)).map((i) => i.displayWidth)).toEqual([320]);
  const shown = (await images(page).boundingBox())!;
  expect(Math.round(shown.width)).toBe(320);
  expect(Math.round(shown.height)).toBe(200);
  // Stored as it was pasted: every pixel kept
  expect(await images(page).evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(640);
});

test('the same image pasted twice uploads once (same asset id)', async ({ page, api, server }) => {
  const made = await openPage(page, api, 'Image twice page');
  const png = await drawPng(page, 240, 160, 300);
  const answers: Asset[] = [];
  page.on('response', async (r) => {
    if (r.url().endsWith('/api/assets') && r.request().method() === 'POST' && r.ok()) answers.push((await r.json()) as Asset);
  });

  // The folder of stored bytes (it outlives a test: each starts from a restored backup)
  const stored = () => readdirSync(join(server.dataDir, 'assets'), { withFileTypes: true }).filter((f) => f.isFile()).map((f) => f.name);
  const before = existsSync(join(server.dataDir, 'assets')) ? stored() : [];

  await caretOnCanvas(page, 48, 40);
  await pasteFile(page, png, 'first.png');
  await expect(images(page)).toHaveCount(1);
  await caretOnCanvas(page, 48, 360);
  await pasteFile(page, png, 'again.png');
  await expect(images(page)).toHaveCount(2);

  await expect.poll(async () => (await serverBoxes(api, made.id)).flatMap((b) => imagesIn(b.doc)).length).toBe(2);
  const ids = (await serverBoxes(api, made.id)).flatMap((b) => imagesIn(b.doc).map((i) => i.assetId));
  expect(new Set(ids).size).toBe(1);
  // The server answered both with the one it keeps (the first name), and holds its bytes once
  await expect.poll(() => answers.length).toBe(2);
  expect(answers[1]).toEqual(answers[0]);
  expect(answers[0].filename).toBe('first.png');
  expect(stored().filter((name) => !before.includes(name))).toEqual([answers[0].sha256]);
});

test('the insert bar’s Image: a picked file goes in a new box at the view’s centre, else at the caret, never over a selected image', async ({ page, api }) => {
  const made = await openPage(page, api, 'Image insert page');
  const png = Buffer.from(await drawPng(page, 160, 100, 60), 'base64');
  const pick = async (name: string) => {
    const chooser = page.waitForEvent('filechooser');
    await insertImage(page).click();
    const picker = await chooser;
    expect(picker.isMultiple()).toBe(false);
    await picker.setFiles({ name, mimeType: 'image/png', buffer: png });
  };

  // No box being typed in: a new box in the middle of what shows
  await pick('centre.png');
  await expect(images(page)).toHaveCount(1);
  await expectLoaded(images(page));
  const view = (await page.locator('.sheet-scroll').boundingBox())!;
  const centre = (await boxes(page).first().boundingBox())!;
  expect(Math.abs(centre.x + centre.width / 2 - (view.x + view.width / 2))).toBeLessThan(view.width / 4);
  expect(Math.abs(centre.y - (view.y + view.height / 2))).toBeLessThan(view.height / 4);
  await expect.poll(async () => (await serverBoxes(api, made.id)).map((b) => nodeTypes(b.doc))).toEqual([['image']]);

  // Typing in a box: at the caret, in that box
  await caretOnCanvas(page, 48, 40);
  await page.keyboard.type('Before');
  await pick('caret.png');
  await expect(images(page)).toHaveCount(2);
  /** The node types of the box typed in, as the server has it. */
  const typedIn = async () => {
    const box = (await serverBoxes(api, made.id)).find((b) => JSON.stringify(b.doc).includes('Before'));
    return box ? nodeTypes(box.doc) : [];
  };
  await expect.poll(typedIn).toEqual(['paragraph', 'image']);

  // That image selected: the next goes after it, and it stays
  await canvas(page).locator('.box', { hasText: 'Before' }).locator('.image img').click();
  await pick('after.png');
  await expect(images(page)).toHaveCount(3);
  await expect.poll(typedIn).toEqual(['paragraph', 'image', 'image']);
  expect((await serverBoxes(api, made.id)).length).toBe(2);
});

test('the insert bar’s Image, its box deleted elsewhere while the picker is open: the image goes in a new box where it was', async ({ page, api }) => {
  const text = (t: string): DocJSON => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] });
  const made = await openPage(page, api, 'Image gone box page', [text('Deleted elsewhere')]);
  const [box] = await serverBoxes(api, made.id);
  const png = Buffer.from(await drawPng(page, 160, 100, 120), 'base64');
  await boxes(page).first().locator('.box-doc').click();
  const chooser = page.waitForEvent('filechooser');
  await insertImage(page).click();
  const picker = await chooser;
  // Another tab deletes the box while the picker is open
  await api.delete(`/api/boxes/${box.id}`);
  await expect(boxes(page)).toHaveCount(0);
  await picker.setFiles({ name: 'kept.png', mimeType: 'image/png', buffer: png });
  await expect(images(page)).toHaveCount(1);
  await expectLoaded(images(page));
  await expect.poll(async () => (await serverBoxes(api, made.id)).map((b) => [nodeTypes(b.doc), b.x, b.y])).toEqual([[['image'], box.x, box.y]]);
});

test('a file that isn’t an image, or an upload that fails, leaves nothing behind and says so', async ({ page, api }) => {
  const made = await openPage(page, api, 'Image refused page', [
    { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Keep this text' }] }] },
  ]);
  // A text file dropped on an empty spot: no box, and why
  const c = (await canvas(page).boundingBox())!;
  await dropFile(page, { x: c.x + 400, y: c.y + 300 }, Buffer.from('just some notes').toString('base64'), 'notes.txt', 'text/plain');
  await expect(snackbar(page)).toContainText('Only PNG, JPEG, GIF and WebP images can be added.');
  await expect(boxes(page)).toHaveCount(1);

  // The server failing: the selected text stays, no image, and the snackbar says it didn't upload
  await page.route('**/api/assets', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"unknown"}' }));
  const png = await drawPng(page, 120, 80);
  await page.getByText('Keep this text').dblclick();
  await pasteFile(page, png);
  await expect(snackbar(page)).toContainText('Couldn’t upload the image. Try again.');
  await expect(images(page)).toHaveCount(0);
  await expect(boxes(page).first()).toContainText('Keep this text');
  expect(nodeTypes((await serverBoxes(api, made.id))[0].doc)).toEqual(['paragraph']);
  expect((await serverBoxes(api, made.id))[0].doc).toEqual({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Keep this text' }] }] });
});
