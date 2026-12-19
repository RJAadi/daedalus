/**
 * Diagrams, with the pinned draw.io editor served by the app itself: insert
 * one and draw in it, reopen it, download it, drop a .drawio file on the
 * page, get an unsaved edit back after a reload, find a label through
 * search, keep both versions when a save meets a newer one, an editor that
 * doesn't load (nothing is made), the preview's colours following the app's
 * light or dark mode rather than the system's, and no request leaving the
 * machine.
 */

import type { Locator, Page as PwPage } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ulid } from 'ulid';
import type { Box, DiagramFull, DiagramMeta, DocJSON, Page, PageContent, SearchHit } from '@daedalus/shared';
import { expect, mode, openApp, ROOT, test, type Api } from './fixtures.ts';

/** Exported by the pinned draw.io editor itself: one rectangle labelled "Fixture gateway". */
const fixture = (name: string) => readFileSync(join(ROOT, 'web', 'test', 'fixtures', 'diagrams', name));
const FIXTURE_XML = fixture('fixture.drawio').toString('utf8');
const FIXTURE_SVG = fixture('fixture.drawio.svg').toString('utf8');

const canvas = (page: PwPage) => page.locator('.canvas');
const boxes = (page: PwPage) => canvas(page).locator('.box');
const previews = (page: PwPage) => canvas(page).locator('.diagram img');
const editor = (page: PwPage) => page.getByRole('dialog', { name: 'Diagram editor' });
const drawio = (page: PwPage) => page.frameLocator('iframe[title="draw.io diagram editor"]');
const insertBar = (page: PwPage) => page.getByRole('toolbar', { name: 'Insert' });

const diagramDoc = (id: string, displayWidth: number | null = null): DocJSON => ({
  type: 'doc',
  content: [{ type: 'diagram', attrs: { diagramId: id, displayWidth } }],
});

/** A diagram made through the API (the fixture's XML and SVG unless given). */
async function seedDiagram(api: Api, xml = FIXTURE_XML, svg = FIXTURE_SVG): Promise<DiagramMeta> {
  return api.post<DiagramMeta>('/api/diagrams', { id: ulid(), xml, svg });
}

/** A new page in the first-run section with these box documents, opened. */
async function openPage(page: PwPage, api: Api, title: string, docs: DocJSON[] = []) {
  const boot = await api.bootstrap();
  const section = boot.sections[0];
  const made = await api.post<Page>('/api/pages', { sectionId: section.id, title });
  const ids: string[] = [];
  for (const [i, doc] of docs.entries()) {
    const id = ulid();
    ids.push(id);
    await api.post<Box>('/api/boxes', { id, pageId: made.id, x: 40, y: 40 + i * 240, width: null, z: i, doc });
  }
  await openApp(page, `/n/${section.notebookId}/s/${section.id}/p/${made.id}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
  await expect(boxes(page)).toHaveCount(docs.length);
  return { page: made, ids };
}

const content = (api: Api, pageId: string) => api.get<PageContent>(`/api/pages/${pageId}/content`);

/** The diagram ids a box's document holds. */
const diagramIds = (doc: DocJSON): string[] =>
  (doc.content ?? []).flatMap((n) => {
    const node = n as { type?: string; attrs?: { diagramId?: string } };
    return node.type === 'diagram' && node.attrs?.diagramId ? [node.attrs.diagramId] : [];
  });

/** draw.io is up in the editor dialog: its shapes are there to click. */
async function editorReady(page: PwPage) {
  await expect(editor(page)).toBeVisible();
  await expect(drawio(page).locator('.geSidebar a.geItem').first()).toBeVisible({ timeout: 20_000 });
}

/** A rectangle from draw.io's shapes (it lands in the middle of the view, selected), then its label. */
async function addRectangle(page: PwPage, label: string) {
  const frame = drawio(page);
  await frame.locator('.geSidebar a.geItem').first().click();
  // Selected: its handles show; F2 edits its label in place
  await expect(frame.locator('.geDiagramContainer .mxCellEditor, .geDiagramContainer svg image, .geDiagramContainer svg [cursor="nwse-resize"]').first()).toBeAttached();
  await page.keyboard.press('F2');
  const field = frame.locator('.mxCellEditor[contenteditable="true"]');
  await expect(field).toBeFocused();
  await page.keyboard.insertText(label);
  await expect(field).toHaveText(label);
  // Escape ends the editing and keeps the label
  await page.keyboard.press('Escape');
  await expect(field).toHaveCount(0);
}

const saveAndExit = (page: PwPage) => drawio(page).getByRole('button', { name: 'Save & Exit', exact: true }).click();

/**
 * Select the diagram and open its menu at `item` (Download). The pill is
 * brought into view first and the scroll let settle: a menu closes when the
 * page scrolls, and the scroll a click makes on its way would close it.
 */
async function openDiagramMenu(page: PwPage, item: string) {
  await previews(page).click();
  const more = page.getByRole('toolbar', { name: 'Diagram' }).getByRole('button', { name: 'Diagram options' });
  await expect(page.getByRole('toolbar', { name: 'Diagram' }).getByRole('button', { name: 'Edit' })).toBeVisible();
  await more.scrollIntoViewIfNeeded();
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await more.click();
  await page.getByRole('menuitem', { name: item }).click();
}

/** The image shows: loaded and drawn with some width. */
async function expectLoaded(img: Locator) {
  await expect(img).toBeVisible();
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => (el.complete ? el.naturalWidth : 0))).toBeGreaterThan(0);
}

/** The colour at (x, y) of an element as rendered on screen, as `r,g,b`. */
async function pixel(page: PwPage, target: Locator, x: number, y: number): Promise<string> {
  const png = (await target.screenshot()).toString('base64');
  return page.evaluate(
    async ({ png, x, y }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${png}`;
      await image.decode();
      const c = document.createElement('canvas');
      c.width = image.width;
      c.height = image.height;
      const g = c.getContext('2d')!;
      g.drawImage(image, 0, 0);
      return [...g.getImageData(x, y, 1, 1).data].slice(0, 3).join(',');
    },
    { png, x, y }
  );
}

test('insert, draw a rectangle in the editor, Save & Exit → preview img visible', async ({ page, api }) => {
  const p = await openPage(page, api, 'Diagram insert page');
  await insertBar(page).getByRole('button', { name: 'Diagram' }).click();
  await editorReady(page);
  await addRectangle(page, 'Gateway');
  await saveAndExit(page);

  await expect(editor(page)).toHaveCount(0);
  await expect(previews(page)).toHaveCount(1);
  await expectLoaded(previews(page));

  // One box holding the diagram; the XML has the label; the preview's address names the version and save time
  await expect.poll(async () => (await content(api, p.page.id)).boxes.length).toBe(1);
  const [box] = (await content(api, p.page.id)).boxes;
  const [id] = diagramIds(box.doc);
  const saved = await api.get<DiagramFull>(`/api/diagrams/${id}`);
  expect(saved.xml).toContain('Gateway');
  expect(saved.version).toBe(1);
  await expect(previews(page)).toHaveAttribute('src', `/api/diagrams/${id}/preview.svg?v=${saved.version}-${Date.parse(saved.updatedAt)}`);
});

test('double-click reopens with the shape', async ({ page, api }) => {
  const diagram = await seedDiagram(api);
  await openPage(page, api, 'Diagram reopen page', [diagramDoc(diagram.id)]);
  await expectLoaded(previews(page));
  await previews(page).dblclick();
  await editorReady(page);
  await expect(drawio(page).getByText('Fixture gateway', { exact: true })).toBeVisible();
  // Nothing changed: Exit closes it at once, and the diagram is as it was
  await drawio(page).getByRole('button', { name: 'Exit', exact: true }).click();
  await expect(editor(page)).toHaveCount(0);
  expect((await api.get<DiagramFull>(`/api/diagrams/${diagram.id}`)).version).toBe(diagram.version);
});

test('Download .drawio contains the label', async ({ page, api }) => {
  const diagram = await seedDiagram(api);
  await openPage(page, api, 'Network: edge / core', [diagramDoc(diagram.id)]);
  await openDiagramMenu(page, 'Download');
  const downloading = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: '.drawio' }).click();
  const download = await downloading;
  // Named after the page (what a file system refuses becomes a dash)
  expect(download.suggestedFilename()).toBe('Network- edge - core.drawio');
  const text = readFileSync((await download.path())!, 'utf8');
  expect(text).toContain('Fixture gateway');
  expect(text).toBe(FIXTURE_XML);
});

test('drop a .drawio file → preview at the drop point', async ({ page, api }) => {
  const p = await openPage(page, api, 'Diagram drop page');
  const c = (await canvas(page).boundingBox())!;
  const at = { x: c.x + 320, y: c.y + 200 };
  const files = await page.evaluateHandle((b64) => {
    const data = new DataTransfer();
    const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
    data.items.add(new File([bytes], 'network.drawio'));
    return data;
  }, fixture('fixture.drawio').toString('base64'));
  await canvas(page).dispatchEvent('dragover', { dataTransfer: files, clientX: at.x, clientY: at.y });
  await canvas(page).dispatchEvent('drop', { dataTransfer: files, clientX: at.x, clientY: at.y });

  await expect(previews(page)).toHaveCount(1, { timeout: 30_000 });
  await expectLoaded(previews(page));
  // The picture starts where it was dropped (the box's corner a grid step or so up and left of it)
  const shown = (await previews(page).boundingBox())!;
  expect(Math.abs(shown.x - at.x)).toBeLessThanOrEqual(16);
  expect(Math.abs(shown.y - at.y)).toBeLessThanOrEqual(24);

  await expect.poll(async () => (await content(api, p.page.id)).boxes.length).toBe(1);
  const [box] = (await content(api, p.page.id)).boxes;
  const [id] = diagramIds(box.doc);
  expect((await api.get<DiagramFull>(`/api/diagrams/${id}`)).xml).toContain('Fixture gateway');
});

test('draft restore after reload', async ({ page, api }) => {
  const diagram = await seedDiagram(api);
  await openPage(page, api, 'Diagram draft page', [diagramDoc(diagram.id)]);
  await previews(page).dblclick();
  await editorReady(page);
  const drafted = page.waitForResponse((r) => r.url().endsWith(`/api/diagrams/${diagram.id}/draft`) && r.request().method() === 'PUT' && r.ok());
  await addRectangle(page, 'Unsaved shape');
  await drafted;

  // The tab goes before Save
  await page.reload();
  await expectLoaded(previews(page));
  const kept = await api.get<DiagramFull>(`/api/diagrams/${diagram.id}`);
  expect(kept.version).toBe(diagram.version);
  expect(kept.xml).not.toContain('Unsaved shape');
  expect(kept.draftXml).toContain('Unsaved shape');

  await previews(page).dblclick();
  const ask = page.getByRole('alertdialog', { name: 'Restore unsaved diagram changes?' });
  await expect(ask).toBeVisible();
  await expect(ask.getByRole('button', { name: 'Restore' })).toBeFocused();
  // Escape decides nothing: the editor closes, the draft stays and is offered again
  await page.keyboard.press('Escape');
  await expect(editor(page)).toHaveCount(0);
  expect((await api.get<DiagramFull>(`/api/diagrams/${diagram.id}`)).draftXml).toContain('Unsaved shape');
  await previews(page).dblclick();
  await expect(ask).toBeVisible();
  await ask.getByRole('button', { name: 'Restore' }).click();
  await editorReady(page);
  await expect(drawio(page).getByText('Unsaved shape', { exact: true })).toBeVisible();

  // Restored is unsaved: Exit asks first
  await drawio(page).getByRole('button', { name: 'Exit', exact: true }).click();
  const discard = page.getByRole('alertdialog', { name: 'Discard changes to this diagram?' });
  await expect(discard).toBeVisible();
  await discard.getByRole('button', { name: 'Keep editing' }).click();
  await expect(discard).toHaveCount(0);
  await saveAndExit(page);
  await expect(editor(page)).toHaveCount(0);
  await expect.poll(async () => (await api.get<DiagramFull>(`/api/diagrams/${diagram.id}`)).version).toBe(diagram.version + 1);
  const saved = await api.get<DiagramFull>(`/api/diagrams/${diagram.id}`);
  expect(saved.xml).toContain('Unsaved shape');
  expect(saved.draftXml).toBeNull();
});

/** The page's new-diagram draft as this browser keeps it (localStorage), or ''. */
const localDraft = (page: PwPage, pageId: string) =>
  page.evaluate((key) => localStorage.getItem(key) ?? '', `daedalus:diagram-draft:${pageId}`);

test('new diagram draft survives a reload', async ({ page, api }) => {
  const p = await openPage(page, api, 'Diagram new draft page');
  const posts: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && new URL(r.url()).pathname.startsWith('/api/diagrams')) posts.push(r.url());
  });
  await insertBar(page).getByRole('button', { name: 'Diagram' }).click();
  await editorReady(page);
  await addRectangle(page, 'Unsaved new shape');
  // The autosave keeps it in this browser: there is no diagram on the server yet
  await expect.poll(() => localDraft(page, p.page.id), { timeout: 15_000 }).toContain('Unsaved new shape');

  // The tab goes before the first Save
  await page.reload();
  const ask = page.getByRole('alertdialog', { name: 'Restore unsaved diagram changes?' });
  await expect(ask).toBeVisible();
  expect(posts).toEqual([]);
  expect((await content(api, p.page.id)).boxes).toEqual([]);

  await ask.getByRole('button', { name: 'Restore' }).click();
  await editorReady(page);
  await expect(drawio(page).getByText('Unsaved new shape', { exact: true })).toBeVisible();
  await saveAndExit(page);
  await expect(editor(page)).toHaveCount(0);

  // Placed as an insert with no box being typed in: a new box holding it
  await expect(previews(page)).toHaveCount(1);
  await expectLoaded(previews(page));
  await expect.poll(async () => (await content(api, p.page.id)).boxes.length).toBe(1);
  const [box] = (await content(api, p.page.id)).boxes;
  const [id] = diagramIds(box.doc);
  expect((await api.get<DiagramFull>(`/api/diagrams/${id}`)).xml).toContain('Unsaved new shape');
  expect(posts).toHaveLength(1);
  expect(await localDraft(page, p.page.id)).toBe('');

  // Nothing offered the next time
  await page.reload();
  await expectLoaded(previews(page));
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
});

test('a restored new diagram goes into the box it was inserted into', async ({ page, api }) => {
  const text: DocJSON = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Before the diagram' }] }] };
  const p = await openPage(page, api, 'Diagram new draft box page', [text]);
  await boxes(page).first().locator('.ProseMirror p').click();
  await page.keyboard.press('End');
  await insertBar(page).getByRole('button', { name: 'Diagram' }).click();
  await editorReady(page);
  await addRectangle(page, 'Boxed shape');
  await expect.poll(() => localDraft(page, p.page.id), { timeout: 15_000 }).toContain('Boxed shape');

  await page.reload();
  await page.getByRole('alertdialog', { name: 'Restore unsaved diagram changes?' }).getByRole('button', { name: 'Restore' }).click();
  await editorReady(page);
  await saveAndExit(page);
  await expect(editor(page)).toHaveCount(0);
  await expect(boxes(page)).toHaveCount(1);
  await expectLoaded(previews(page));
  await expect
    .poll(async () => (await content(api, p.page.id)).boxes.map((b) => (b.doc.content ?? []).map((n) => (n as { type: string }).type)))
    .toEqual([['paragraph', 'diagram']]);
  expect((await content(api, p.page.id)).boxes[0].id).toBe(p.ids[0]);
});

test('a new diagram’s draft discarded: gone, and nothing made', async ({ page, api }) => {
  const p = await openPage(page, api, 'Diagram new draft discard page');
  await insertBar(page).getByRole('button', { name: 'Diagram' }).click();
  await editorReady(page);
  await addRectangle(page, 'Throwaway shape');
  await expect.poll(() => localDraft(page, p.page.id), { timeout: 15_000 }).toContain('Throwaway shape');
  await page.reload();
  await page.getByRole('alertdialog', { name: 'Restore unsaved diagram changes?' }).getByRole('button', { name: 'Discard' }).click();
  await expect(editor(page)).toHaveCount(0);
  expect(await localDraft(page, p.page.id)).toBe('');
  expect((await content(api, p.page.id)).boxes).toEqual([]);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Diagram new draft discard page');
  await expect(editor(page)).toHaveCount(0);
});

test('search finds a diagram label', async ({ page, api }) => {
  const p = await openPage(page, api, 'Diagram search page');
  await insertBar(page).getByRole('button', { name: 'Diagram' }).click();
  await editorReady(page);
  await addRectangle(page, 'Zanzibar router');
  await saveAndExit(page);
  await expectLoaded(previews(page));
  await expect
    .poll(async () => (await api.get<SearchHit[]>(`/api/search?q=${encodeURIComponent('zanzibar')}`)).map((h) => h.pageId))
    .toContain(p.page.id);
});

test('a save over a newer version keeps both: a conflict copy holds this one', async ({ page, api }) => {
  const diagram = await seedDiagram(api);
  const p = await openPage(page, api, 'Diagram conflict page', [diagramDoc(diagram.id, 240)]);
  await previews(page).dblclick();
  await editorReady(page);
  // Saved elsewhere meanwhile
  const elsewhere = FIXTURE_XML.replace('Fixture gateway', 'Saved elsewhere');
  await api.put(`/api/diagrams/${diagram.id}`, { xml: elsewhere, svg: FIXTURE_SVG, version: diagram.version });
  await addRectangle(page, 'Edited here');
  await saveAndExit(page);

  await expect(editor(page)).toHaveCount(0);
  await expect(boxes(page)).toHaveCount(2);
  const copy = page.getByRole('group', { name: 'Conflicting copy' }).first();
  await expect(copy).toBeVisible();
  await expect(previews(page)).toHaveCount(2);

  await expect.poll(async () => (await content(api, p.page.id)).boxes.length).toBe(2);
  const all = (await content(api, p.page.id)).boxes;
  const original = all.find((b) => b.id === p.ids[0])!;
  const made = all.find((b) => b.id !== p.ids[0])!;
  expect(diagramIds(original.doc)).toEqual([diagram.id]);
  expect(made.conflictOf).toBe(original.id);
  expect(made.x).toBeGreaterThan(original.x);
  const [copyId] = diagramIds(made.doc);
  expect(copyId).not.toBe(diagram.id);
  expect((made.doc.content?.[0] as { attrs: { displayWidth: number } }).attrs.displayWidth).toBe(240);
  expect((await api.get<DiagramFull>(`/api/diagrams/${diagram.id}`)).xml).toBe(elsewhere);
  expect((await api.get<DiagramFull>(`/api/diagrams/${copyId}`)).xml).toContain('Edited here');
});

test('an editor that doesn’t load makes nothing', async ({ page, api }) => {
  test.setTimeout(90_000);
  const p = await openPage(page, api, 'Diagram failure page');
  const writes: string[] = [];
  page.on('request', (r) => {
    if (r.method() !== 'GET') writes.push(`${r.method()} ${new URL(r.url()).pathname}`);
  });
  await page.route('**/drawio/**', (route) => route.abort());
  await insertBar(page).getByRole('button', { name: 'Diagram' }).click();
  const failed = editor(page).getByRole('alert');
  await expect(failed).toHaveText(/The diagram editor didn’t load\./, { timeout: 25_000 });
  await expect(failed.getByRole('button', { name: 'Retry' })).toBeFocused();
  await failed.getByRole('button', { name: 'Close' }).click();
  await expect(editor(page)).toHaveCount(0);
  const after = await content(api, p.page.id);
  expect(after.boxes).toEqual([]);
  expect(writes.filter((w) => w.startsWith('POST /api/diagrams') || w.includes('/api/boxes'))).toEqual([]);
});

test('the preview follows the app’s light or dark mode, not the system’s', async ({ page, api }) => {
  const diagram = await seedDiagram(api);
  await openPage(page, api, 'Diagram colours page', [diagramDoc(diagram.id)]);
  await expectLoaded(previews(page));
  // The rectangle's fill, 20 px in: white in light, draw.io's dark fill (#121212) in dark
  const looks = [
    { app: 'dark', system: 'light', fill: '18,18,18' },
    { app: 'light', system: 'dark', fill: '255,255,255' },
    { app: 'dark', system: 'dark', fill: '18,18,18' },
  ] as const;
  for (const look of looks) {
    await test.step(`app ${look.app}, system ${look.system}`, async () => {
      await page.emulateMedia({ colorScheme: look.system });
      await api.patchSettings({ theme: { mode: look.app } });
      await expect.poll(() => mode(page)).toBe(look.app);
      await expect.poll(() => pixel(page, previews(page), 20, 20)).toBe(look.fill);
    });
  }
});

test('no outside requests', async ({ page, api, outsideRequests }) => {
  const requested: string[] = [];
  page.on('request', (r) => requested.push(r.url()));
  const diagram = await seedDiagram(api);
  await openPage(page, api, 'Diagram offline page', [diagramDoc(diagram.id)]);
  await previews(page).dblclick();
  await editorReady(page);
  await addRectangle(page, 'Offline');
  await saveAndExit(page);
  await expect(editor(page)).toHaveCount(0);
  // A PNG drawn by the hidden editor
  await openDiagramMenu(page, 'Download');
  const downloading = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: '.png' }).click();
  const png = readFileSync((await (await downloading).path())!);
  expect([...png.subarray(1, 4)].map((b) => String.fromCharCode(b)).join('')).toBe('PNG');

  expect(requested.filter((url) => new URL(url).pathname.startsWith('/drawio/')).length).toBeGreaterThan(10);
  expect(outsideRequests).toEqual([]);
});
