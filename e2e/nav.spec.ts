/**
 * The navigation cascade: notebooks, sections and pages are made, renamed
 * and coloured in place; notebooks and sections are reordered, and pages
 * reordered and nested, by pointer drag (real mouse events) and by keyboard;
 * pages are moved with "Move to…" and by a drop on another section (one in
 * another notebook too, which opens while a page rests on it), and deleted
 * to Trash, as are notebooks (Undo brings one back), the open page's too;
 * a section opens at its last page; and the navigation collapses to a rail,
 * hides, and keeps its column widths.
 */

import type { Locator, Page as PwPage } from '@playwright/test';
import type { Bootstrap, Notebook, Page, Section, TrashEntry } from '@daedalus/shared';
import { expect, openApp, snackbar, test, type Api } from './fixtures.ts';

const notebooksCol = (page: PwPage) => page.getByRole('navigation', { name: 'Notebooks' });
const sectionsCol = (page: PwPage) => page.getByRole('navigation', { name: 'Sections' });
const pagesTree = (page: PwPage) => page.getByRole('tree', { name: 'Pages' });
const pageRow = (page: PwPage, title: string) => pagesTree(page).getByRole('treeitem', { name: title, exact: true });
const heading = (page: PwPage, title: string) => page.getByRole('heading', { level: 1, name: title, exact: true });

/** The first-run notebook, section and welcome page. */
async function firstRun(api: Api) {
  const boot = await api.bootstrap();
  return { boot, notebook: boot.notebooks[0], section: boot.sections[0], welcome: boot.pages[0] };
}

const newPage = (api: Api, sectionId: string, title: string, parentPageId: string | null = null) =>
  api.post<Page>('/api/pages', { sectionId, title, parentPageId });

async function pagesOf(api: Api, sectionId: string): Promise<Page[]> {
  const { pages } = await api.bootstrap();
  return pages.filter((p) => p.sectionId === sectionId);
}

/** A section's top-level page titles in order, as the server keeps them. */
async function order(api: Api, sectionId: string, parentPageId: string | null = null): Promise<string[]> {
  return (await pagesOf(api, sectionId))
    .filter((p) => p.parentPageId === parentPageId)
    .sort((a, b) => (a.position < b.position ? -1 : a.position > b.position ? 1 : a.id < b.id ? -1 : 1))
    .map((p) => p.title);
}

const treeTitles = (page: PwPage) => pagesTree(page).getByRole('treeitem').evaluateAll((rows) => rows.map((r) => r.getAttribute('aria-label')));

/**
 * Drag one row with the mouse: press on its middle, move a few pixels so the
 * drag starts, then over the target row (its upper or lower quarter) with a
 * sideways offset, and let go.
 */
async function drag(page: PwPage, from: Locator, to: Locator, where: 'upper' | 'lower' | 'middle', dx = 0) {
  const a = (await from.boundingBox())!;
  const b = (await to.boundingBox())!;
  const x0 = a.x + a.width / 2;
  const y0 = a.y + a.height / 2;
  await page.mouse.move(x0, y0);
  await page.mouse.down();
  await page.mouse.move(x0, y0 + 8, { steps: 4 });
  const y = where === 'upper' ? b.y + b.height * 0.25 : where === 'lower' ? b.y + b.height * 0.75 : b.y + b.height / 2;
  await page.mouse.move(x0 + dx, y, { steps: 12 });
  await page.mouse.up();
}

async function openMenu(row: Locator) {
  await row.click({ button: 'right' });
  await expect(row.page().getByRole('menu')).toBeVisible();
}

test('create, rename and colour a notebook and a section', async ({ page, api }) => {
  await openApp(page);
  const nbs = notebooksCol(page);

  // A new notebook: its name is typed in place, and it opens
  await nbs.getByRole('button', { name: 'New notebook' }).click();
  const nbName = nbs.getByRole('textbox', { name: 'Notebook name' });
  await expect(nbName).toBeFocused();
  await nbName.fill('Work');
  await nbName.press('Enter');
  const work = nbs.getByRole('button', { name: 'Work', exact: true });
  await expect(work).toHaveAttribute('aria-current', 'true');
  await expect.poll(async () => (await api.bootstrap()).notebooks.map((n) => n.name)).toEqual(['My notebook', 'Work']);

  // Rename
  await openMenu(work);
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  await expect(nbName).toHaveValue('Work');
  await nbName.fill('Work notes');
  await nbName.press('Enter');
  const workNotes = nbs.getByRole('button', { name: 'Work notes', exact: true });
  await expect(workNotes).toBeVisible();

  // Colour, from the Fluent shared colours
  await expect(workNotes).not.toHaveAttribute('data-tone', 'berry');
  await openMenu(workNotes);
  await page.getByRole('menuitem', { name: 'Colour' }).click();
  await page.getByRole('dialog', { name: 'Colour' }).getByRole('radio', { name: 'Berry', exact: true }).click();
  await expect(workNotes).toHaveAttribute('data-tone', 'berry');
  await expect
    .poll(async () => (await api.bootstrap()).notebooks.find((n) => n.name === 'Work notes')?.color)
    .toBe('berry');

  // A section in it, the same way
  const secs = sectionsCol(page);
  await secs.getByRole('button', { name: 'New section' }).first().click();
  const secName = secs.getByRole('textbox', { name: 'Section name' });
  await expect(secName).toBeFocused();
  await secName.fill('Identity');
  await secName.press('Enter');
  const identity = secs.getByRole('button', { name: 'Identity', exact: true });
  await expect(identity).toHaveAttribute('aria-current', 'true');

  await openMenu(identity);
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  await secName.fill('Identity and access');
  await secName.press('Enter');
  const renamed = secs.getByRole('button', { name: 'Identity and access', exact: true });
  await expect(renamed).toBeVisible();

  await openMenu(renamed);
  await page.getByRole('menuitem', { name: 'Colour' }).click();
  await page.getByRole('dialog', { name: 'Colour' }).getByRole('radio', { name: 'Gold', exact: true }).click();
  await expect(renamed).toHaveAttribute('data-tone', 'gold');

  const boot: Bootstrap = await api.bootstrap();
  const nb = boot.notebooks.find((n) => n.name === 'Work notes') as Notebook;
  const sec = boot.sections.find((s) => s.name === 'Identity and access') as Section;
  expect(sec).toMatchObject({ notebookId: nb.id, color: 'gold' });

  // Escape while naming a new one makes nothing
  await nbs.getByRole('button', { name: 'New notebook' }).click();
  await nbName.fill('Never mind');
  await nbName.press('Escape');
  await expect(nbName).toHaveCount(0);
  expect((await api.bootstrap()).notebooks).toHaveLength(2);
});

test('drag a page to reorder and to nest under another', async ({ page, api }) => {
  const { notebook, section } = await firstRun(api);
  await newPage(api, section.id, 'Alpha');
  await newPage(api, section.id, 'Beta');
  await newPage(api, section.id, 'Gamma');
  await openApp(page, `/n/${notebook.id}/s/${section.id}`);
  await expect(pageRow(page, 'Gamma')).toBeVisible();

  // Gamma up above Alpha
  await drag(page, pageRow(page, 'Gamma'), pageRow(page, 'Alpha'), 'upper');
  await expect.poll(() => treeTitles(page)).toEqual(['Welcome to Daedalus', 'Gamma', 'Alpha', 'Beta']);
  await expect.poll(() => order(api, section.id)).toEqual(['Welcome to Daedalus', 'Gamma', 'Alpha', 'Beta']);

  // Beta a step right, where it is: a subpage of Alpha
  await drag(page, pageRow(page, 'Beta'), pageRow(page, 'Beta'), 'middle', 40);
  await expect(pageRow(page, 'Beta')).toHaveAttribute('aria-level', '2');
  const alpha = (await pagesOf(api, section.id)).find((p) => p.title === 'Alpha')!;
  await expect.poll(async () => (await pagesOf(api, section.id)).find((p) => p.title === 'Beta')?.parentPageId).toBe(alpha.id);
  await expect(pageRow(page, 'Alpha')).toHaveAttribute('aria-expanded', 'true');

  // Gamma down below Beta, a step right: Alpha's second subpage
  await drag(page, pageRow(page, 'Gamma'), pageRow(page, 'Beta'), 'lower', 40);
  await expect(pageRow(page, 'Gamma')).toHaveAttribute('aria-level', '2');
  await expect.poll(() => order(api, section.id, alpha.id)).toEqual(['Beta', 'Gamma']);

  // And back out, a step left, below Alpha's subpages
  await drag(page, pageRow(page, 'Gamma'), pageRow(page, 'Gamma'), 'middle', -40);
  await expect(pageRow(page, 'Gamma')).toHaveAttribute('aria-level', '1');
  await expect.poll(() => order(api, section.id)).toEqual(['Welcome to Daedalus', 'Alpha', 'Gamma']);

  // The click that ended each drag opened nothing: the welcome page is still the one open
  await expect(heading(page, 'Welcome to Daedalus')).toBeVisible();
});

test('drag to reorder notebooks and sections', async ({ page, api }) => {
  const { notebook, section } = await firstRun(api);
  const first = notebook.name;
  await api.post<Notebook>('/api/notebooks', { name: 'Home lab', color: 'lightGreen' });
  await api.post<Notebook>('/api/notebooks', { name: 'Talks', color: 'magenta' });
  await api.post<Section>('/api/sections', { notebookId: notebook.id, name: 'Cloud', color: 'teal' });
  await api.post<Section>('/api/sections', { notebookId: notebook.id, name: 'Identity', color: 'lavender' });
  await openApp(page, `/n/${notebook.id}/s/${section.id}`);

  const nbRow = (name: string) => notebooksCol(page).getByRole('button', { name, exact: true });
  const secRow = (name: string) => sectionsCol(page).getByRole('button', { name, exact: true });
  const nbNames = () => notebooksCol(page).locator('[data-id] .nb-name').allTextContents();
  const secNames = () => sectionsCol(page).locator('[data-id] .sec-name').allTextContents();
  const serverNotebooks = async () => (await api.bootstrap()).notebooks.map((n) => n.name);
  const serverSections = async () => (await api.bootstrap()).sections.filter((s) => s.notebookId === notebook.id).map((s) => s.name);
  await expect(nbRow('Talks')).toBeVisible();

  // Talks up to the top, then the first notebook down below Home lab
  await drag(page, nbRow('Talks'), nbRow(first), 'upper');
  await expect.poll(nbNames).toEqual(['Talks', first, 'Home lab']);
  await expect.poll(serverNotebooks).toEqual(['Talks', first, 'Home lab']);
  await drag(page, nbRow(first), nbRow('Home lab'), 'lower');
  await expect.poll(nbNames).toEqual(['Talks', 'Home lab', first]);
  await expect.poll(serverNotebooks).toEqual(['Talks', 'Home lab', first]);

  // Identity up to the top of its notebook's sections
  await drag(page, secRow('Identity'), secRow(section.name), 'upper');
  await expect.poll(secNames).toEqual(['Identity', section.name, 'Cloud']);
  await expect.poll(serverSections).toEqual(['Identity', section.name, 'Cloud']);

  // The clicks that ended the drags opened nothing
  await expect(nbRow(first)).toHaveAttribute('aria-current', 'true');
  await expect(secRow(section.name)).toHaveAttribute('aria-current', 'true');

  // The order is the server's: it survives a reload
  await page.reload();
  await expect.poll(nbNames).toEqual(['Talks', 'Home lab', first]);
  await expect.poll(secNames).toEqual(['Identity', section.name, 'Cloud']);

  // And by keyboard: Alt+Shift+Up moves a section up one place
  await secRow('Cloud').focus();
  await page.keyboard.press('Alt+Shift+ArrowUp');
  await expect.poll(secNames).toEqual(['Identity', 'Cloud', section.name]);
  await expect.poll(serverSections).toEqual(['Identity', 'Cloud', section.name]);
  await expect(secRow('Cloud')).toBeFocused();
});

test('nesting beyond two levels is refused', async ({ page, api }) => {
  const { notebook, section } = await firstRun(api);
  const alpha = await newPage(api, section.id, 'Alpha');
  const beta = await newPage(api, section.id, 'Beta', alpha.id);
  await newPage(api, section.id, 'Gamma', beta.id);
  const delta = await newPage(api, section.id, 'Delta', beta.id);
  await openApp(page, `/n/${notebook.id}/s/${section.id}/p/${delta.id}`);
  await expect(heading(page, 'Delta')).toBeVisible();
  await expect(pageRow(page, 'Delta')).toHaveAttribute('aria-level', '3');

  // By keyboard: Delta under Gamma would be a third level
  await page.keyboard.press('Control+Alt+BracketRight');
  await expect(snackbar(page)).toContainText('Subpages go only two levels deep.');

  // By drag: Delta a step right, and Alpha (two levels under it) under the welcome page
  await drag(page, pageRow(page, 'Delta'), pageRow(page, 'Delta'), 'middle', 40);
  await expect(snackbar(page)).toContainText('Subpages go only two levels deep.');
  await drag(page, pageRow(page, 'Alpha'), pageRow(page, 'Alpha'), 'middle', 40);
  await expect(snackbar(page)).toContainText('Subpages go only two levels deep.');

  const pages = await pagesOf(api, section.id);
  expect(pages.find((p) => p.id === delta.id)?.parentPageId).toBe(beta.id);
  expect(pages.find((p) => p.id === alpha.id)?.parentPageId).toBeNull();
  await expect(pageRow(page, 'Delta')).toHaveAttribute('aria-level', '3');
  await expect(pageRow(page, 'Alpha')).toHaveAttribute('aria-level', '1');

  // One level is fine: Delta out a level, by keyboard, lands right after Beta
  await page.keyboard.press('Control+Alt+BracketLeft');
  await expect(pageRow(page, 'Delta')).toHaveAttribute('aria-level', '2');
  await expect.poll(() => order(api, section.id, alpha.id)).toEqual(['Beta', 'Delta']);
  // And back in: Beta's last subpage again
  await page.keyboard.press('Control+Alt+BracketRight');
  await expect(pageRow(page, 'Delta')).toHaveAttribute('aria-level', '3');
  await expect.poll(() => order(api, section.id, beta.id)).toEqual(['Gamma', 'Delta']);
});

test('Move to… another section carries subpages', async ({ page, api }) => {
  const { notebook, section } = await firstRun(api);
  const other = await api.post<Notebook>('/api/notebooks', { name: 'Other', color: 'teal' });
  const elsewhere = await api.post<Section>('/api/sections', { notebookId: other.id, name: 'Elsewhere', color: 'grape' });
  const parent = await newPage(api, section.id, 'Parent');
  const child = await newPage(api, section.id, 'Child', parent.id);
  await openApp(page, `/n/${notebook.id}/s/${section.id}`);

  await openMenu(pageRow(page, 'Parent'));
  await page.getByRole('menuitem', { name: 'Move to…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Move to…' });
  await expect(dialog).toBeVisible();
  // The page's own section isn't a choice
  await expect(dialog.getByRole('radio', { name: 'Quick notes' })).toBeDisabled();
  await dialog.getByRole('radio', { name: 'Elsewhere' }).check();
  await dialog.getByRole('button', { name: 'Move', exact: true }).click();
  await expect(dialog).toHaveCount(0);

  await expect(pageRow(page, 'Parent')).toHaveCount(0);
  await expect(pageRow(page, 'Child')).toHaveCount(0);
  await expect
    .poll(async () => (await pagesOf(api, elsewhere.id)).map((p) => [p.title, p.parentPageId]).sort())
    .toEqual([
      ['Child', parent.id],
      ['Parent', null],
    ]);
  expect((await pagesOf(api, section.id)).map((p) => p.title)).toEqual(['Welcome to Daedalus']);

  // In the other notebook, with its subpage under it
  await notebooksCol(page).getByRole('button', { name: 'Other', exact: true }).click();
  await expect(sectionsCol(page).getByRole('button', { name: 'Elsewhere', exact: true })).toHaveAttribute('aria-current', 'true');
  await expect(heading(page, 'Parent')).toBeVisible();
  await expect(pageRow(page, 'Child')).toHaveAttribute('aria-level', '2');
  expect(child.id).toBeTruthy();
});

test('Delete sends to Trash (gone from the list; GET /api/trash has it)', async ({ page, api }) => {
  const { notebook, section } = await firstRun(api);
  const unwanted = await newPage(api, section.id, 'Unwanted page');
  const old = await api.post<Section>('/api/sections', { notebookId: notebook.id, name: 'Old section', color: 'brown' });
  await openApp(page, `/n/${notebook.id}/s/${section.id}`);

  await openMenu(pageRow(page, 'Unwanted page'));
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await expect(pageRow(page, 'Unwanted page')).toHaveCount(0);
  await expect(snackbar(page)).toContainText('Page moved to Trash');
  await expect
    .poll(async () => (await api.get<TrashEntry[]>('/api/trash')).map((t) => [t.kind, t.id]))
    .toContainEqual(['page', unwanted.id]);

  const oldRow = sectionsCol(page).getByRole('button', { name: 'Old section', exact: true });
  await openMenu(oldRow);
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await expect(oldRow).toHaveCount(0);
  await expect(snackbar(page)).toContainText('Section moved to Trash');
  await expect
    .poll(async () => (await api.get<TrashEntry[]>('/api/trash')).map((t) => [t.kind, t.id]))
    .toContainEqual(['section', old.id]);
  // The section that was open stays open
  await expect(heading(page, 'Welcome to Daedalus')).toBeVisible();
});

test('drag a page onto another section: it goes there with its subpages', async ({ page, api }) => {
  const { notebook, section } = await firstRun(api);
  const cloud = await api.post<Section>('/api/sections', { notebookId: notebook.id, name: 'Cloud', color: 'teal' });
  const parent = await newPage(api, section.id, 'Parent');
  const child = await newPage(api, section.id, 'Child', parent.id);
  await newPage(api, cloud.id, 'Already here');
  await openApp(page, `/n/${notebook.id}/s/${section.id}`);

  // Pressed and moved off its row, the page lights up the sections it can go to; dropped on Cloud, it goes to the end of its top level
  const target = sectionsCol(page).getByRole('button', { name: 'Cloud', exact: true });
  const from = (await pageRow(page, 'Parent').boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2 + 8, { steps: 4 });
  await expect(target).toHaveAttribute('data-drop', cloud.id);
  const to = (await target.boundingBox())!;
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 });
  await expect(target).toHaveAttribute('data-drop-over', /.*/);
  await page.mouse.up();
  await expect(pageRow(page, 'Parent')).toHaveCount(0);
  await expect(pageRow(page, 'Child')).toHaveCount(0);
  await expect
    .poll(async () => (await pagesOf(api, cloud.id)).map((p) => [p.title, p.parentPageId]).sort())
    .toEqual([
      ['Already here', null],
      ['Child', parent.id],
      ['Parent', null],
    ]);
  await expect.poll(() => order(api, cloud.id)).toEqual(['Already here', 'Parent']);
  expect((await pagesOf(api, section.id)).map((p) => p.title)).toEqual(['Welcome to Daedalus']);
  expect(child.parentPageId).toBe(parent.id);

  // The section that was open stays open
  await expect(sectionsCol(page).getByRole('button', { name: section.name, exact: true })).toHaveAttribute('aria-current', 'true');
  await target.click();
  await expect(pageRow(page, 'Child')).toHaveAttribute('aria-level', '2');
});

test('a page dragged over another notebook opens its sections, and drops on one of them', async ({ page, api }) => {
  const { notebook, section } = await firstRun(api);
  const other = await api.post<Notebook>('/api/notebooks', { name: 'Home lab', color: 'forest' });
  const lab = await api.post<Section>('/api/sections', { notebookId: other.id, name: 'Lab', color: 'grape' });
  await newPage(api, section.id, 'Traveller');
  await openApp(page, `/n/${notebook.id}/s/${section.id}`);
  const labRow = sectionsCol(page).getByRole('button', { name: 'Lab', exact: true });
  await expect(labRow).toHaveCount(0);

  // Press, move off the row, rest on Home lab: its sections show in the column
  const from = (await pageRow(page, 'Traveller').boundingBox())!;
  const nb = (await notebooksCol(page).getByRole('button', { name: 'Home lab', exact: true }).boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2 + 8, { steps: 4 });
  await page.mouse.move(nb.x + nb.width / 2, nb.y + nb.height / 2, { steps: 12 });
  await expect(labRow).toBeVisible();
  // Not opened: the notebook that was open is still the current one
  await expect(notebooksCol(page).getByRole('button', { name: notebook.name, exact: true })).toHaveAttribute('aria-current', 'true');

  // Dropped on Lab: the page goes there
  const to = (await labRow.boundingBox())!;
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 });
  await page.mouse.up();
  await expect.poll(async () => (await pagesOf(api, lab.id)).map((p) => p.title)).toEqual(['Traveller']);
  await expect(pageRow(page, 'Traveller')).toHaveCount(0);
  // The drag over, the open notebook's sections are back
  await expect(labRow).toHaveCount(0);
  await expect(sectionsCol(page).getByRole('button', { name: section.name, exact: true })).toBeVisible();
});

test('delete a notebook holding the open page, then Undo', async ({ page, api }) => {
  const { notebook } = await firstRun(api);
  const doomed = await api.post<Notebook>('/api/notebooks', { name: 'Doomed', color: 'berry' });
  const s = await api.post<Section>('/api/sections', { notebookId: doomed.id, name: 'Doomed section', color: 'teal' });
  const p = await newPage(api, s.id, 'Doomed page');
  await openApp(page, `/n/${doomed.id}/s/${s.id}/p/${p.id}`);
  await expect(heading(page, 'Doomed page')).toBeVisible();

  const row = notebooksCol(page).getByRole('button', { name: 'Doomed', exact: true });
  await openMenu(row);
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await expect(row).toHaveCount(0);
  await expect(snackbar(page)).toContainText('Notebook moved to Trash');
  await expect.poll(async () => (await api.get<TrashEntry[]>('/api/trash')).map((t) => [t.kind, t.id])).toContainEqual(['notebook', doomed.id]);
  // The page that was open in it closes: the first notebook opens instead, with no Trash banner
  await expect(notebooksCol(page).getByRole('button', { name: notebook.name, exact: true })).toHaveAttribute('aria-current', 'true');
  await expect(heading(page, 'Welcome to Daedalus')).toBeVisible();
  await expect(page.getByText('This page is in Trash.')).toHaveCount(0);

  // Undo: back, with its section and page
  await snackbar(page).getByRole('button', { name: 'Undo' }).click();
  await expect(row).toBeVisible();
  await expect.poll(async () => (await api.get<TrashEntry[]>('/api/trash')).map((t) => t.id)).not.toContain(doomed.id);
  await row.click();
  await expect(sectionsCol(page).getByRole('button', { name: 'Doomed section', exact: true })).toBeVisible();
  await expect(heading(page, 'Doomed page')).toBeVisible();
});

test('deleting the open page from the list leaves it for the next one', async ({ page, api }) => {
  const { notebook, section } = await firstRun(api);
  const p = await newPage(api, section.id, 'Open and doomed');
  await openApp(page, `/n/${notebook.id}/s/${section.id}/p/${p.id}`);
  await expect(heading(page, 'Open and doomed')).toBeVisible();

  await openMenu(pageRow(page, 'Open and doomed'));
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await expect(pageRow(page, 'Open and doomed')).toHaveCount(0);
  await expect(snackbar(page)).toContainText('Page moved to Trash');
  await expect(heading(page, 'Welcome to Daedalus')).toBeVisible();
  await expect(page.getByText('This page is in Trash.')).toHaveCount(0);
});

test('returning to a section opens its last page', async ({ page, api }) => {
  const { notebook, section } = await firstRun(api);
  await newPage(api, section.id, 'Alpha');
  const beta = await newPage(api, section.id, 'Beta');
  const second = await api.post<Section>('/api/sections', { notebookId: notebook.id, name: 'Second', color: 'cyan' });
  await newPage(api, second.id, 'Other page');
  await openApp(page);
  await expect(heading(page, 'Welcome to Daedalus')).toBeVisible();

  await pageRow(page, 'Beta').click();
  await expect(heading(page, 'Beta')).toBeVisible();
  await expect(pageRow(page, 'Beta')).toHaveAttribute('aria-selected', 'true');

  const secs = sectionsCol(page);
  await secs.getByRole('button', { name: 'Second', exact: true }).click();
  await expect(heading(page, 'Other page')).toBeVisible();

  await secs.getByRole('button', { name: 'Quick notes', exact: true }).click();
  await expect(heading(page, 'Beta')).toBeVisible();
  await expect(page).toHaveURL(`/n/${notebook.id}/s/${section.id}/p/${beta.id}`);

  // Remembered in this browser, across a reload
  await page.reload();
  await secs.getByRole('button', { name: 'Second', exact: true }).click();
  await expect(heading(page, 'Other page')).toBeVisible();
  await secs.getByRole('button', { name: 'Quick notes', exact: true }).click();
  await expect(heading(page, 'Beta')).toBeVisible();
});

test('rail and hidden modes', async ({ page, api }) => {
  await firstRun(api);
  await openApp(page);
  const shell = page.locator('.shell');
  const width = () => notebooksCol(page).evaluate((el) => Math.round(el.getBoundingClientRect().width));
  await expect(shell).toHaveAttribute('data-nav', 'full');
  await expect.poll(width).toBe(192);

  // The menu button collapses the drawer to a rail: the notebooks stay, as discs over short labels
  await page.getByRole('button', { name: 'Collapse notebooks' }).click();
  await expect(shell).toHaveAttribute('data-nav', 'rail');
  await expect.poll(width).toBe(80);
  await expect(notebooksCol(page).getByRole('button', { name: 'My notebook', exact: true })).toBeVisible();
  await expect(notebooksCol(page).getByRole('button', { name: 'New notebook' })).toBeVisible();
  await expect(sectionsCol(page).getByRole('button', { name: 'Quick notes', exact: true })).toBeVisible();

  // Ctrl+\ hides all navigation; the sheet bar then says where the page is
  await page.keyboard.press('Control+Backslash');
  await expect(shell).toHaveAttribute('data-nav', 'hidden');
  await expect(notebooksCol(page)).toBeHidden();
  await expect(sectionsCol(page)).toBeHidden();
  const trail = page.getByRole('navigation', { name: 'Location' });
  await expect(trail.getByRole('button', { name: 'My notebook' })).toBeVisible();
  await expect(trail.getByRole('button', { name: 'Quick notes' })).toBeVisible();
  await expect(page.getByRole('main').getByRole('button', { name: 'Show navigation' })).toBeVisible();

  // …and shows it again as it was (the rail), not the full drawer
  await page.keyboard.press('Control+Backslash');
  await expect(shell).toHaveAttribute('data-nav', 'rail');
  await expect(trail).toBeHidden();

  // A reload while hidden keeps it hidden, and still knows to come back as the rail
  await page.keyboard.press('Control+Backslash');
  await expect(shell).toHaveAttribute('data-nav', 'hidden');
  await page.reload();
  await expect(shell).toHaveAttribute('data-nav', 'hidden');
  await page.keyboard.press('Control+Backslash');
  await expect(shell).toHaveAttribute('data-nav', 'rail');

  // The trail shows the navigation too; the menu button opens the drawer again
  await page.getByRole('button', { name: 'Hide navigation' }).click();
  await expect(shell).toHaveAttribute('data-nav', 'hidden');
  await trail.getByRole('button', { name: 'Quick notes' }).click();
  await expect(shell).toHaveAttribute('data-nav', 'rail');
  await page.getByRole('button', { name: 'Expand notebooks' }).click();
  await expect(shell).toHaveAttribute('data-nav', 'full');
  await expect.poll(width).toBe(192);
});

test('the sheet bar’s page menu finds, moves, changes the date and deletes, with the navigation hidden', async ({ page, api }) => {
  const { notebook, section } = await firstRun(api);
  const elsewhere = await api.post<Section>('/api/sections', { notebookId: notebook.id, name: 'Elsewhere', color: 'grape' });
  const p = await newPage(api, section.id, 'Menu page');
  await openApp(page, `/n/${notebook.id}/s/${section.id}/p/${p.id}`);
  await expect(heading(page, 'Menu page')).toBeVisible();
  await page.keyboard.press('Control+Backslash');
  await expect(page.locator('.shell')).toHaveAttribute('data-nav', 'hidden');

  const more = page.getByRole('main').getByRole('button', { name: 'Page options' });
  const menu = page.getByRole('menu', { name: 'Page options' });
  await expect(more).toHaveAttribute('aria-haspopup', 'menu');
  await more.click();
  await expect(menu.getByRole('menuitem')).toHaveText([/^\s*Find on page\s*Ctrl\+F\s*$/, /^\s*Move to…\s*$/, /^\s*Change date and time\s*$/, /^\s*Delete page\s*$/]);

  // Find on page: the find bar, as Ctrl+F opens it
  await menu.getByRole('menuitem', { name: /^Find on page/ }).click();
  const find = page.getByRole('search', { name: 'Find on page' });
  await expect(find.getByRole('textbox', { name: 'Find on page' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(find).toHaveCount(0);

  // Change date and time: the page date's field, as the date under the title opens it
  await more.click();
  await menu.getByRole('menuitem', { name: 'Change date and time' }).click();
  await expect(page.getByRole('dialog', { name: 'Page date' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Page date' })).toHaveCount(0);

  // Move to…: the row menu's dialog; the page stays open, in its new section
  await more.click();
  await menu.getByRole('menuitem', { name: 'Move to…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Move to…' });
  await dialog.getByRole('radio', { name: 'Elsewhere' }).check();
  await dialog.getByRole('button', { name: 'Move', exact: true }).click();
  await expect.poll(async () => (await pagesOf(api, elsewhere.id)).map((x) => x.title)).toEqual(['Menu page']);
  await expect(heading(page, 'Menu page')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Location' }).getByRole('button', { name: 'Elsewhere' })).toBeVisible();

  // Delete page: to Trash with Undo, as from the row menu
  await more.click();
  await menu.getByRole('menuitem', { name: 'Delete page' }).click();
  await expect(snackbar(page)).toContainText('Page moved to Trash');
  await expect
    .poll(async () => (await api.get<TrashEntry[]>('/api/trash')).map((t) => [t.kind, t.id]))
    .toContainEqual(['page', p.id]);
  await expect(heading(page, 'Menu page')).toHaveCount(0);
});

test('the sheet bar’s page menu follows its page: trashed elsewhere, Move and Delete wait; emptied from Trash, it closes for good', async ({ page, api }) => {
  const { notebook, section } = await firstRun(api);
  await newPage(api, section.id, 'Other page');
  const p = await newPage(api, section.id, 'Menu page');
  await openApp(page, `/n/${notebook.id}/s/${section.id}/p/${p.id}`);
  await expect(heading(page, 'Menu page')).toBeVisible();
  const more = page.getByRole('main').getByRole('button', { name: 'Page options' });
  const menu = page.getByRole('menu', { name: 'Page options' });
  await more.click();
  await expect(menu.getByRole('menuitem', { name: 'Move to…' })).toBeEnabled();
  await expect(menu.getByRole('menuitem', { name: 'Delete page' })).toBeEnabled();

  // Another tab puts the page in Trash: it stays open with its banner, and the open menu's Move and Delete wait
  await api.delete(`/api/pages/${p.id}`);
  await expect(page.getByRole('status').filter({ hasText: 'This page is in Trash.' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Move to…' })).toBeDisabled();
  await expect(menu.getByRole('menuitem', { name: 'Delete page' })).toBeDisabled();
  await expect(menu.getByRole('menuitem', { name: 'Change date and time' })).toBeEnabled();

  // Emptied from Trash there: the page goes, its menu with it, and the next page opened doesn't bring it back
  await api.delete(`/api/trash/page/${p.id}`);
  await expect(heading(page, 'Menu page')).toHaveCount(0);
  await expect(menu).toHaveCount(0);
  await pageRow(page, 'Other page').click();
  await expect(heading(page, 'Other page')).toBeVisible();
  await expect(menu).toHaveCount(0);
  await expect(more).toHaveAttribute('aria-expanded', 'false');
});

test('an empty section or notebook says so on the sheet, with a button for its first page or section', async ({ page, api }) => {
  const { notebook } = await firstRun(api);
  const empty = await api.post<Section>('/api/sections', { notebookId: notebook.id, name: 'Networking', color: 'teal' });
  await openApp(page, `/n/${notebook.id}/s/${empty.id}`);
  const sheet = page.getByRole('main');

  await expect(sheet.getByText('Networking has no pages yet')).toBeVisible();
  await sheet.getByRole('button', { name: 'New page' }).click();
  await expect(pageRow(page, 'Untitled page')).toHaveAttribute('aria-selected', 'true');
  await expect(sheet.getByText('Networking has no pages yet')).toHaveCount(0);
  await expect.poll(async () => (await pagesOf(api, empty.id)).length).toBe(1);

  const side = await api.post<Notebook>('/api/notebooks', { name: 'Side projects', color: 'berry' });
  await notebooksCol(page).getByRole('button', { name: side.name, exact: true }).click();
  await expect(sheet.getByText('Side projects has no sections yet')).toBeVisible();
  await sheet.getByRole('button', { name: 'New section' }).click();
  const name = sectionsCol(page).getByRole('textbox', { name: 'Section name' });
  await expect(name).toBeFocused();
  await name.fill('Ideas');
  await name.press('Enter');
  await expect(sectionsCol(page).getByRole('button', { name: 'Ideas', exact: true })).toHaveAttribute('aria-current', 'true');
  await expect(sheet.getByText('Ideas has no pages yet')).toBeVisible();
});

test('columns resize at their edge and keep their widths', async ({ page, api }) => {
  await firstRun(api);
  await openApp(page);
  const secWidth = () => sectionsCol(page).evaluate((el) => Math.round(el.getBoundingClientRect().width));
  await expect.poll(secWidth).toBe(176);

  const handle = page.getByRole('separator', { name: 'Resize sections' });
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect.poll(secWidth).toBe(216);

  await page.reload();
  await expect.poll(secWidth).toBe(216);

  // The keyboard moves it in 8 px steps; a double-click puts it back
  await handle.focus();
  await page.keyboard.press('ArrowLeft');
  await expect.poll(secWidth).toBe(208);
  await handle.dblclick();
  await expect.poll(secWidth).toBe(176);
});

test('Ctrl+Alt+N makes a page after the current one, at its level', async ({ page, api }) => {
  const { notebook, section } = await firstRun(api);
  const alpha = await newPage(api, section.id, 'Alpha');
  const beta = await newPage(api, section.id, 'Beta', alpha.id);
  await newPage(api, section.id, 'Gamma', alpha.id);
  await openApp(page, `/n/${notebook.id}/s/${section.id}/p/${beta.id}`);
  await expect(heading(page, 'Beta')).toBeVisible();

  await page.keyboard.press('Control+Alt+KeyN');
  await expect(heading(page, 'Untitled page')).toBeVisible();
  await expect(pageRow(page, 'Untitled page')).toHaveAttribute('aria-level', '2');
  await expect.poll(() => order(api, section.id, alpha.id)).toEqual(['Beta', '', 'Gamma']);

  // The "New page" button adds one at the end of the section
  await page.getByRole('navigation', { name: 'Pages' }).getByRole('button', { name: 'New page' }).first().click();
  await expect.poll(() => order(api, section.id)).toEqual(['Welcome to Daedalus', 'Alpha', '']);
  await expect.poll(() => treeTitles(page)).toEqual(['Welcome to Daedalus', 'Alpha', 'Beta', 'Untitled page', 'Gamma', 'Untitled page']);
});

test('keyboard page moves keep focus on the page moved', async ({ page, api }) => {
  const { notebook, section } = await firstRun(api);
  await newPage(api, section.id, 'Alpha');
  await newPage(api, section.id, 'Beta');
  await newPage(api, section.id, 'Gamma');
  await openApp(page, `/n/${notebook.id}/s/${section.id}`);
  await expect(pageRow(page, 'Gamma')).toBeVisible();

  await pageRow(page, 'Alpha').focus();
  await page.keyboard.press('Alt+Shift+ArrowDown');
  await expect.poll(() => treeTitles(page)).toEqual(['Welcome to Daedalus', 'Beta', 'Alpha', 'Gamma']);
  await expect(pageRow(page, 'Alpha')).toBeFocused();
  await page.keyboard.press('Alt+Shift+ArrowDown');
  await expect.poll(() => treeTitles(page)).toEqual(['Welcome to Daedalus', 'Beta', 'Gamma', 'Alpha']);
  await expect(pageRow(page, 'Alpha')).toBeFocused();
  await expect.poll(() => order(api, section.id)).toEqual(['Welcome to Daedalus', 'Beta', 'Gamma', 'Alpha']);

  // The tree's tab stop stays on it, and it keeps focus going back up
  await expect(pageRow(page, 'Alpha')).toHaveAttribute('tabindex', '0');
  await page.keyboard.press('Alt+Shift+ArrowUp');
  await expect.poll(() => treeTitles(page)).toEqual(['Welcome to Daedalus', 'Beta', 'Alpha', 'Gamma']);
  await expect(pageRow(page, 'Alpha')).toBeFocused();
  await expect.poll(() => order(api, section.id)).toEqual(['Welcome to Daedalus', 'Beta', 'Alpha', 'Gamma']);
});

test('the navigation from the keyboard: a skip link first, one stop per list, named columns, focus after Delete, crumbs that say what they do', async ({ page, api }) => {
  const { notebook, section } = await firstRun(api);
  await api.post<Notebook>('/api/notebooks', { name: 'Home lab', color: 'lightGreen' });
  await api.post<Notebook>('/api/notebooks', { name: 'Talks', color: 'magenta' });
  await api.post<Section>('/api/sections', { notebookId: notebook.id, name: 'Cloud', color: 'teal' });
  await api.post<Section>('/api/sections', { notebookId: notebook.id, name: 'Identity', color: 'lavender' });
  await openApp(page, `/n/${notebook.id}/s/${section.id}`);
  const title = page.getByRole('heading', { level: 1 });
  await expect(title).toBeVisible();

  // The first stop: Skip to page, shown while it has focus; it goes to the page's title
  await page.locator('body').focus();
  await page.keyboard.press('Tab');
  const skip = page.getByRole('link', { name: 'Skip to page' });
  await expect(skip).toBeFocused();
  expect((await skip.boundingBox())!.height).toBeGreaterThan(20);
  await page.keyboard.press('Enter');
  await expect(title).toBeFocused();

  // Each column is a navigation landmark, named
  await expect(sectionsCol(page)).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Pages' })).toBeVisible();

  // One stop per list: the open notebook (and section) is it; the arrows, Home and End move it along
  const stops = (col: Locator, rows: string) => col.locator(`${rows}[tabindex="0"]`).allTextContents();
  expect(await stops(notebooksCol(page), '.nb-item')).toEqual([expect.stringContaining(notebook.name)]);
  expect(await stops(sectionsCol(page), '.sec-item')).toEqual([expect.stringContaining(section.name)]);
  const nbRow = (name: string) => notebooksCol(page).getByRole('button', { name, exact: true });
  const secRow = (name: string) => sectionsCol(page).getByRole('button', { name, exact: true });
  await nbRow(notebook.name).focus();
  await page.keyboard.press('End');
  await expect(nbRow('Talks')).toBeFocused();
  await page.keyboard.press('Home');
  await expect(nbRow(notebook.name)).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(nbRow('Home lab')).toBeFocused();
  expect(await stops(notebooksCol(page), '.nb-item')).toEqual([expect.stringContaining('Home lab')]);
  // Tab leaves the list rather than going on through its rows
  await page.keyboard.press('Tab');
  await expect(notebooksCol(page).locator('.nb-item[data-id]:focus')).toHaveCount(0);
  await page.keyboard.press('Shift+Tab');
  await expect(nbRow('Home lab')).toBeFocused();

  // A section deleted from its menu: focus goes to the row after it, then (the last one) to the row before
  await secRow('Cloud').focus();
  await page.keyboard.press('Shift+F10');
  await page.getByRole('menu', { name: 'Cloud' }).getByRole('menuitem', { name: 'Delete' }).click();
  await expect(snackbar(page)).toContainText('moved to Trash');
  await expect(secRow('Cloud')).toHaveCount(0);
  await expect(secRow('Identity')).toBeFocused();
  await page.keyboard.press('Shift+F10');
  await page.getByRole('menu', { name: 'Identity' }).getByRole('menuitem', { name: 'Delete' }).click();
  await expect(secRow('Identity')).toHaveCount(0);
  await expect(secRow(section.name)).toBeFocused();

  // With the navigation hidden, the crumbs say what a press does
  await title.click();
  await page.keyboard.press('Control+Backslash');
  const trail = page.getByRole('navigation', { name: 'Location' });
  await expect(trail.getByRole('button', { name: notebook.name })).toHaveAccessibleDescription('Show navigation');
  await expect(trail.getByRole('button', { name: section.name })).toHaveAccessibleDescription('Show navigation');
});
