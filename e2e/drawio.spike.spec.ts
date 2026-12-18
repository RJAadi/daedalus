/**
 * Spike: the pinned draw.io web app, served as static files from our own
 * origin, works in embed mode with the JSON protocol: it loads, exports SVG,
 * saves, autosaves and renders dark, and no request leaves the origin.
 * Needs the bundle (`npm run fetch:drawio`); serves it with
 * drawio-spike/server.mjs and embeds it with drawio-spike/host.html.
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

type Message = { event?: string; data?: string; xml?: string; exit?: boolean };

declare global {
  interface Window {
    spikeLog: Message[];
    spikePost(message: object): void;
  }
}

let server: ChildProcess;
let origin = '';

/** Every URL any page in this file requested; the current test's begin at testStart. */
const requested: string[] = [];
let testStart = 0;
/** The URLs that leave the origin (data: and blob: never leave the browser). */
const outside = (urls: string[]) =>
  urls.filter((url) => !url.startsWith(`${origin}/`) && !/^(data|blob):/.test(url));

test.beforeAll(async () => {
  const script = fileURLToPath(new URL('./drawio-spike/server.mjs', import.meta.url));
  server = spawn(process.execPath, [script], { stdio: ['ignore', 'pipe', 'inherit'] });
  origin = await new Promise<string>((resolve, reject) => {
    server.once('exit', (code) => reject(new Error(`spike server exited with ${code}`)));
    server.stdout?.on('data', (chunk: Buffer) => {
      const match = /listening (\S+)/.exec(chunk.toString());
      if (match) resolve(match[1]);
    });
  });
});

test.afterAll(() => {
  server.kill();
});

test.beforeEach(({ page }) => {
  testStart = requested.length;
  page.on('request', (request) => requested.push(request.url()));
});

test.afterEach(() => {
  expect(outside(requested.slice(testStart))).toEqual([]);
});

/** Opens host.html (extra editor parameters in `query`) and waits for the diagram to load. */
async function openEditor(page: Page, query = '') {
  await page.goto(`${origin}/host.html${query}`);
  await page.waitForFunction(() => window.spikeLog.some((m) => m.event === 'load'), null, {
    timeout: 15_000,
  });
}

/** Runs `act` and returns the first `event` message the editor sends after it. */
async function nextEvent(page: Page, event: string, act: () => Promise<unknown>): Promise<Message> {
  const from = await page.evaluate(() => window.spikeLog.length);
  await act();
  const found = await page.waitForFunction(
    ([from, event]) => window.spikeLog.slice(from).find((m) => m.event === event),
    [from, event] as const,
    { timeout: 10_000 },
  );
  return (await found.jsonValue()) as Message;
}

const post = (page: Page, message: object) =>
  page.evaluate((message) => window.spikePost(message), message);

const svgText = (dataUri: string) =>
  Buffer.from(dataUri.slice(dataUri.indexOf(',') + 1), 'base64').toString('utf8');

/** The x and y of the (only) shape in a draw.io XML. */
function shapeAt(xml: string) {
  const geometry = /<mxGeometry\b[^>]*>/.exec(xml)?.[0] ?? '';
  return [/\sx="([^"]*)"/.exec(geometry)?.[1], /\sy="([^"]*)"/.exec(geometry)?.[1]];
}

/** Relative luminance (0 black … 1 white) of a CSS `rgb(…)` colour. */
function luminance(css: string) {
  const [r, g, b] = (css.match(/\d+(\.\d+)?/g) ?? []).map(Number).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The colour at (x, y) of an element as rendered on screen, as `r,g,b`. */
async function pixel(page: Page, selector: string, x: number, y: number) {
  const png = (await page.locator(selector).screenshot()).toString('base64');
  return page.evaluate(
    async ({ png, x, y }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${png}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0);
      return [...context.getImageData(x, y, 1, 1).data].slice(0, 3).join(',');
    },
    { png, x, y },
  );
}

test('loads in embed mode from static files', async ({ page }) => {
  await page.goto(`${origin}/host.html`);
  await expect
    .poll(() => page.evaluate(() => window.spikeLog.slice(0, 2).map((m) => m.event)), {
      timeout: 15_000,
    })
    .toEqual(['configure', 'init']);
  await expect(page.frameLocator('iframe').getByText('Spike', { exact: true })).toBeVisible();
});

test('exports svg without a server', async ({ page }) => {
  await openEditor(page);
  const reply = await nextEvent(page, 'export', () => post(page, { action: 'export', format: 'svg' }));
  expect(reply.data).toMatch(/^data:image\/svg\+xml/);
  expect(svgText(reply.data!)).toContain('Spike');
});

test('save and exit returns xml', async ({ page }) => {
  await openEditor(page);
  const editor = page.frameLocator('iframe');
  const save = await nextEvent(page, 'save', () =>
    editor.getByRole('button', { name: 'Save & Exit', exact: true }).click(),
  );
  expect(save.xml).toContain('Spike');
  expect(shapeAt(save.xml!)).toEqual(['160', '120']);
  expect(save.exit).toBe(true);
});

test('autosave emits on change', async ({ page }) => {
  await openEditor(page);
  const label = await page.frameLocator('iframe').getByText('Spike', { exact: true }).boundingBox();
  const x = label!.x + label!.width / 2;
  const y = label!.y + label!.height / 2;
  const autosave = await nextEvent(page, 'autosave', async () => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 120, y + 80, { steps: 8 });
    await page.mouse.up();
  });
  expect(autosave.xml).toContain('Spike');
  expect(shapeAt(autosave.xml!)).not.toEqual(['160', '120']);
});

test('dark mode', async ({ page }) => {
  const looks = [
    { query: '?ui=kennedy&dark=0', dark: false },
    { query: '?ui=dark', dark: true },
    { query: '?ui=min&dark=1', dark: true },
    { query: '?ui=kennedy&dark=1', dark: true },
  ];
  for (const { query, dark } of looks) {
    await test.step(`editor renders ${dark ? 'dark' : 'light'} with ${query}`, async () => {
      await openEditor(page, query);
      const editor = page.frame({ url: /\/drawio\/index\.html/ })!;
      const look = await editor.evaluate(() => ({
        dark: document.body.classList.contains('geDarkMode'),
        canvas: getComputedStyle(document.querySelector('.geDiagramContainer')!).backgroundColor,
      }));
      expect(look.dark).toBe(dark);
      if (dark) expect(luminance(look.canvas)).toBeLessThan(0.05);
      else expect(luminance(look.canvas)).toBeGreaterThan(0.8);
    });
  }

  // From the dark editor: every SVG export uses light-dark(). The default
  // theme ("auto") leaves the choice to whoever shows the SVG; 'dark' and
  // 'light' pin it.
  const exportSvg = async (theme?: string) => {
    const reply = await nextEvent(page, 'export', () =>
      post(page, { action: 'export', format: 'svg', theme }),
    );
    return reply.data!;
  };
  const auto = await exportSvg();
  expect(svgText(auto)).toContain('light-dark(');
  expect(svgText(auto)).toMatch(/<svg [^>]*color-scheme: light dark;/);
  const dark = svgText(await exportSvg('dark'));
  expect(dark).toContain('light-dark(');
  expect(dark).toMatch(/<svg [^>]*color-scheme: dark;/);
  expect(svgText(await exportSvg('light'))).toMatch(/<svg [^>]*color-scheme: light;/);

  // Shown through <img>, the "auto" SVG follows the img's color-scheme
  await page.evaluate((src) => {
    document.body.innerHTML = ['light', 'dark']
      .map((scheme) => `<img id="${scheme}" src="${src}" style="color-scheme: ${scheme}">`)
      .join('');
    return Promise.all(Array.from(document.images, (image) => image.decode()));
  }, auto);
  expect(await pixel(page, '#light', 20, 20)).toBe('255,255,255');
  expect(await pixel(page, '#dark', 20, 20)).toBe('18,18,18');
});

test('no outside requests', async ({ page }) => {
  await openEditor(page);
  await nextEvent(page, 'export', () => post(page, { action: 'export', format: 'svg' }));
  await nextEvent(page, 'export', () => post(page, { action: 'export', format: 'xmlpng' }));
  await page.waitForLoadState('networkidle');
  expect(requested.filter((url) => url.startsWith(`${origin}/drawio/`)).length).toBeGreaterThan(10);
  expect(outside(requested)).toEqual([]);
});
