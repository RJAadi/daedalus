/**
 * Rich text in a box, typed the way the author types: Markdown-style
 * shortcuts for headings, lists, checklists and code blocks, an address
 * that links itself, a link through Ctrl+K, a highlight from the format bar.
 * What was kept is read back from the server and from the page after a
 * reload.
 */

import type { Page as PwPage } from '@playwright/test';
import type { Box, Page, PageContent } from '@daedalus/shared';
import { expect, openApp, test, type Api } from './fixtures.ts';

const canvas = (page: PwPage) => page.locator('.canvas');
const boxes = (page: PwPage) => canvas(page).locator('.box');
const text = (page: PwPage) => boxes(page).first().locator('.ProseMirror');
const formatBar = (page: PwPage) => page.getByRole('toolbar', { name: 'Format' });

/** A new, empty page in the first-run section, opened. */
async function openPage(page: PwPage, api: Api, name: string) {
  const boot = await api.bootstrap();
  const section = boot.sections[0];
  const made = await api.post<Page>('/api/pages', { sectionId: section.id, title: name });
  await openApp(page, `/n/${section.notebookId}/s/${section.id}/p/${made.id}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);
  return made;
}

const serverBoxes = async (api: Api, pageId: string): Promise<Box[]> => (await api.get<PageContent>(`/api/pages/${pageId}/content`)).boxes;

/** A press on an empty spot of the canvas: a caret there, in a new box. */
async function startBox(page: PwPage) {
  const c = (await canvas(page).boundingBox())!;
  await page.mouse.click(c.x + 48, c.y + 40);
  await expect(text(page)).toBeFocused();
}

async function typeLine(page: PwPage, line: string) {
  await page.keyboard.type(line);
  await page.keyboard.press('Enter');
}

/** Select the last `n` characters before the caret with the keyboard. */
async function selectBack(page: PwPage, n: number) {
  for (let i = 0; i < n; i++) await page.keyboard.press('Shift+ArrowLeft');
}

test('headings, lists, checklist, link, highlight survive reload', async ({ page, api }) => {
  const p = await openPage(page, api, 'Runbook page');
  await startBox(page);

  await typeLine(page, '# Runbook');
  await typeLine(page, '## Steps');
  await typeLine(page, '- drain the node');
  await typeLine(page, 'cordon it');
  await page.keyboard.press('Enter');
  await typeLine(page, '[ ] check pods');
  await page.keyboard.type('page on-call');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  // An address links itself at the space after it
  await page.keyboard.type('Docs at https://example.com/runbook and the wiki');
  // Ctrl+K on a selected word: the link field
  await selectBack(page, 'wiki'.length);
  await expect(formatBar(page)).toBeVisible();
  await page.keyboard.press('Control+k');
  const field = page.getByRole('dialog', { name: 'Link' }).getByRole('textbox', { name: 'Link' });
  await expect(field).toBeFocused();
  // An unsafe address is refused, with the reason
  await field.fill('javascript:alert(1)');
  await field.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Link' })).toContainText('Use an http, https or mailto address.');
  await field.fill('wiki.example.org/ops');
  await field.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Link' })).toHaveCount(0);
  await expect(text(page)).toBeFocused();

  // A highlight from the format bar
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('mind the quota');
  await selectBack(page, 'quota'.length);
  const bar = formatBar(page);
  await expect(bar).toBeVisible();
  await bar.getByRole('button', { name: 'Highlight' }).click();
  await page.getByRole('toolbar', { name: 'Highlight' }).getByRole('button', { name: 'Light green' }).click();
  await expect(text(page).locator('mark[data-color="lightGreen"]')).toHaveText('quota');
  await expect(bar.getByRole('button', { name: 'Highlight' })).toHaveClass(/is-on/);

  // The checklist item is checked with its box
  await text(page).locator('li[data-task-item]').first().locator('input[type="checkbox"]').click();
  await expect(text(page).locator('li[data-task-item]').first()).toHaveAttribute('data-checked', 'true');

  // Saved as the schema has it
  const expected = [
    { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Runbook' }] },
    { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Steps' }] },
    {
      type: 'bullet_list',
      content: [
        { type: 'list_item', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'drain the node' }] }] },
        { type: 'list_item', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'cordon it' }] }] },
      ],
    },
    {
      type: 'task_list',
      content: [
        { type: 'task_item', attrs: { checked: true }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'check pods' }] }] },
        { type: 'task_item', attrs: { checked: false }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'page on-call' }] }] },
      ],
    },
    {
      type: 'paragraph',
      content: [
        { type: 'text', text: 'Docs at ' },
        { type: 'text', marks: [{ type: 'link', attrs: { href: 'https://example.com/runbook' } }], text: 'https://example.com/runbook' },
        { type: 'text', text: ' and the ' },
        { type: 'text', marks: [{ type: 'link', attrs: { href: 'https://wiki.example.org/ops' } }], text: 'wiki' },
      ],
    },
    {
      type: 'paragraph',
      content: [
        { type: 'text', text: 'mind the ' },
        { type: 'text', marks: [{ type: 'highlight', attrs: { color: 'lightGreen' } }], text: 'quota' },
      ],
    },
  ];
  await expect.poll(async () => (await serverBoxes(api, p.id)).map((b) => b.doc.content)).toEqual([expected]);

  await page.reload();
  await expect(boxes(page)).toHaveCount(1);
  const doc = text(page);
  await expect(doc.locator('h1')).toHaveText('Runbook');
  await expect(doc.locator('h2')).toHaveText('Steps');
  await expect(doc.locator('ul:not([data-task-list]) > li')).toHaveText(['drain the node', 'cordon it']);
  await expect(doc.locator('ul[data-task-list] > li')).toHaveText(['check pods', 'page on-call']);
  await expect(doc.locator('li[data-task-item]').first()).toHaveAttribute('data-checked', 'true');
  await expect(doc.locator('li[data-task-item]').first().locator('input[type="checkbox"]')).toBeChecked();
  await expect(doc.locator('a[href="https://example.com/runbook"]')).toHaveText('https://example.com/runbook');
  await expect(doc.locator('a[href="https://wiki.example.org/ops"]')).toHaveText('wiki');
  await expect(doc.locator('mark[data-color="lightGreen"]')).toHaveText('quota');
});

test('the format bar’s buttons say what they are: toggles pressed or not, Highlight opens its palette, Code block is an action', async ({ page, api }) => {
  await openPage(page, api, 'Format bar roles page');
  await startBox(page);
  await page.keyboard.type('some words');
  await selectBack(page, 5);
  const bar = formatBar(page);
  await expect(bar).toBeVisible();
  await expect(bar.getByRole('button', { name: 'Bold' })).toHaveAttribute('aria-pressed', 'false');
  const code = bar.getByRole('button', { name: 'Code block' });
  await expect(code).not.toHaveAttribute('aria-pressed');
  const highlight = bar.getByRole('button', { name: 'Highlight' });
  await expect(highlight).not.toHaveAttribute('aria-haspopup');
  await expect(highlight).toHaveAttribute('aria-expanded', 'false');
  await highlight.click();
  await expect(highlight).toHaveAttribute('aria-expanded', 'true');
  const palette = page.getByRole('toolbar', { name: 'Highlight' });
  await expect(palette).toBeVisible();
  expect(await highlight.getAttribute('aria-controls')).toBe(await palette.getAttribute('id'));
});

test('the link field opened from the format bar by the keyboard gives focus back to the Link button; from Ctrl+K, to the text', async ({ page, api }) => {
  await openPage(page, api, 'Link focus page');
  await startBox(page);
  await page.keyboard.type('see the wiki');
  await selectBack(page, 'wiki'.length);
  const bar = formatBar(page);
  await expect(bar).toBeVisible();
  const linkButton = bar.getByRole('button', { name: 'Link' });
  const dialog = page.getByRole('dialog', { name: 'Link' });
  const field = dialog.getByRole('textbox', { name: 'Link' });

  // Alt+F10 into the bar, to Link, Enter: the field; Escape goes back to Link
  await page.keyboard.press('Alt+F10');
  await linkButton.focus();
  await page.keyboard.press('Enter');
  await expect(field).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(linkButton).toBeFocused();

  // Again, and applied: the link is made, focus on Link
  await page.keyboard.press('Enter');
  await expect(field).toBeFocused();
  await field.fill('wiki.example.org');
  await field.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(linkButton).toBeFocused();
  await expect(text(page).locator('a')).toHaveAttribute('href', 'https://wiki.example.org');

  // Ctrl+K from the text: back to the text
  await page.keyboard.press('Escape');
  await expect(text(page)).toBeFocused();
  await page.keyboard.press('Control+k');
  await expect(field).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(text(page)).toBeFocused();
});

test('```yaml + Enter makes a YAML code block', async ({ page, api }) => {
  const p = await openPage(page, api, 'Config page');
  await startBox(page);

  await page.keyboard.type('```yaml');
  await page.keyboard.press('Enter');
  const block = text(page).locator('.code-block');
  await expect(block).toHaveAttribute('data-language', 'yaml');
  await expect(block.locator('.cm-content')).toBeFocused();
  // Typed into the block exactly: no shortcuts, no marks, spaces kept
  await typeLine(page, 'key: value  ');
  await typeLine(page, '# not a heading');
  await page.keyboard.type('list: [**a**, `b`, https://example.com]');
  await expect(block.locator('.cm-content')).toHaveAttribute('spellcheck', 'false');
  await expect(block.locator('strong, em, a, code code, mark')).toHaveCount(0);

  // No format bar for a selection in code
  await page.keyboard.press('Shift+Home');
  await page.waitForTimeout(100);
  await expect(formatBar(page)).toHaveCount(0);

  const code = 'key: value  \n# not a heading\nlist: [**a**, `b`, https://example.com]';
  await expect
    .poll(async () => (await serverBoxes(api, p.id)).map((b) => b.doc.content))
    .toEqual([[{ type: 'code_block', attrs: { language: 'yaml', languageSource: 'user', lineNumbers: null }, content: [{ type: 'text', text: code }] }]]);

  await page.reload();
  const shown = text(page).locator('.code-block[data-language="yaml"] .cm-line');
  await expect(shown).toHaveCount(3);
  expect(await shown.evaluateAll((lines) => lines.map((l) => l.textContent).join('\n'))).toBe(code);
});
