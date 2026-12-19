/**
 * Settings and Trash: each setting applies at once, with no reload (the
 * theme, mode, contrast and motion on the document; snap on the next drag;
 * line numbers, indent width and code size in code blocks; spell-check in
 * text), Trash lists what was deleted with Restore and Delete forever, and a
 * backup made from Settings restores over later changes, the open page
 * loading the restored data. What was kept is read back from the server.
 */

import type { Locator, Page as PwPage } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ulid } from 'ulid';
import type { BackupEntry, Box, Page, PageContent, Section, TrashEntry } from '@daedalus/shared';
import { expect, mode, openApp, ROOT, snackbar, test, type Api } from './fixtures.ts';

const canvas = (page: PwPage) => page.locator('.canvas');
const boxes = (page: PwPage) => canvas(page).locator('.box');
const codeBlocks = (page: PwPage) => canvas(page).locator('.code-block');
const sheet = (page: PwPage) => page.getByRole('dialog', { name: 'Settings' });
const root = (page: PwPage, key: string) => page.evaluate((k) => document.documentElement.dataset[k], key);

const text = (s: string) => ({ type: 'doc' as const, content: [{ type: 'paragraph', content: [{ type: 'text', text: s }] }] });

/** A new page in the first-run section, with text boxes on it, opened. */
async function openPage(page: PwPage, api: Api, name: string, seed: Array<{ x: number; y: number; text: string }> = []) {
  const boot = await api.bootstrap();
  const section = boot.sections[0];
  const made = await api.post<Page>('/api/pages', { sectionId: section.id, title: name });
  const ids: string[] = [];
  for (const [i, b] of seed.entries()) {
    const id = ulid();
    ids.push(id);
    await api.post<Box>('/api/boxes', { id, pageId: made.id, x: b.x, y: b.y, width: null, z: i, doc: text(b.text) });
  }
  await openApp(page, `/n/${section.notebookId}/s/${section.id}/p/${made.id}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);
  await expect(boxes(page)).toHaveCount(seed.length);
  return { page: made, ids };
}

const serverBoxes = async (api: Api, pageId: string): Promise<Box[]> => (await api.get<PageContent>(`/api/pages/${pageId}/content`)).boxes;

/** Open Settings at a section. */
async function openSettings(page: PwPage, section: string) {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(sheet(page)).toBeVisible();
  await sheet(page).getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: section }).click();
  await expect(sheet(page).getByRole('heading', { level: 2, name: section })).toBeVisible();
}

/** Close Settings with Escape: the focus goes back to the Settings button. */
async function closeSettings(page: PwPage) {
  await page.keyboard.press('Escape');
  await expect(sheet(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Settings', exact: true })).toBeFocused();
}

const settingSwitch = (page: PwPage, name: string) => sheet(page).getByRole('switch', { name });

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

/** A press on an empty spot, then ``` + Enter: a new box holding an empty code block, the caret in it. */
async function newCodeBlock(page: PwPage, x: number, y: number) {
  const c = (await canvas(page).boundingBox())!;
  const before = await codeBlocks(page).count();
  await page.mouse.click(c.x + x, c.y + y);
  await expect(canvas(page).locator('.box:focus-within .ProseMirror')).toBeFocused();
  await page.keyboard.type('```');
  await page.keyboard.press('Enter');
  await expect(codeBlocks(page)).toHaveCount(before + 1);
  const block = codeBlocks(page).nth(before);
  await expect(block.locator('.cm-content')).toBeFocused();
  return block;
}

test('Settings that can’t load says so, and opens after Reload', async ({ page }) => {
  await openApp(page);
  let refuse = true;
  await page.route('**/assets/SettingsSheet-*.js', (route) => (refuse ? route.fulfill({ status: 503, body: '' }) : route.continue()));
  const button = page.getByRole('banner').getByRole('button', { name: 'Settings' });
  await button.click();
  await expect(snackbar(page)).toContainText('Couldn’t open Settings. Reload the page to try again.');
  await expect(sheet(page)).toHaveCount(0);

  // The browser keeps the failed module as failed until the page loads again: Reload, then it opens
  refuse = false;
  await snackbar(page).getByRole('button', { name: 'Reload' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await button.click();
  await expect(sheet(page)).toBeVisible();
});

/** Each element's text against the colour behind it (the first opaque background up the tree), as a WCAG ratio. */
const textContrast = (els: Locator) =>
  els.evaluateAll((list) => {
    const rgb = (c: string) => (c.match(/[\d.]+/g) ?? []).map(Number);
    const lum = (c: number[]) => {
      const f = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
    };
    return list.map((el) => {
      let bg = [255, 255, 255];
      for (let e: Element | null = el; e; e = e.parentElement) {
        const c = rgb(getComputedStyle(e).backgroundColor);
        if (c.length >= 3 && (c[3] ?? 1) > 0.5) {
          bg = c;
          break;
        }
      }
      const [a, b] = [lum(rgb(getComputedStyle(el).color)), lum(bg)].sort((x, y) => y - x);
      return Math.round(((a + 0.05) / (b + 0.05)) * 100) / 100;
    });
  });

test('in dark mode, About’s licence names, Copy and licence file link, and a backup’s Download, read at 4.5:1; a licence text keeps to a readable measure', async ({ page, api }) => {
  await api.patchSettings({ theme: { mode: 'dark' } });
  await api.post('/api/backups');
  await openApp(page);
  await expect.poll(() => mode(page)).toBe('dark');
  await page.getByRole('banner').getByRole('button', { name: 'Settings' }).click();
  await sheet(page).getByRole('button', { name: 'About' }).click();
  await expect(sheet(page).getByText('Data directory')).toBeVisible();
  const ratios = await textContrast(
    sheet(page)
      .locator('summary')
      .or(sheet(page).getByRole('button', { name: 'Copy the data directory' }))
      .or(sheet(page).getByRole('link', { name: 'THIRD-PARTY-LICENSES.txt' }))
  );
  expect(ratios.length).toBeGreaterThanOrEqual(6);
  for (const r of ratios) expect(r).toBeGreaterThanOrEqual(4.5);

  // A licence text: about 75 characters a line at most
  await sheet(page).locator('summary').first().click();
  const perLine = await sheet(page).locator('.ab-text').first().evaluate((el) => {
    const cs = getComputedStyle(el);
    const ctx = document.createElement('canvas').getContext('2d')!;
    ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    const inner = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const sample = (el.textContent ?? '').replace(/\s+/g, ' ').slice(0, 2000);
    return inner / (ctx.measureText(sample).width / sample.length);
  });
  expect(perLine).toBeLessThanOrEqual(80);
  expect(perLine).toBeGreaterThanOrEqual(60);

  await sheet(page).getByRole('button', { name: 'Backup & restore' }).click();
  const download = sheet(page).getByRole('link', { name: /^Download / }).first();
  await expect(download).toBeVisible();
  for (const r of await textContrast(download)) expect(r).toBeGreaterThanOrEqual(4.5);
});

test('About links the build’s licence file: every bundled package, the workers’ included, with the texts it ships', async ({ page }) => {
  await openApp(page);
  await page.getByRole('banner').getByRole('button', { name: 'Settings' }).click();
  await sheet(page).getByRole('button', { name: 'About' }).click();
  await expect(sheet(page).getByRole('link', { name: 'THIRD-PARTY-LICENSES.txt' })).toHaveAttribute('href', '/THIRD-PARTY-LICENSES.txt');
  await sheet(page).getByText('Apache License 2.0', { exact: true }).click();
  await expect(sheet(page).locator('details[open] .ab-text')).toContainText('END OF TERMS AND CONDITIONS');

  const response = await page.request.get('/THIRD-PARTY-LICENSES.txt');
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toMatch(/^text\/plain/);
  const text = await response.text();
  const listed = /^Packages: (.*)\.$/m.exec(text)![1].split(', ');
  // Every dependency of the web app, and what they bring (the detection package is in the detection worker only)
  const declared = Object.keys((JSON.parse(readFileSync(join(ROOT, 'web', 'package.json'), 'utf8')) as { dependencies: object }).dependencies);
  for (const name of [...declared, '@lezer/common', '@lezer/lr', 'orderedmap', 'rope-sequence', 'w3c-keyname', 'style-mod', 'crelt']) {
    expect(listed, name).toContain(name);
    expect(text, name).toMatch(new RegExp(`\\n${name.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')} \\d+\\.\\d+\\.\\d+\\S*\\nLicence: `));
  }
  expect(listed.filter((name) => name.startsWith('prosemirror-'))).toHaveLength(11);
  // The TensorFlow.js notices the detection package carries, guesslang's licence, and those of the libraries its
  // prebuilt file bundles without notices
  expect(text).toContain('\ndist/lib/index.js.LICENSE.txt\n');
  expect(text).toContain('Copyright 2017 Google LLC. All Rights Reserved.');
  expect(text).toContain('Copyright (c) 2021 Y. SOMDA');
  expect(text).toContain('\nnode-fetch 2.6.7, MIT, bundled in dist/lib/index.js');
  expect(text).toContain('Copyright (c) 2016 David Frank');
  expect(text).toContain('\nlong.js 4.0.0, Apache-2.0, bundled in dist/lib/index.js');
  for (const [title, copyright] of [
    ['seedrandom 3.0.5, MIT, bundled in dist/lib/index.js', 'Copyright 2019 David Bau.'],
    ['whatwg-url 5.0.0, MIT, bundled in dist/lib/index.js', 'Copyright (c) 2015–2016 Sebastian Mayr'],
    ['tr46 0.0.3, MIT, bundled in dist/lib/index.js', 'Copyright (c) Sebastian Mayr'],
    ['webidl-conversions 3.0.1, BSD-2-Clause, bundled in dist/lib/index.js', 'Copyright (c) 2014, Domenic Denicola'],
    ["webpack 5's runtime, MIT, wrapping dist/lib/index.js and 979.js", 'Copyright JS Foundation and other contributors'],
  ] as const) {
    expect(text, title).toContain(`\n${title}`);
    expect(text, title).toContain(`\n${copyright}\n`);
  }
  // The helpers the build writes into the output: Vite's licence and the commonjs plugin's
  expect(listed).toContain('vite');
  expect(text).toMatch(/\nvite \d+\.\d+\.\d+\nLicence: MIT\n/);
  expect(text).toContain('Copyright (c) 2019-present, VoidZero Inc. and Vite contributors');
  expect(text).toContain('Copyright (c) 2019 RollupJS Plugin Contributors');
});

test('theme and mode switch', async ({ page, api }) => {
  await openApp(page);
  await openSettings(page, 'Appearance');

  await sheet(page).getByRole('radio', { name: 'Teal' }).click();
  await expect.poll(() => root(page, 'theme')).toBe('teal');
  await sheet(page).getByRole('radio', { name: 'Dark' }).click();
  await expect.poll(() => mode(page)).toBe('dark');
  await sheet(page).getByRole('radio', { name: 'Light' }).click();
  await expect.poll(() => mode(page)).toBe('light');
  await settingSwitch(page, 'High contrast').click();
  await expect.poll(() => root(page, 'contrast')).toBe('high');
  await sheet(page).getByRole('radio', { name: 'Reduced' }).click();
  await expect.poll(() => root(page, 'motion')).toBe('reduced');

  // Kept on the server, and still so after a reload
  await expect
    .poll(async () => {
      const s = await api.settings();
      return [s.theme.preset, s.theme.mode, s.theme.highContrast, s.display.motion];
    })
    .toEqual(['teal', 'light', true, 'reduced']);
  await closeSettings(page);
  await page.reload();
  await expect(page.locator('.shell[data-live]')).toBeVisible();
  expect([await root(page, 'theme'), await mode(page), await root(page, 'contrast'), await root(page, 'motion')]).toEqual(['teal', 'light', 'high', 'reduced']);

  // A change made elsewhere shows here too
  await api.patchSettings({ theme: { mode: 'dark' } });
  await expect.poll(() => mode(page)).toBe('dark');
});

test('Motion: Full animates, Reduced only fades (150 ms at most), Off is instant', async ({ page, api }) => {
  await openApp(page);
  /** What a menu does as it opens, and what the snackbar's transition is (its slide and its fade). */
  const measure = async () => {
    await page.getByRole('button', { name: 'Hide navigation' }).focus();
    const more = page.getByRole('main').getByRole('button', { name: 'Page options' });
    await more.click();
    const menu = page.getByRole('menu', { name: 'Page options' });
    await expect(menu).toBeVisible();
    const opening = await menu.evaluate((el) => {
      const s = getComputedStyle(el);
      return { name: s.animationName, ms: parseFloat(s.animationDuration) * 1000 };
    });
    await page.keyboard.press('Escape');
    const snackbar = await page.locator('.snackbar').evaluate((el) => {
      const s = getComputedStyle(el);
      return { props: s.transitionProperty.split(', '), ms: Math.max(...s.transitionDuration.split(', ').map((d) => parseFloat(d) * 1000)) };
    });
    return { opening, snackbar };
  };

  await api.patchSettings({ display: { motion: 'full' } });
  await expect.poll(() => root(page, 'motion')).toBe('full');
  const full = await measure();
  // Svelte scopes a component's keyframes: the name ends with the one in its style
  expect(full.opening.name).toMatch(/menu-in$/);
  expect(full.opening.ms).toBe(200);
  expect(full.snackbar.props).toContain('transform');
  expect(full.snackbar.ms).toBe(300);

  await api.patchSettings({ display: { motion: 'reduced' } });
  await expect.poll(() => root(page, 'motion')).toBe('reduced');
  const reduced = await measure();
  expect(reduced.opening).toEqual({ name: 'fade-in', ms: 150 });
  expect(reduced.snackbar.props).not.toContain('transform');
  expect(reduced.snackbar.props).toContain('opacity');
  expect(reduced.snackbar.ms).toBeLessThanOrEqual(150);

  await api.patchSettings({ display: { motion: 'off' } });
  await expect.poll(() => root(page, 'motion')).toBe('off');
  const off = await measure();
  expect(off.opening.ms).toBeLessThanOrEqual(1);
  expect(off.snackbar.ms).toBeLessThanOrEqual(1);
});

test('snap off is honoured on drag', async ({ page, api }) => {
  const { page: p, ids } = await openPage(page, api, 'Snapping', [{ x: 16, y: 16, text: 'Drag me by the grip' }]);
  await openSettings(page, 'Editor');
  const snap = settingSwitch(page, 'Snap to grid');
  await expect(snap).toHaveAttribute('aria-checked', 'true');
  await snap.click();
  await expect(snap).toHaveAttribute('aria-checked', 'false');
  await expect.poll(async () => (await api.settings()).editor.snap).toBe(false);
  await closeSettings(page);

  // No reload: the next drag lands exactly where it was let go (16 + 45, 16 + 29), not on the grid
  const box = boxes(page).first();
  await box.hover();
  const grip = box.locator('.grip');
  await expect(grip).toHaveCSS('opacity', '1');
  await dragBy(page, grip, 45, 29);
  await expect.poll(async () => (await serverBoxes(api, p.id)).find((b) => b.id === ids[0])?.x).toBe(61);
  expect((await serverBoxes(api, p.id)).find((b) => b.id === ids[0])?.y).toBe(45);
});

test('with the Ruled background, a box made or moved has its text on the rules; one placed before keeps its place', async ({ page, api }) => {
  const { page: p, ids } = await openPage(page, api, 'Ruled', [{ x: 16, y: 16, text: 'Placed before Ruled' }]);
  await api.patchSettings({ page: { background: 'ruled' } });
  await expect(canvas(page)).toHaveAttribute('data-bg', 'ruled');
  /** Where a box's first line of text starts, from the top of the canvas (where the rules start). */
  const lineTop = (box: Locator) =>
    box.evaluate((el) => Math.round(el.querySelector('.ProseMirror > *')!.getBoundingClientRect().top - el.closest('.canvas')!.getBoundingClientRect().top));
  const before = boxes(page).first();
  expect((await lineTop(before)) % 24).toBe(8);

  // A new box: its text starts a line below a rule, so each line ends on the next one
  const c = (await canvas(page).boundingBox())!;
  await page.mouse.click(c.x + 300, c.y + 141);
  await page.keyboard.type('On the rules');
  const made = boxes(page).filter({ hasText: 'On the rules' });
  await expect(made).toHaveCount(1);
  expect(await lineTop(made)).toBe(120);
  await page.keyboard.press('Escape');

  // Moved by its grip (37 px down, its top from 104 to 141): onto the nearest place on the rules, a top of 152
  await made.hover();
  await expect(made.locator('.grip')).toHaveCSS('opacity', '1');
  await dragBy(page, made.locator('.grip'), 13, 37);
  await expect.poll(() => lineTop(made)).toBe(168);
  // Up and Down on a selected box go a line at a time
  await made.locator('.grip').click({ position: { x: 24, y: 8 } });
  await expect(made).toHaveClass(/is-sel/);
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => lineTop(made)).toBe(192);
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect.poll(() => lineTop(made)).toBe(144);

  // The box placed before Ruled was on is where it was
  expect((await serverBoxes(api, p.id)).find((b) => b.id === ids[0])).toMatchObject({ x: 16, y: 16 });
});

test('line numbers default applies to new blocks', async ({ page, api }) => {
  const p = await openPage(page, api, 'Code settings');
  const before = await newCodeBlock(page, 48, 40);
  await page.keyboard.insertText('echo before');
  await expect(before.locator('.cm-lineNumbers')).toHaveCount(0);

  await openSettings(page, 'Editor');
  await settingSwitch(page, 'Line numbers by default').click();
  await sheet(page).getByRole('radio', { name: '2 spaces' }).click();
  await expect.poll(async () => (await api.settings()).editor).toMatchObject({ lineNumbers: true, indentWidth: 2 });
  await closeSettings(page);

  // A block that hasn't chosen follows the default at once; a new one has them, and indents by 2
  await expect(before.locator('.cm-lineNumbers')).toHaveCount(1);
  const after = await newCodeBlock(page, 48, 400);
  await expect(after.locator('.cm-lineNumbers')).toHaveCount(1);
  await page.keyboard.press('Tab');
  await page.keyboard.insertText('x');
  await expect(after.locator('.cm-line').first()).toHaveText('  x');

  // The code size applies to every block at once
  await expect(after.locator('.cm-content')).toHaveCSS('font-size', '14px');
  await openSettings(page, 'Appearance');
  await sheet(page).getByRole('button', { name: 'Larger' }).click();
  await sheet(page).getByRole('button', { name: 'Larger' }).click();
  await expect(sheet(page).getByText('16 px', { exact: true })).toBeVisible();
  await expect.poll(async () => (await api.settings()).page.codeFontSize).toBe(16);
  await closeSettings(page);
  await expect(before.locator('.cm-content')).toHaveCSS('font-size', '16px');
  await expect(after.locator('.cm-content')).toHaveCSS('font-size', '16px');

  // Spell-check in text, at once; never in code
  const prose = canvas(page).locator('.ProseMirror').first();
  const title = page.getByRole('heading', { level: 1 });
  await expect(title).toHaveAttribute('spellcheck', 'true');
  await expect(prose).toHaveAttribute('spellcheck', 'true');
  await openSettings(page, 'Editor');
  await settingSwitch(page, 'Spell-check in text').click();
  await closeSettings(page);
  await expect(prose).toHaveAttribute('spellcheck', 'false');
  await expect(title).toHaveAttribute('spellcheck', 'false');
  await expect(after.locator('.cm-content')).toHaveAttribute('spellcheck', 'false');

  // What the blocks hold was kept
  await expect.poll(async () => (await serverBoxes(api, p.page.id)).length).toBe(2);
});

test('Trash restore and delete forever', async ({ page, api }) => {
  const boot = await api.bootstrap();
  const first = boot.sections[0];
  const old = await api.post<Page>('/api/pages', { sectionId: first.id, title: 'Old IRSA notes' });
  const spikes = await api.post<Section>('/api/sections', { notebookId: first.notebookId, name: 'Spikes', color: 'grape' });
  for (const t of ['Bun', 'Deno']) await api.post<Page>('/api/pages', { sectionId: spikes.id, title: t });
  await api.delete(`/api/sections/${spikes.id}`);
  await api.delete(`/api/pages/${old.id}`);

  await openApp(page);
  const drawerTrash = page.getByRole('navigation', { name: 'Notebooks' }).getByRole('button', { name: 'Trash, 2 items' });
  await drawerTrash.click();
  await expect(page).toHaveURL(/\/trash$/);
  await expect(drawerTrash).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('heading', { level: 1, name: 'Trash' })).toBeVisible();
  await expect(page.getByText('Deleted notebooks, sections and pages stay here for 30 days, then they are deleted for good.')).toBeVisible();
  const list = page.getByRole('list', { name: 'In Trash' });
  const rows = list.getByRole('listitem');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('Old IRSA notes');
  await expect(rows.nth(0)).toContainText(`Page in ${boot.notebooks[0].name} › ${first.name}`);
  await expect(rows.nth(0)).toContainText('30 days left');
  await expect(rows.nth(1)).toContainText(`Section in ${boot.notebooks[0].name} · 2 pages`);

  // Restore: back where it was, with a way to open it
  await list.getByRole('button', { name: 'Restore Old IRSA notes' }).click();
  await expect(snackbar(page)).toContainText('Restored Old IRSA notes');
  await expect(rows).toHaveCount(1);
  await expect(page.getByRole('navigation', { name: 'Notebooks' }).getByRole('button', { name: 'Trash, 1 item' })).toBeVisible();
  expect((await api.bootstrap()).pages.some((pg) => pg.id === old.id)).toBe(true);
  await snackbar(page).getByRole('button', { name: 'Open' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Old IRSA notes');

  // Delete forever asks first; Cancel keeps it
  await page.getByRole('navigation', { name: 'Notebooks' }).getByRole('button', { name: 'Trash, 1 item' }).click();
  await list.getByRole('button', { name: 'Delete forever Spikes' }).click();
  const confirm = page.getByRole('alertdialog', { name: 'Delete forever?' });
  await expect(confirm).toContainText('Spikes and everything in it are deleted for good.');
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(rows).toHaveCount(1);
  await list.getByRole('button', { name: 'Delete forever Spikes' }).click();
  await confirm.getByRole('button', { name: 'Delete forever' }).click();
  await expect(page.getByText('Trash is empty.')).toBeVisible();
  expect(await api.get<TrashEntry[]>('/api/trash')).toEqual([]);
  await expect(page.getByRole('navigation', { name: 'Notebooks' }).getByRole('button', { name: 'Trash', exact: true })).toBeVisible();

  // Settings → Trash: retention, and Empty Trash, which asks first
  const gone = await api.post<Page>('/api/pages', { sectionId: first.id, title: 'Draft' });
  await api.delete(`/api/pages/${gone.id}`);
  await expect(rows).toHaveCount(1);
  await openSettings(page, 'Trash');
  await sheet(page).getByRole('radio', { name: '14 days' }).click();
  await expect.poll(async () => (await api.settings()).trash.retentionDays).toBe(14);
  await expect(page.getByText('Deleted notebooks, sections and pages stay here for 14 days, then they are deleted for good.')).toBeAttached();
  await sheet(page).getByRole('button', { name: 'Empty Trash', exact: true }).click();
  const empty = page.getByRole('alertdialog', { name: 'Empty Trash?', exact: true });
  await expect(empty).toContainText('The 1 item in Trash, and everything in it, are deleted for good.');
  await empty.getByRole('button', { name: 'Empty Trash', exact: true }).click();
  await expect(snackbar(page)).toContainText('Trash emptied');
  expect(await api.get<TrashEntry[]>('/api/trash')).toEqual([]);
});

test('back up now, then restore replaces data and the page reloads', async ({ page, api }) => {
  const { page: p, ids } = await openPage(page, api, 'Backed up', [{ x: 16, y: 16, text: 'As it was' }]);

  await openSettings(page, 'Backup & restore');
  await sheet(page).getByRole('button', { name: 'Back up now' }).click();
  await expect(snackbar(page)).toContainText(/Backed up to daedalus-\d{8}-\d{6}\.zip/);
  const [made] = await api.get<BackupEntry[]>('/api/backups');
  await expect(sheet(page).getByText(made.name)).toBeVisible();
  const zip = await api.bytes(`/api/backups/${encodeURIComponent(made.name)}`);
  await closeSettings(page);

  // Changes after the backup, seen here
  const [box] = await serverBoxes(api, p.id);
  await api.put(`/api/boxes/${ids[0]}/doc`, { docVersion: box.docVersion, doc: text('Changed later') });
  const later = await api.post<{ id: string; name: string }>('/api/notebooks', { name: 'Made later', color: 'gold' });
  await expect(boxes(page).first()).toContainText('Changed later');
  await expect(page.getByRole('navigation', { name: 'Notebooks' }).getByRole('button', { name: 'Made later', exact: true })).toBeVisible();

  // Work that can't be saved: the box's text and a new box's create don't get through
  const held: string[] = [];
  const boxWrites = (url: URL) => url.pathname.startsWith('/api/boxes');
  await page.route(boxWrites, (route) => {
    const r = route.request();
    const path = new URL(r.url()).pathname;
    if ((r.method() === 'PUT' && path.endsWith('/doc')) || (r.method() === 'POST' && path === '/api/boxes')) {
      held.push(r.method());
      return route.abort('internetdisconnected');
    }
    return route.continue();
  });
  await boxes(page).first().locator('.ProseMirror').click();
  await page.keyboard.press('End');
  await page.keyboard.type(', typed offline');
  const c = (await canvas(page).boundingBox())!;
  await page.mouse.click(c.x + 48, c.y + 400);
  await page.keyboard.type('Made offline');
  await expect.poll(() => [...new Set(held)].sort()).toEqual(['POST', 'PUT']);
  await expect(boxes(page)).toHaveCount(2);

  // Restore from the file: it tries to save first, says what it couldn't, asks, then everything is as it was, this page too
  await openSettings(page, 'Backup & restore');
  await sheet(page).locator('input[type="file"]').setInputFiles({ name: made.name, mimeType: 'application/zip', buffer: Buffer.from(zip) });
  const ask = page.getByRole('alertdialog', { name: 'Restore from this file?' });
  await expect(ask).toContainText(made.name);
  await expect(ask).toContainText('Some changes haven’t been saved yet. Restoring replaces them too.');
  await ask.getByRole('button', { name: 'Restore' }).click();
  await expect(sheet(page)).toHaveCount(0);
  await expect(snackbar(page)).toContainText('Restored. What was here before is in');
  await expect(boxes(page).first()).toContainText('As it was');
  await expect(page.getByRole('navigation', { name: 'Notebooks' }).getByRole('button', { name: 'Made later', exact: true })).toHaveCount(0);
  expect((await api.bootstrap()).notebooks.some((n) => n.id === later.id)).toBe(false);

  // The network back, and past the retries' pauses: nothing from before the restore came back, not as a conflict copy, not as a box made again
  await page.unroute(boxWrites);
  const tries = held.length;
  await page.waitForTimeout(3500);
  expect(held.length).toBe(tries);
  await expect(boxes(page)).toHaveCount(1);
  await expect(canvas(page).getByText('Made offline')).toHaveCount(0);
  await expect(canvas(page).getByText('typed offline')).toHaveCount(0);
  const kept = await serverBoxes(api, p.id);
  expect(kept.map((b) => [b.id, b.doc, b.conflictOf])).toEqual([[ids[0], text('As it was'), null]]);
});
