/**
 * The screenshot set for design review (spec §11), in light and dark: the
 * shell, a page with code and a diagram, the language menu, a conflict copy,
 * search, find on the page, Settings and Trash. Each is checked to be on
 * screen first, then written to test-results/shots/ as
 * `<nn>-<name>-<mode>.png`; when DAEDALUS_SHOTS_DIR is set, a copy goes
 * there too.
 */

import type { Page as PwPage } from '@playwright/test';
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ulid } from 'ulid';
import type { Box, DiagramMeta, DocJSON, Notebook, Page, Section } from '@daedalus/shared';
import { expect, mode, openApp, ROOT, test, type Api } from './fixtures.ts';

const OUT = join(ROOT, 'test-results', 'shots');
const COPY_TO = process.env.DAEDALUS_SHOTS_DIR || null;

const WELCOME_XML = readFileSync(join(ROOT, 'server', 'src', 'seed', 'welcome-diagram.xml'), 'utf8');
const WELCOME_SVG = readFileSync(join(ROOT, 'server', 'src', 'seed', 'welcome-diagram.svg'), 'utf8');

const canvas = (page: PwPage) => page.locator('.canvas');
const boxById = (page: PwPage, id: string) => canvas(page).locator(`.box[data-id="${id}"]`);

const text = (s: string, bold = false) => ({ type: 'text', text: s, ...(bold ? { marks: [{ type: 'bold' }] } : {}) });
const para = (...content: unknown[]) => ({ type: 'paragraph', content });
const code = (src: string, language: string, languageSource: 'auto' | 'user') => ({
  type: 'code_block',
  attrs: { language, languageSource, lineNumbers: null },
  content: [{ type: 'text', text: src }],
});
const doc = (...content: unknown[]): DocJSON => ({ type: 'doc', content });

const ISSUER = [
  'aws eks describe-cluster --name demo \\',
  "  --query 'cluster.identity.oidc.issuer' --output text",
  'kubectl -n demo get sa token-broker -o yaml',
].join('\n');

const TRUST = [
  'apiVersion: v1',
  'kind: ServiceAccount',
  'metadata:',
  '  name: token-broker',
  '  namespace: demo',
  '  annotations:',
  '    iam.gke.io/gcp-service-account: broker@demo.iam.gserviceaccount.com',
].join('\n');

/** Work › Identity with a technical page (text, code, a diagram), its neighbours, and what Trash holds. */
async function seed(api: Api) {
  const boot = await api.bootstrap();
  const nb = boot.notebooks[0];
  await api.patch(`/api/notebooks/${nb.id}`, { version: nb.version, name: 'Work', color: 'cornflower' });
  await api.post<Notebook>('/api/notebooks', { name: 'Home lab', color: 'forest' });
  await api.post<Notebook>('/api/notebooks', { name: 'Talks', color: 'magenta' });
  const section = (name: string, color: string) => api.post<Section>('/api/sections', { notebookId: nb.id, name, color });
  const identity = await section('Identity', 'lavender');
  await section('Kubernetes', 'teal');
  const spikes = await section('Spikes', 'grape');
  const newPage = (title: string, sectionId = identity.id, parentPageId: string | null = null) =>
    api.post<Page>('/api/pages', { sectionId, title, parentPageId });
  const eks = await newPage('EKS to GCP federation');
  await newPage('Token exchange', identity.id, eks.id);
  const rotation = await newPage('Rotating SA keys');
  await newPage('Vault AppRole');
  const box = (pageId: string, x: number, y: number, content: DocJSON, width: number | null = null, z = 0) =>
    api.post<Box>('/api/boxes', { id: ulid(), pageId, x, y, width, z, doc: content });

  const diagram = await api.post<DiagramMeta>('/api/diagrams', { id: ulid(), xml: WELCOME_XML, svg: WELCOME_SVG });
  await box(eks.id, 32, 16, doc(para(text('Cluster OIDC issuer', true)), para(text('Read it from the cluster, then trust it from the GCP pool. The issuer URL must match exactly.'))), 400);
  await box(eks.id, 456, 16, doc(para(text('The flow', true)), { type: 'diagram', attrs: { diagramId: diagram.id, displayWidth: 300 } }), null, 1);
  await box(eks.id, 32, 152, doc(code(ISSUER, 'shell', 'auto')), null, 2);
  await box(eks.id, 32, 296, doc(para(text('Token broker service account', true)), code(TRUST, 'yaml', 'user')), null, 3);

  const original = await box(rotation.id, 32, 16, doc(para(text('Rotate the broker key every 90 days; the old key stays valid for a day.'))), 360);

  // In Trash: a page and a section with its pages
  const old = await newPage('Old IRSA notes');
  for (const t of ['Bun', 'Deno']) await newPage(t, spikes.id);
  await api.delete(`/api/sections/${spikes.id}`);
  await api.delete(`/api/pages/${old.id}`);

  const path = (p: Page) => `/n/${nb.id}/s/${identity.id}/p/${p.id}`;
  return { eks: path(eks), rotation: path(rotation), original };
}

async function settle(page: PwPage) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(Array.from(document.images, (img) => (img.complete ? null : img.decode().catch(() => null))));
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  });
}

const taken: string[] = [];

/** One shot of the window, written out (and copied when asked). */
async function shot(page: PwPage, name: string, look: 'light' | 'dark') {
  await settle(page);
  const file = `${name}-${look}.png`;
  const path = join(OUT, file);
  await page.screenshot({ path, animations: 'disabled', caret: 'hide' });
  if (COPY_TO) {
    mkdirSync(COPY_TO, { recursive: true });
    copyFileSync(path, join(COPY_TO, file));
  }
  taken.push(file);
}

/** The pointer out of the way, so nothing shows its hover. */
const park = (page: PwPage) => page.mouse.move(1430, 890);

test.afterAll(() => {
  if (taken.length) console.log(`[shots] ${taken.length} written to ${OUT}${COPY_TO ? ' (and copied)' : ''}`);
});

for (const look of ['light', 'dark'] as const) {
  test(`design review shots, ${look}`, async ({ page, api }) => {
    test.setTimeout(90_000);
    mkdirSync(OUT, { recursive: true });
    const { eks, rotation, original } = await seed(api);
    await api.patchSettings({ theme: { mode: look } });

    // 01 The shell: the navigation and the welcome page
    await openApp(page);
    expect(await mode(page)).toBe(look);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Welcome to Daedalus');
    await park(page);
    await shot(page, '01-shell', look);

    // 02 A page with code and a diagram
    await openApp(page, eks);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('EKS to GCP federation');
    await expect(canvas(page).locator('.code-block')).toHaveCount(2);
    await expect(canvas(page).locator('.code-block .cm-editor')).toHaveCount(2);
    const preview = canvas(page).locator('.diagram img');
    await expect.poll(() => preview.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
    await park(page);
    await shot(page, '02-page-code-diagram', look);

    // 03 The language menu of the first code block
    await canvas(page).locator('.code-block .cb-lang').first().click();
    const languages = page.getByRole('dialog', { name: 'Language' });
    await expect(languages).toBeVisible();
    await shot(page, '03-language-menu', look);
    await page.keyboard.press('Escape');
    await expect(languages).toHaveCount(0);

    // 06 Find on the page (before search: it stays on this page)
    await canvas(page).locator('.box').first().locator('.ProseMirror').click();
    await page.keyboard.press('Control+F');
    const find = page.getByRole('search', { name: 'Find on page' });
    await expect(find).toBeVisible();
    await find.getByRole('textbox', { name: 'Find on page' }).fill('issuer');
    await expect(find).toContainText('1 of 3');
    await park(page);
    await shot(page, '06-find', look);
    await page.keyboard.press('Escape');
    await expect(find).toHaveCount(0);

    // 05 Search over everything
    await page.keyboard.press('Control+E');
    const search = page.getByRole('dialog', { name: 'Search' });
    await expect(search).toBeVisible();
    await search.getByRole('combobox', { name: 'Search notes' }).fill('token');
    await expect(search.getByRole('option').first()).toBeVisible();
    await park(page);
    await shot(page, '05-search', look);
    await page.keyboard.press('Escape');
    await expect(search).toHaveCount(0);

    // 04 A conflict copy: this tab's text met a newer version saved elsewhere
    await openApp(page, rotation);
    const frame = boxById(page, original.id);
    await expect(frame).toBeVisible();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let sent = 0;
    await page.route(/\/api\/boxes\/[^/]+\/doc$/, async (route) => {
      sent++;
      await gate;
      await route.continue();
    });
    await frame.locator('.ProseMirror').click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type(' Typed here: check the broker picks up the new key.');
    await expect.poll(() => sent).toBe(1);
    await api.put(`/api/boxes/${original.id}/doc`, {
      docVersion: original.docVersion,
      doc: doc(para(text('Rotate the broker key every 30 days (changed on the other laptop).'))),
    });
    release();
    await expect(canvas(page).locator('.conflict-chip')).toHaveText(/^Conflicting copy · edited here at \d\d:\d\d$/);
    await page.unroute(/\/api\/boxes\/[^/]+\/doc$/);
    // Out of the box, and nothing selected
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await park(page);
    await shot(page, '04-conflict-copy', look);

    // 07 Settings
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    const sheet = page.getByRole('dialog', { name: 'Settings' });
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole('heading', { level: 2, name: 'Appearance' })).toBeVisible();
    await park(page);
    await shot(page, '07-settings', look);
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);

    // 08 Trash
    await page.getByRole('navigation', { name: 'Notebooks' }).getByRole('button', { name: 'Trash, 2 items' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Trash' })).toBeVisible();
    await expect(page.getByRole('list', { name: 'In Trash' }).getByRole('listitem')).toHaveCount(2);
    await park(page);
    await shot(page, '08-trash', look);
  });
}
