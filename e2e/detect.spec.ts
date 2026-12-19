/**
 * Language detection, Copy and the code offer, through the browser's real
 * clipboard: a paste into a code block is detected while its language is a
 * guess and never once it is picked; Detect again returns it to a guess; the
 * guesslang model runs in a worker from the app's own files; Copy puts the
 * block's text on the clipboard exactly, with the Clipboard API and without
 * it; and a multi-line paste into text that looks like code is offered as a
 * code block that holds the clipboard's plain text exactly. What was kept is
 * read back from the server.
 */

import type { Page as PwPage } from '@playwright/test';
import { ulid } from 'ulid';
import type { Box, DocJSON, Page, PageContent } from '@daedalus/shared';
import { CODE_CORPUS } from '../shared/test/fixtures/code-corpus.ts';
import { expect, openApp, snackbar, test, type Api } from './fixtures.ts';

test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

const canvas = (page: PwPage) => page.locator('.canvas');
const boxes = (page: PwPage) => canvas(page).locator('.box');
const codeBlocks = (page: PwPage) => canvas(page).locator('.code-block');
const pill = (page: PwPage, i = 0) => codeBlocks(page).nth(i).locator('.cb-lang');
const copyButton = (page: PwPage, i = 0) => codeBlocks(page).nth(i).locator('.cb-copy');

type Attrs = { language: string; languageSource: 'auto' | 'user'; lineNumbers: null };
const codeNode = (text: string, attrs: Partial<Attrs> = {}) => ({
  type: 'code_block',
  attrs: { language: 'plain', languageSource: 'auto', lineNumbers: null, ...attrs },
  ...(text ? { content: [{ type: 'text', text }] } : {}),
});
const codeDoc = (...blocks: ReturnType<typeof codeNode>[]): DocJSON => ({ type: 'doc', content: blocks });

/** A new page in the first-run section with these boxes (one box per document, `width` wide or automatic), opened. */
async function openPage(page: PwPage, api: Api, name: string, docs: DocJSON[] = [], width: number | null = null) {
  const boot = await api.bootstrap();
  const section = boot.sections[0];
  const made = await api.post<Page>('/api/pages', { sectionId: section.id, title: name });
  for (const [i, doc] of docs.entries()) {
    await api.post<Box>('/api/boxes', { id: ulid(), pageId: made.id, x: 40, y: 40 + i * 400, width, z: i, doc });
  }
  await openApp(page, `/n/${section.notebookId}/s/${section.id}/p/${made.id}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);
  await expect(boxes(page)).toHaveCount(docs.length);
  return made;
}

const serverBoxes = async (api: Api, pageId: string): Promise<Box[]> => (await api.get<PageContent>(`/api/pages/${pageId}/content`)).boxes;
type Block = { type: string; attrs?: Record<string, unknown>; content?: unknown[] };
const firstBlock = async (api: Api, pageId: string) => (await serverBoxes(api, pageId))[0]?.doc.content?.[0] as Block | undefined;

/** A press on an empty spot: the caret there, in a box that exists once something is typed or pasted. */
async function caretOnCanvas(page: PwPage, x = 48, y = 40) {
  const c = (await canvas(page).boundingBox())!;
  await page.mouse.click(c.x + x, c.y + y);
  await expect(boxes(page).last().locator('.ProseMirror')).toBeFocused();
}

/** ``` + Enter at a caret on the canvas: a new box holding an empty code block, the caret in it. */
async function newCodeBlock(page: PwPage, x = 48, y = 40) {
  await caretOnCanvas(page, x, y);
  await page.keyboard.type('```');
  await page.keyboard.press('Enter');
  await expect(boxes(page).last().locator('.cm-content')).toBeFocused();
}

/** Put text (and HTML beside it) on the clipboard, as another app would, and paste it with the keyboard. */
async function paste(page: PwPage, plain: string, html?: string) {
  await page.evaluate(
    async ([text, markup]) => {
      const items: Record<string, Blob> = { 'text/plain': new Blob([text], { type: 'text/plain' }) };
      if (markup) items['text/html'] = new Blob([markup], { type: 'text/html' });
      await navigator.clipboard.write([new ClipboardItem(items)]);
    },
    [plain, html ?? ''] as const
  );
  await page.keyboard.press('ControlOrMeta+V');
}

/** The clipboard as the page reads it: the plain text, and the text inside the HTML's <pre>. */
const readClipboard = (page: PwPage) =>
  page.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    const html = await (await item.getType('text/html')).text();
    const pre = new DOMParser().parseFromString(html, 'text/html').querySelector('pre');
    return { plain: await navigator.clipboard.readText(), pre: pre?.textContent ?? null, monospace: /monospace/.test(pre?.getAttribute('style') ?? '') };
  });

const KUBECTL = 'kubectl get pods -n demo\nkubectl logs deploy/token-broker -n demo --tail=20';

test('pasting kubectl lines shows "Shell · detected"', async ({ page, api }) => {
  const made = await openPage(page, api, 'Detect page');
  await newCodeBlock(page);
  await expect(pill(page)).toHaveText('Plain text');
  await paste(page, KUBECTL);
  await expect(pill(page)).toHaveText('Shell · detected');
  await expect(pill(page)).toHaveAccessibleName('Language: Shell, detected');
  await expect.poll(() => firstBlock(api, made.id)).toEqual(codeNode(KUBECTL, { language: 'shell', languageSource: 'auto' }));
});

test('picking Python locks it and a later paste keeps Python', async ({ page, api }) => {
  const made = await openPage(page, api, 'Locked page');
  await newCodeBlock(page);
  await page.keyboard.type('print("hi")');
  await pill(page).click();
  await page.getByRole('menu', { name: 'Language' }).getByRole('menuitemradio', { name: 'Python' }).click();
  await expect(pill(page)).toHaveText('Python');

  // Back at the end of the code, a paste that the rules call shell
  await boxes(page).first().locator('.cm-content').click();
  await page.keyboard.press('ControlOrMeta+End');
  await paste(page, `\n${KUBECTL}`);
  await expect.poll(async () => (await firstBlock(api, made.id))?.content).toEqual([{ type: 'text', text: `print("hi")\n${KUBECTL}` }]);
  // Well past the detection delay, it is still the user's Python
  await page.waitForTimeout(1000);
  await expect(pill(page)).toHaveText('Python');
  expect((await firstBlock(api, made.id))?.attrs).toEqual({ language: 'python', languageSource: 'user', lineNumbers: null });
});

test('Detect again returns to auto', async ({ page, api }) => {
  const made = await openPage(page, api, 'Again page', [codeDoc(codeNode(KUBECTL, { language: 'python', languageSource: 'user' }))]);
  await expect(pill(page)).toHaveText('Python');
  await pill(page).click();
  await page.getByRole('menu', { name: 'Language' }).getByRole('menuitem', { name: 'Detect again' }).click();
  await expect(pill(page)).toHaveText('Shell · detected');
  await expect.poll(() => firstBlock(api, made.id)).toEqual(codeNode(KUBECTL, { language: 'shell', languageSource: 'auto' }));
});

test('with no rule to go on, the model names the language: in a worker, from the app\'s own files', async ({ page, api }) => {
  const asked: string[] = [];
  page.context().on('request', (request) => asked.push(request.url()));
  await openPage(page, api, 'Model page');
  await newCodeBlock(page);
  const dockerfile = 'RUN apt-get update && apt-get install -y curl\nCOPY . /app\nWORKDIR /app\nCMD ["node", "server.js"]\n';
  await paste(page, dockerfile);
  await expect(pill(page)).toHaveText('Dockerfile · detected', { timeout: 20_000 });
  const model = asked.filter((url) => /\/model-[^/]*\.json$|\/group1-shard1of1-[^/]*\.bin$/.test(url));
  expect(model).toHaveLength(2);
  for (const url of model) expect(new URL(url).origin).toBe(new URL(page.url()).origin);
});

test('Copy puts the exact corpus text on the clipboard (granted permissions)', async ({ page, api }) => {
  const corpus = CODE_CORPUS;
  const made = await openPage(page, api, 'Copy page', [codeDoc(...corpus.map((text) => codeNode(text)))]);
  await expect(codeBlocks(page)).toHaveCount(corpus.length);
  for (const [i, text] of corpus.entries()) {
    await expect(copyButton(page, i)).toHaveText('Copy');
    await copyButton(page, i).click();
    await expect(copyButton(page, i)).toHaveText('Copied');
    expect(await readClipboard(page), `corpus entry ${i}`).toEqual({ plain: text, pre: text, monospace: true });
  }
  // "Copied" goes back to "Copy" after 2 s
  await expect(copyButton(page, corpus.length - 1)).toHaveText('Copy', { timeout: 3_000 });

  // Ctrl+C on a selection inside a block copies the plain text exactly too (CodeMirror's own copy)
  const makefile = corpus.findIndex((t) => t.startsWith('.PHONY'));
  await codeBlocks(page).nth(makefile).locator('.cm-content').click();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.press('ControlOrMeta+C');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(corpus[makefile]);

  // Copying changed nothing in the box
  const kept = (await serverBoxes(api, made.id))[0].doc.content;
  expect(kept).toEqual(corpus.map((text) => codeNode(text)));
});

test('in a block wider than the visible sheet, Copy stays inside the visible edge; with the whole header in view it is back at the end', async ({ page, api }) => {
  const text = 'aws eks describe-cluster --name demo --query "cluster.identity.oidc.issuer" --output text';
  await openPage(page, api, 'Wide page', [codeDoc(codeNode(text, { language: 'shell', languageSource: 'user' }))], 1000);
  const scroller = page.locator('.sheet-scroll');
  const head = codeBlocks(page).first().locator('.cb-head');
  const view = (await scroller.boundingBox())!;
  // The header runs past the sheet's right edge (which fades)
  expect((await head.boundingBox())!.x + (await head.boundingBox())!.width).toBeGreaterThan(view.x + view.width);
  await expect(scroller).toHaveClass(/more-r/);
  const copy = (await copyButton(page).boundingBox())!;
  expect(copy.x).toBeGreaterThanOrEqual(view.x);
  expect(copy.x + copy.width).toBeLessThanOrEqual(view.x + view.width - 72 + 0.5);
  // Reachable where it is: pressing it scrolls nothing
  await copyButton(page).click();
  await expect(copyButton(page)).toHaveText('Copied');
  expect(await scroller.evaluate((el) => el.scrollLeft)).toBe(0);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(text);

  // Scrolled to the page's right end, the header fits: Copy is at its end again (the header's 4 px padding)
  await scroller.evaluate((el) => el.scrollTo({ left: el.scrollWidth }));
  await expect(scroller).not.toHaveClass(/more-r/);
  const end = (await head.boundingBox())!;
  const back = (await copyButton(page).boundingBox())!;
  expect(end.x + end.width).toBeLessThanOrEqual(view.x + view.width);
  expect(back.x + back.width).toBeCloseTo(end.x + end.width - 4, 0);
});

test('Copy works with navigator.clipboard removed (init script)', async ({ page, api }) => {
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'clipboard', { get: () => undefined, configurable: true });
    // What the copy command put on the clipboard, read as the copy event passes the window
    window.addEventListener('copy', (e) => {
      (window as unknown as { copied: object }).copied = { plain: e.clipboardData?.getData('text/plain'), html: e.clipboardData?.getData('text/html') };
    });
  });
  const text = CODE_CORPUS.find((t) => t.startsWith('.PHONY'))!;
  const made = await openPage(page, api, 'No clipboard API page', [codeDoc(codeNode(text, { language: 'plain', languageSource: 'user' }))]);
  expect(await page.evaluate(() => navigator.clipboard)).toBeUndefined();
  await copyButton(page).click();
  await expect(copyButton(page)).toHaveText('Copied');
  const copied = await page.evaluate(() => (window as unknown as { copied: { plain: string; html: string } }).copied);
  expect(copied.plain).toBe(text);
  expect(await page.evaluate((html) => new DOMParser().parseFromString(html, 'text/html').querySelector('pre > code')?.textContent, copied.html)).toBe(text);

  // And it is on the clipboard: pasted into a new code block, it comes back exactly
  await newCodeBlock(page, 48, 600);
  await page.keyboard.press('ControlOrMeta+V');
  await expect.poll(async () => (await serverBoxes(api, made.id)).find((b) => b.y > 400)?.doc.content?.[0]).toMatchObject({ content: [{ type: 'text', text }] });
});

test('multi-line paste into text offers a code block and converting keeps exact text', async ({ page, api }) => {
  const made = await openPage(page, api, 'Offer page');
  await caretOnCanvas(page);
  const clip = 'kubectl get pods -n demo \\\n\t--selector app=web   \n\nkubectl logs -f deploy/web -n demo\n';
  await paste(page, clip);
  await expect(snackbar(page)).toContainText('Looks like Shell. Make it a code block?');
  // Nothing converts on its own: the paste is text until the offer is taken
  await expect(codeBlocks(page)).toHaveCount(0);
  await expect
    .poll(async () => (await serverBoxes(api, made.id))[0]?.doc.content?.map((n) => (n as { type: string }).type))
    .toEqual(['paragraph', 'paragraph', 'paragraph', 'paragraph', 'paragraph']);

  await snackbar(page).getByRole('button', { name: 'Make code block' }).click();
  await expect(snackbar(page)).toHaveCount(0);
  await expect(codeBlocks(page)).toHaveCount(1);
  await expect(pill(page)).toHaveText('Shell · detected');
  await expect.poll(async () => (await serverBoxes(api, made.id))[0]?.doc.content).toEqual([codeNode(clip, { language: 'shell', languageSource: 'auto' })]);
});

test('an HTML and plain paste (as VS Code copies) gets the offer too, and the code block holds the plain text', async ({ page, api }) => {
  const made = await openPage(page, api, 'Rich offer page');
  await caretOnCanvas(page);
  const plain = 'docker build -t web .\n\tdocker run --rm -p 8080:80 web';
  const html =
    '<meta charset="utf-8"><div style="color: #cccccc;background-color: #1f1f1f;font-family: Consolas, monospace;white-space: pre;">' +
    '<div><span style="color: #dcdcaa;">docker</span><span> build -t web .</span></div>' +
    '<div><span>    </span><span style="color: #dcdcaa;">docker</span><span> run --rm -p 8080:80 web</span></div></div>';
  await paste(page, plain, html);
  await expect(snackbar(page)).toContainText('Looks like Shell. Make it a code block?');
  // The HTML pasted as it does without the offer
  await expect(boxes(page).first().locator('.ProseMirror > p').first()).toHaveText('docker build -t web .');
  await snackbar(page).getByRole('button', { name: 'Make code block' }).click();
  await expect(codeBlocks(page)).toHaveCount(1);
  await expect.poll(async () => (await serverBoxes(api, made.id))[0]?.doc.content).toEqual([codeNode(plain, { language: 'shell', languageSource: 'auto' })]);
});
