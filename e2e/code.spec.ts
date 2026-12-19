/**
 * Code blocks as CodeMirror editors in a box: a long line scrolls inside the
 * block while the box stops at its 1000 px limit, the block's own line
 * numbers are kept, the arrow keys leave the block at its last line,
 * spell-check stays off, and a block far down the page stays a plain
 * preview until it is scrolled near. What was kept is read back from the
 * server.
 */

import type { Page as PwPage } from '@playwright/test';
import { ulid } from 'ulid';
import { WIDE_AUTO_MAX, type Box, type DocJSON, type Page, type PageContent } from '@daedalus/shared';
import { expect, openApp, test, type Api } from './fixtures.ts';

const canvas = (page: PwPage) => page.locator('.canvas');
const boxes = (page: PwPage) => canvas(page).locator('.box');
const codeBlocks = (page: PwPage) => canvas(page).locator('.code-block');
const codeContent = (page: PwPage) => codeBlocks(page).first().locator('.cm-content');

type Seed = { x?: number; y?: number; doc: DocJSON };

const codeDoc = (text: string, attrs: Record<string, unknown> = {}): DocJSON => ({
  type: 'doc',
  content: [
    {
      type: 'code_block',
      attrs: { language: 'shell', languageSource: 'user', lineNumbers: null, ...attrs },
      ...(text ? { content: [{ type: 'text', text }] } : {}),
    },
  ],
});

/** A new page in the first-run section with these boxes, opened. */
async function openPage(page: PwPage, api: Api, name: string, seed: Seed[] = []) {
  const boot = await api.bootstrap();
  const section = boot.sections[0];
  const made = await api.post<Page>('/api/pages', { sectionId: section.id, title: name });
  const ids: string[] = [];
  for (const [i, b] of seed.entries()) {
    const id = ulid();
    ids.push(id);
    await api.post<Box>('/api/boxes', { id, pageId: made.id, x: b.x ?? 40, y: b.y ?? 40, width: null, z: i, doc: b.doc });
  }
  await openApp(page, `/n/${section.notebookId}/s/${section.id}/p/${made.id}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);
  await expect(boxes(page)).toHaveCount(seed.length);
  return { page: made, ids };
}

const serverBoxes = async (api: Api, pageId: string): Promise<Box[]> => (await api.get<PageContent>(`/api/pages/${pageId}/content`)).boxes;

/** A press on an empty spot, then ``` + Enter: a new box holding an empty code block, with the caret in it. */
async function newCodeBlock(page: PwPage) {
  const c = (await canvas(page).boundingBox())!;
  await page.mouse.click(c.x + 48, c.y + 40);
  await expect(boxes(page).first().locator('.ProseMirror')).toBeFocused();
  await page.keyboard.type('```');
  await page.keyboard.press('Enter');
  await expect(codeContent(page)).toBeFocused();
}

test('a 500-column line scrolls (scrollWidth > clientWidth) and the box stops at 1000 px', async ({ page, api }) => {
  const p = await openPage(page, api, 'Long line page');
  await newCodeBlock(page);
  const line = `aws eks describe-cluster --name demo ${'x'.repeat(500 - 37)}`;
  expect(line).toHaveLength(500);
  await page.keyboard.insertText(line);

  const box = boxes(page).first();
  await expect.poll(async () => (await box.boundingBox())!.width).toBe(WIDE_AUTO_MAX);
  const scroller = codeBlocks(page).first().locator('.cm-scroller');
  const { scrollWidth, clientWidth } = await scroller.evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
  expect(scrollWidth).toBeGreaterThan(clientWidth);
  // One line: it never wraps
  await expect(codeBlocks(page).first().locator('.cm-line')).toHaveCount(1);
  const lineBox = (await codeBlocks(page).first().locator('.cm-line').boundingBox())!;
  expect(lineBox.height).toBeLessThanOrEqual(24);
  // The block scrolls along with the caret
  await page.keyboard.press('End');
  await expect.poll(() => scroller.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
  await expect.poll(async () => (await serverBoxes(api, p.page.id))[0]?.doc.content?.[0]).toMatchObject({ content: [{ text: line }] });
});

test('line numbers toggle persists', async ({ page, api }) => {
  const p = await openPage(page, api, 'Line numbers page', [{ doc: codeDoc('first\nsecond\nthird') }]);
  const block = codeBlocks(page).first();
  await expect(block.locator('.cm-editor')).toHaveCount(1);
  await expect(block.locator('.cm-lineNumbers')).toHaveCount(0);

  await block.getByRole('button', { name: /^Language: Shell/ }).click();
  const menu = page.getByRole('dialog', { name: 'Language' });
  await expect(menu).toBeVisible();
  const toggle = menu.getByRole('button', { name: 'Line numbers' });
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await toggle.click();
  await expect(menu).toHaveCount(0);
  await expect(block.locator('.cm-lineNumbers')).toHaveCount(1);
  await expect(block.locator('.cm-lineNumbers')).toContainText('3');
  await expect.poll(async () => (await serverBoxes(api, p.page.id))[0].doc.content?.[0]).toMatchObject({ attrs: { lineNumbers: true } });

  await page.reload();
  await expect(codeBlocks(page).first().locator('.cm-lineNumbers')).toHaveCount(1);
  await codeBlocks(page).first().getByRole('button', { name: /^Language: Shell/ }).click();
  await expect(page.getByRole('dialog', { name: 'Language' }).getByRole('button', { name: 'Line numbers' })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Language' })).toHaveCount(0);
  // The code is untouched by it
  expect((await serverBoxes(api, p.page.id))[0].doc.content?.[0]).toMatchObject({ content: [{ text: 'first\nsecond\nthird' }] });
});

test('the language menu: the box stays the focused one while it is open; Escape goes back to the language button', async ({ page, api }) => {
  await openPage(page, api, 'Language focus page', [{ doc: codeDoc('ls -la') }, { x: 40, y: 200, doc: codeDoc('pwd') }]);
  const box = boxes(page).first();
  const pill = codeBlocks(page).first().getByRole('button', { name: /^Language: Shell/ });
  await codeBlocks(page).first().locator('.cm-content').click();
  await expect(box).toHaveClass(/is-focused/);

  await pill.click();
  const menu = page.getByRole('dialog', { name: 'Language' });
  const field = menu.getByRole('combobox', { name: 'Search languages' });
  await expect(field).toBeFocused();
  // Focus is in the menu, at the end of the page: the box still counts as focused, so it keeps its frame and stays on top
  await expect(box).toHaveClass(/is-focused/);
  const z = (l: typeof box) => l.evaluate((el) => Number(getComputedStyle(el).zIndex));
  expect(await z(box)).toBeGreaterThan(await z(boxes(page).nth(1)));
  // The keys: ArrowDown makes the first language active, the field keeps focus
  await page.keyboard.press('ArrowDown');
  await expect(field).toHaveAttribute('aria-activedescendant', /.+/);
  await expect(field).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(pill).toBeFocused();
  await expect(box).toHaveClass(/is-focused/);

  // Opened again, a press elsewhere on the page closes it and the box is no longer the focused one
  await pill.click();
  await expect(menu).toBeVisible();
  const c = (await canvas(page).boundingBox())!;
  await page.mouse.click(c.x + 700, c.y + 500);
  await expect(menu).toHaveCount(0);
  await expect(box).not.toHaveClass(/is-focused/);
});

test('ArrowDown on the last line leaves the block', async ({ page, api }) => {
  const p = await openPage(page, api, 'Arrow page');
  await newCodeBlock(page);
  await page.keyboard.type('ls -la');
  await page.keyboard.press('Enter');
  await page.keyboard.type('  cd /tmp');
  // On the first line, ArrowDown stays in the code
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowDown');
  await expect(codeContent(page)).toBeFocused();
  // On the last line it leaves: the caret goes to a line of text below
  await page.keyboard.press('ArrowDown');
  const text = boxes(page).first().locator('.ProseMirror');
  await expect(text).toBeFocused();
  await page.keyboard.type('after the code');
  await expect(text.locator(':scope > p')).toHaveText('after the code');
  await expect
    .poll(async () => (await serverBoxes(api, p.page.id))[0]?.doc.content)
    .toEqual([
      { type: 'code_block', attrs: { language: 'plain', languageSource: 'auto', lineNumbers: null }, content: [{ type: 'text', text: 'ls -la\n  cd /tmp' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'after the code' }] },
    ]);
  // And ArrowUp goes back into the block, at the end of its last line
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowUp');
  await expect(codeContent(page)).toBeFocused();
  await page.keyboard.type(' #');
  await expect.poll(async () => (await serverBoxes(api, p.page.id))[0]?.doc.content?.[0]).toMatchObject({ content: [{ text: 'ls -la\n  cd /tmp #' }] });
});

test('the line ArrowDown makes below the last block stays while the box is left: Alt+F10 on it opens the bar, and a window switch keeps the caret on it', async ({ page, api }) => {
  const p = await openPage(page, api, 'Caret line page', [{ doc: codeDoc('ls -la') }, { y: 400, doc: codeDoc('uname -a') }]);
  const bar = page.getByRole('toolbar', { name: 'Format' });
  const inBar = () => page.evaluate(() => !!document.activeElement?.closest('[role="toolbar"][aria-label="Format"]'));
  /** ArrowDown out of box i's code: its text has focus, on the line below. */
  const below = async (i: number) => {
    const text = boxes(page).nth(i).locator('.ProseMirror');
    await boxes(page).nth(i).locator('.cm-content').click();
    await page.keyboard.press('End');
    await page.keyboard.press('ArrowDown');
    await expect(text).toBeFocused();
    await expect(text.locator(':scope > p')).toHaveCount(1);
    return { text, line: text.locator(':scope > p'), code: boxes(page).nth(i).locator('.cm-content') };
  };

  // Alt+F10 on the line: focus goes into the bar, which stays; Escape goes back to the line
  const first = await below(0);
  await page.keyboard.press('Alt+F10');
  await expect(bar).toBeVisible();
  await expect.poll(inBar).toBe(true);
  await expect(first.line).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(first.text).toBeFocused();
  await page.keyboard.type('echo');
  await expect(first.line).toHaveText('echo');
  await expect.poll(async () => (await serverBoxes(api, p.page.id)).find((b) => b.id === p.ids[0])?.doc.content?.length).toBe(2);

  // The window left (another app, the file picker) and come back: the browser takes focus from the text and gives
  // it back. The line is still there with the caret on it; what is typed goes on it, not into the code
  const second = await below(1);
  await page.evaluate(() => {
    const el = document.activeElement as HTMLElement;
    (window as unknown as { __was: HTMLElement }).__was = el;
    el.blur();
  });
  await expect(second.line).toHaveCount(1);
  await page.evaluate(() => (window as unknown as { __was: HTMLElement }).__was.focus());
  await expect(second.text).toBeFocused();
  await page.keyboard.type('pwd');
  await expect(second.line).toHaveText('pwd');
  await expect(second.code).toHaveText('uname -a');
});

test('spell-check is off in code', async ({ page, api }) => {
  await openPage(page, api, 'Spelling page', [{ doc: codeDoc('kubectl get pods --all-namespaces') }]);
  const content = codeContent(page);
  await expect(content).toHaveAttribute('spellcheck', 'false');
  await expect(content).toHaveAttribute('autocorrect', 'off');
  await expect(content).toHaveAttribute('autocapitalize', 'off');
  // The text around it keeps the Settings choice (on)
  await expect(boxes(page).first().locator('.ProseMirror')).toHaveAttribute('spellcheck', 'true');
});

test('a block offscreen mounts when scrolled into view', async ({ page, api }) => {
  const far = 'echo far\n\tindented  ';
  await openPage(page, api, 'Tall page', [
    { y: 40, doc: codeDoc('echo near') },
    { y: 4000, doc: codeDoc(far) },
  ]);
  const [near, farBlock] = [codeBlocks(page).nth(0), codeBlocks(page).nth(1)];
  await expect(near.locator('.cm-editor')).toHaveCount(1);
  // Far below: the plain preview, exact
  await expect(farBlock.locator('.cm-editor')).toHaveCount(0);
  await expect(farBlock.locator('pre')).toHaveCount(1);
  expect(await farBlock.locator('pre').evaluate((el) => el.textContent)).toBe(far);
  await farBlock.scrollIntoViewIfNeeded();
  await expect(farBlock.locator('.cm-editor')).toHaveCount(1);
  await expect(farBlock.locator('pre')).toHaveCount(0);
  expect(await farBlock.locator('.cm-line').evaluateAll((lines) => lines.map((l) => l.textContent).join('\n'))).toBe(far);
});

test('the insert bar’s Code block: a new box at the view’s centre, or into the box being typed in', async ({ page, api }) => {
  const p = await openPage(page, api, 'Insert code page');
  const insertCode = page.getByRole('toolbar', { name: 'Insert' }).getByRole('button', { name: 'Code block' });

  // No box being typed in: a new one, in the middle of what shows, the caret in its block
  await insertCode.click();
  await expect(boxes(page)).toHaveCount(1);
  await expect(codeContent(page)).toBeFocused();
  await page.keyboard.insertText('first block');
  const view = (await page.locator('.sheet-scroll').boundingBox())!;
  const made = (await boxes(page).first().boundingBox())!;
  expect(Math.abs(made.x + made.width / 2 - (view.x + view.width / 2))).toBeLessThan(view.width / 4);
  expect(Math.abs(made.y - (view.y + view.height / 2))).toBeLessThan(view.height / 4);
  await expect
    .poll(async () => (await serverBoxes(api, p.page.id)).map((b) => b.doc.content?.[0]))
    .toEqual([{ type: 'code_block', attrs: expect.objectContaining({ languageSource: 'auto' }), content: [{ type: 'text', text: 'first block' }] }]);
  expect(((await serverBoxes(api, p.page.id))[0].doc.content?.[0] as { attrs: { language: string } }).attrs.language).toBe('plain');

  // Typing in a box: the block goes in at the caret, in that box
  const c = (await canvas(page).boundingBox())!;
  await page.mouse.click(c.x + 48, c.y + 40);
  await expect(boxes(page)).toHaveCount(2);
  const second = canvas(page).locator('.box:focus-within');
  await expect(second.locator('.ProseMirror')).toBeFocused();
  await page.keyboard.type('Before');
  await insertCode.click();
  await expect(boxes(page)).toHaveCount(2);
  const inner = second.locator('.code-block .cm-content');
  await expect(inner).toBeFocused();
  await page.keyboard.insertText('second block');
  await expect
    .poll(async () => {
      const box = (await serverBoxes(api, p.page.id)).find((b) => (b.doc.content ?? []).some((n) => JSON.stringify(n).includes('Before')));
      return box?.doc.content?.map((n) => (n as { type: string }).type);
    })
    .toEqual(['paragraph', 'code_block']);
});
