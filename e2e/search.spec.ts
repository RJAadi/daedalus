/**
 * Search and find on the page in the browser: Ctrl+E opens search over all
 * notes, the scope chips narrow it to the open notebook or section, and a
 * result opens its page at the box with the matches marked. Ctrl+F finds on
 * the open page, in text and code, stepping into a code block far down the
 * page that is still a plain preview. Neither changes or saves anything.
 */

import type { Page as PwPage } from '@playwright/test';
import { ulid } from 'ulid';
import type { Box, DocJSON, Notebook, Page, PageContent, Section } from '@daedalus/shared';
import { expect, openApp, test, type Api } from './fixtures.ts';

type Seed = { x?: number; y?: number; doc: DocJSON };

const textDoc = (text: string): DocJSON => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
const codeDoc = (text: string): DocJSON => ({
  type: 'doc',
  content: [{ type: 'code_block', attrs: { language: 'shell', languageSource: 'user', lineNumbers: null }, content: [{ type: 'text', text }] }],
});

/** A page in a section, holding these boxes. */
async function makePage(api: Api, sectionId: string, title: string, seed: Seed[] = []): Promise<Page> {
  const made = await api.post<Page>('/api/pages', { sectionId, title });
  for (const [i, b] of seed.entries()) {
    await api.post<Box>('/api/boxes', { id: ulid(), pageId: made.id, x: b.x ?? 40, y: b.y ?? 40, width: null, z: i, doc: b.doc });
  }
  return made;
}

async function openPage(page: PwPage, section: Section, made: Page) {
  await openApp(page, `/n/${section.notebookId}/s/${section.id}/p/${made.id}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(made.title);
}

const overlay = (page: PwPage) => page.getByRole('dialog', { name: 'Search' });
const searchInput = (page: PwPage) => overlay(page).getByRole('combobox', { name: 'Search notes' });
const results = (page: PwPage) => overlay(page).getByRole('option');
const findBar = (page: PwPage) => page.getByRole('search', { name: 'Find on page' });
const findInput = (page: PwPage) => findBar(page).getByRole('textbox', { name: 'Find on page' });
const boxes = (page: PwPage) => page.locator('.canvas .box');

/** Box writes the page sends; searching and finding make none. */
function watchWrites(page: PwPage): string[] {
  const writes: string[] = [];
  page.on('request', (r) => {
    if (r.method() !== 'GET' && /\/api\/(boxes|pages)\b/.test(new URL(r.url()).pathname)) writes.push(`${r.method()} ${r.url()}`);
  });
  return writes;
}

test('search "--output text" finds the code box and opens it', async ({ page, api }) => {
  const boot = await api.bootstrap();
  const section = boot.sections[0];
  const command = 'aws eks describe-cluster --name demo --query "cluster.identity.oidc.issuer" --output text';
  const target = await makePage(api, section.id, 'Cluster runbook', [
    { y: 40, doc: textDoc('Describe the cluster first.') },
    { y: 160, doc: codeDoc(command) },
  ]);
  const versions = (await api.get<PageContent>(`/api/pages/${target.id}/content`)).boxes.map((b) => b.docVersion);
  const writes = watchWrites(page);
  await openApp(page, '/');
  await expect(page.getByRole('heading', { level: 1 })).not.toHaveText('Cluster runbook');

  await page.keyboard.press('Control+e');
  await expect(overlay(page)).toBeVisible();
  await expect(searchInput(page)).toBeFocused();
  await expect(searchInput(page)).toHaveAttribute('placeholder', 'Search notes');
  // Nothing typed: the recent pages, the newest first
  await expect(overlay(page).getByText('Recent pages')).toBeVisible();
  await expect(results(page).first()).toContainText('Cluster runbook');

  await page.keyboard.type('--output text');
  const hit = results(page).filter({ hasText: 'Cluster runbook' });
  await expect(hit).toHaveCount(1);
  await expect(results(page).first()).toContainText('Cluster runbook');
  await expect(hit).toContainText(`${boot.notebooks[0].name} › ${section.name}`);
  // The snippet's marks are <mark> elements; the markers themselves never show
  await expect(hit.locator('mark')).toHaveText(['output', 'text']);
  expect(await hit.evaluate((el) => /[\u0002\u0003]/.test(el.textContent ?? ''))).toBe(false);
  // It matched code: the code icon, and the line as written in the code font
  await expect(hit.locator('use')).toHaveAttribute('href', '#i-code');
  const snippet = hit.locator('code');
  await expect(snippet).toContainText('"cluster.identity.oidc.issuer" --output text');
  expect(await snippet.evaluate((el) => getComputedStyle(el).fontFamily)).toMatch(/Google Sans Code/);
  await expect(searchInput(page)).toHaveAttribute('aria-activedescendant', (await results(page).first().getAttribute('id'))!);

  await page.keyboard.press('Enter');
  await expect(overlay(page)).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`/p/${target.id}$`));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Cluster runbook');
  // The box flashes, and its match is marked and selected in the code
  const codeBox = boxes(page).filter({ has: page.locator('.code-block') });
  await expect(codeBox).toHaveClass(/is-found/);
  await expect(findBar(page)).toBeVisible();
  await expect(findInput(page)).toHaveValue('--output text');
  await expect(findBar(page)).toContainText('1 of 1');
  const current = codeBox.locator('.cm-content .find-hit.is-current');
  await expect(current).toHaveText('--output text');
  await expect(current).toBeInViewport();

  // Escape: the marks go, focus is on the box that was found
  await page.keyboard.press('Escape');
  await expect(findBar(page)).toHaveCount(0);
  await expect(page.locator('.find-hit')).toHaveCount(0);
  await expect(codeBox).toBeFocused();
  expect(writes).toEqual([]);
  const after = await api.get<PageContent>(`/api/pages/${target.id}/content`);
  expect(after.boxes.map((b) => b.docVersion)).toEqual(versions);
});

test('scope chips narrow results', async ({ page, api }) => {
  const work = await api.post<Notebook>('/api/notebooks', { name: 'Work', color: 'blue' });
  const identity = await api.post<Section>('/api/sections', { notebookId: work.id, name: 'Identity', color: 'teal' });
  const kube = await api.post<Section>('/api/sections', { notebookId: work.id, name: 'Kubernetes', color: 'green' });
  const home = await api.post<Notebook>('/api/notebooks', { name: 'Home lab', color: 'lightGreen' });
  const network = await api.post<Section>('/api/sections', { notebookId: home.id, name: 'Network', color: 'orange' });
  const here = await makePage(api, identity.id, 'Zephyr in identity', [{ doc: textDoc('The zephyrine token flow.') }]);
  await makePage(api, kube.id, 'Zephyr in kubernetes', [{ doc: textDoc('A zephyrine admission hook.') }]);
  await makePage(api, network.id, 'Zephyr at home', [{ doc: textDoc('Zephyrine on the home router.') }]);
  await openPage(page, identity, here);

  // The top bar's search bar opens it too
  await page.getByRole('button', { name: 'Search notes' }).click();
  await expect(searchInput(page)).toBeFocused();
  const chips = overlay(page).getByRole('radiogroup', { name: 'Search in' });
  const all = chips.getByRole('radio', { name: 'All notebooks' });
  const notebook = chips.getByRole('radio', { name: 'This notebook' });
  const sectionChip = chips.getByRole('radio', { name: 'This section' });
  await expect(all).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.type('zephyrine');
  await expect(results(page)).toHaveCount(3);
  await expect(overlay(page).getByText('3 results')).toBeVisible();

  await notebook.click();
  await expect(notebook).toHaveAttribute('aria-checked', 'true');
  await expect(results(page)).toHaveCount(2);
  await expect(results(page).filter({ hasText: 'Zephyr at home' })).toHaveCount(0);
  await expect(results(page).filter({ hasText: 'Work › Kubernetes' })).toHaveCount(1);

  // The chips are one stop; the arrow keys move along them
  await expect(notebook).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(sectionChip).toHaveAttribute('aria-checked', 'true');
  await expect(results(page)).toHaveCount(1);
  await expect(results(page).first()).toContainText('Zephyr in identity');
  await expect(results(page).first()).toContainText('Work › Identity');

  await all.click();
  await expect(results(page)).toHaveCount(3);

  // Nothing found: said so
  await searchInput(page).fill('zephyrine quasar');
  await expect(overlay(page).getByText('No matches for “zephyrine quasar”', { exact: true })).toBeVisible();
  await expect(results(page)).toHaveCount(0);

  // Escape closes it and focus goes back where it was
  await page.keyboard.press('Escape');
  await expect(overlay(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Search notes' })).toBeFocused();
});

test('the find bar sits in the sheet bar, in the insert tools’ place, clear of a long title and the page', async ({ page, api }) => {
  const boot = await api.bootstrap();
  const section = boot.sections[0];
  const title = 'Workload identity federation between service accounts and the cloud: the whole checklist, step by step';
  const made = await makePage(api, section.id, title, [{ x: 600, y: 8, doc: textDoc('A wombat at the top right.') }]);
  await openPage(page, section, made);
  const bar = page.locator('.sheet-bar');
  const insert = bar.getByRole('toolbar', { name: 'Insert' });
  await expect(insert).toBeVisible();

  await page.keyboard.press('Control+f');
  await expect(findInput(page)).toBeFocused();
  await page.keyboard.type('wombat');
  await expect(findBar(page)).toContainText('1 of 1');
  const rect = (sel: string) => page.locator(sel).first().evaluate((el) => el.getBoundingClientRect().toJSON() as DOMRect);
  const [find, row, heading, scroll] = await Promise.all([rect('.find-bar'), rect('.sheet-bar'), rect('.page h1'), rect('.sheet-scroll')]);
  // In the sheet bar's row, above the scrolling page, so it covers neither the title nor a box
  expect(find.top).toBeGreaterThanOrEqual(row.top);
  expect(find.bottom).toBeLessThanOrEqual(row.bottom);
  expect(find.bottom).toBeLessThanOrEqual(scroll.top);
  expect(find.bottom).toBeLessThanOrEqual(heading.top);
  // The insert tools give it their place; the page menu stays at the end of the row
  await expect(insert).toBeHidden();
  const more = await page.getByRole('button', { name: 'Page options' }).evaluate((el) => el.getBoundingClientRect().toJSON() as DOMRect);
  expect(find.right).toBeLessThanOrEqual(more.left);
  // The Tab order follows what shows: the panel button, the find bar, then the page menu
  for (const name of ['Previous match', 'Next match', 'Close find']) {
    await page.keyboard.press('Tab');
    await expect(findBar(page).getByRole('button', { name })).toBeFocused();
  }
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Page options' })).toBeFocused();
  await findInput(page).focus();
  await page.keyboard.press('Shift+Tab');
  await expect(bar.getByRole('button', { name: 'Hide navigation' })).toBeFocused();
  await findInput(page).focus();
  await page.keyboard.press('Escape');
  await expect(findBar(page)).toHaveCount(0);
  await expect(insert).toBeVisible();
});

test('Ctrl+F steps to a match inside an offscreen code block', async ({ page, api }) => {
  const boot = await api.bootstrap();
  const section = boot.sections[0];
  const far = `${'echo filler\n'.repeat(30)}grep quokka /var/log/zoo.log\necho done`;
  const made = await makePage(api, section.id, 'Long find page', [
    { y: 40, doc: textDoc('A quokka near the top.') },
    { y: 4000, doc: codeDoc(far) },
  ]);
  const versions = (await api.get<PageContent>(`/api/pages/${made.id}/content`)).boxes.map((b) => b.docVersion);
  const writes = watchWrites(page);
  await openPage(page, section, made);
  const farBlock = page.locator('.code-block');
  await expect(farBlock.locator('pre')).toHaveCount(1);
  await expect(farBlock.locator('.cm-editor')).toHaveCount(0);

  // From inside a box's text: focus comes back there on Escape
  const text = boxes(page).first().locator('.ProseMirror');
  await text.click();
  await page.keyboard.press('Control+f');
  await expect(findInput(page)).toBeFocused();
  await expect(findInput(page)).toHaveAttribute('placeholder', 'Find on page');
  await page.keyboard.type('QUOKKA');
  await expect(findBar(page)).toContainText('1 of 2');
  await expect(text.locator('.find-hit.is-current')).toHaveText('quokka');

  await page.keyboard.press('Enter');
  await expect(findBar(page)).toContainText('2 of 2');
  await expect(farBlock.locator('.cm-editor')).toHaveCount(1);
  const current = farBlock.locator('.find-hit.is-current');
  await expect(current).toHaveText('quokka');
  await expect(current).toBeInViewport();
  await expect(text.locator('.find-hit')).toHaveText('quokka');
  await expect(text.locator('.find-hit.is-current')).toHaveCount(0);
  await expect(findInput(page)).toBeFocused();

  // Enter wraps round; Shift+Enter goes back
  await page.keyboard.press('Enter');
  await expect(findBar(page)).toContainText('1 of 2');
  await page.keyboard.press('Shift+Enter');
  await expect(findBar(page)).toContainText('2 of 2');
  await findBar(page).getByRole('button', { name: 'Previous match' }).click();
  await expect(findBar(page)).toContainText('1 of 2');
  await findInput(page).fill('wombat');
  await expect(findBar(page)).toContainText('No matches');
  await findInput(page).fill('quokka');
  await expect(findBar(page)).toContainText('1 of 2');

  await page.keyboard.press('Escape');
  await expect(findBar(page)).toHaveCount(0);
  await expect(page.locator('.find-hit')).toHaveCount(0);
  await expect(text).toBeFocused();

  // Ctrl+F reaches the app from inside a code block, not CodeMirror's own search
  await farBlock.locator('.cm-content').click();
  await page.keyboard.press('Control+f');
  await expect(findInput(page)).toBeFocused();
  await expect(findInput(page)).toHaveValue('quokka');
  await expect(page.locator('.cm-panels, .cm-search')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(farBlock.locator('.cm-content')).toBeFocused();

  expect(writes).toEqual([]);
  const after = await api.get<PageContent>(`/api/pages/${made.id}/content`);
  expect(after.boxes.map((b) => b.docVersion)).toEqual(versions);
});
