/**
 * Performance budgets (spec §1: a page with 50 boxes, 30 code blocks and 10
 * diagrams opens and scrolls smoothly, and typing latency doesn't depend on
 * page size; §11's performance check), measured in the browser:
 *
 * - 50-box page: opened, `daedalus:page-ready` (PageView's mark, once every
 *   box has mounted) comes within 1500 ms of the navigation, both loading
 *   the app at the page's address and opening it from the page list; 50
 *   characters typed in a box have a p95 Event Timing duration of at most
 *   100 ms; scrolling to the bottom has no long task over 200 ms.
 * - 20k-line paste: a 20,000-line log pasted into a code block is in the
 *   block and saved on the server within 3 s, byte for byte (line endings
 *   made LF); typing in the block afterwards stays within 100 ms p95; and
 *   the page, loaded again with that block, comes to page-ready within the
 *   same 3 s.
 *
 * Each measurement first checks that the browser reports what it measures
 * (a deliberately slow key press shows in Event Timing, a deliberately long
 * task shows as a long task), so a budget can't pass on missing data. The
 * numbers are printed and attached to the test's results. Playwright's
 * tracing is off here: it records the screen and the DOM around every
 * action, in the page, which is time the app doesn't spend.
 */

import type { Locator, Page as PwPage, TestInfo } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ulid } from 'ulid';
import type { Box, DiagramMeta, DocJSON, LanguageId, Page, PageContent } from '@daedalus/shared';
import { expect, openApp, ROOT, test, type Api } from './fixtures.ts';

const PAGE_READY = 'daedalus:page-ready';
const OPEN_BUDGET_MS = 1500;
const TYPING_P95_MS = 100;
const LONG_TASK_MS = 200;
const PASTE_BUDGET_MS = 3000;

const WELCOME_XML = readFileSync(join(ROOT, 'server', 'src', 'seed', 'welcome-diagram.xml'), 'utf8');
const WELCOME_SVG = readFileSync(join(ROOT, 'server', 'src', 'seed', 'welcome-diagram.svg'), 'utf8');

const canvas = (page: PwPage) => page.locator('.canvas');
const boxes = (page: PwPage) => canvas(page).locator('.box');
const boxById = (page: PwPage, id: string) => canvas(page).locator(`.box[data-id="${id}"]`);

// ---- What the pages hold ----

const para = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const codeNode = (text: string, language: LanguageId, languageSource: 'auto' | 'user') => ({
  type: 'code_block',
  attrs: { language, languageSource, lineNumbers: null },
  ...(text ? { content: [{ type: 'text', text }] } : {}),
});
const doc = (...content: unknown[]): DocJSON => ({ type: 'doc', content });

/** A few lines of each language, repeated (numbered) to `lines` lines: indentation, tabs in Go, long-ish lines. */
const SNIPPETS: Array<[LanguageId, (i: number) => string[]]> = [
  ['shell', (i) => [`kubectl -n demo-${i} get pods -o wide --sort-by=.status.startTime`, `aws eks describe-cluster --name demo-${i} --query 'cluster.identity.oidc.issuer' --output text`, `for ns in $(kubectl get ns -o name); do echo "$ns"; done`, '']],
  ['yaml', (i) => [`- name: worker-${i}`, '  image: registry.local/worker:1.4.2', '  resources:', `    limits: { cpu: "${i % 4}00m", memory: 256Mi }`, '  env:', `    - { name: SHARD, value: "${i}" }`]],
  ['python', (i) => [`def handler_${i}(event, context):`, '    records = event.get("Records", [])', '    for record in records:', `        if record["eventName"] == "INSERT" and record.get("shard") == ${i}:`, '            process(record["dynamodb"]["NewImage"])', '    return {"ok": True}', '']],
  ['go', (i) => [`func shard${i}(ctx context.Context, in <-chan Event) error {`, '\tfor {', '\t\tselect {', '\t\tcase <-ctx.Done():', '\t\t\treturn ctx.Err()', `\t\tcase e := <-in:`, `\t\t\tlog.Printf("shard %d: %v", ${i}, e)`, '\t\t}', '\t}', '}']],
  ['typescript', (i) => [`export async function load${i}(api: Api, id: string): Promise<Page | null> {`, '  const page = await api.get<Page>(`/api/pages/${id}`);', `  if (!page || page.version < ${i}) return null;`, '  return { ...page, title: page.title.trim() };', '}', '']],
  ['json', (i) => ['{', `  "name": "service-${i}",`, '  "replicas": 3,', `  "ports": [{ "containerPort": ${8000 + i}, "protocol": "TCP" }],`, '  "labels": { "team": "platform", "tier": "backend" }', '},']],
  ['hcl', (i) => [`resource "aws_iam_role" "worker_${i}" {`, `  name               = "worker-${i}"`, '  assume_role_policy = data.aws_iam_policy_document.trust.json', '  tags = {', `    Shard = "${i}"`, '  }', '}', '']],
  ['sql', (i) => [`SELECT p.id, p.title, count(b.id) AS boxes`, 'FROM page p', '  LEFT JOIN box b ON b.page_id = p.id', `WHERE p.section_id = 'sec-${i}' AND p.deleted_at IS NULL`, 'GROUP BY p.id', 'ORDER BY boxes DESC;', '']],
  ['dockerfile', (i) => ['FROM node:22-alpine AS build', 'WORKDIR /app', 'COPY package*.json ./', 'RUN npm ci --omit=dev', `ENV SHARD=${i}`, 'COPY . .', 'CMD ["node", "server/dist/main.js"]', '']],
  ['javascript', (i) => [`const worker${i} = new Worker(new URL('./detect.worker.ts', import.meta.url), { type: 'module' });`, `worker${i}.onmessage = ({ data }) => {`, '  if (data.confidence >= 0.5) show(data.id);', '};', '']],
];

function codeText(n: number, lines: number): { language: LanguageId; text: string } {
  const [language, make] = SNIPPETS[n % SNIPPETS.length];
  const out: string[] = [];
  for (let i = 0; out.length < lines; i++) out.push(...make(n * 10 + i));
  return { language, text: out.slice(0, lines).join('\n') };
}

/** A page in the first-run section; its address. */
async function newPage(api: Api, title: string) {
  const section = (await api.bootstrap()).sections[0];
  const page = await api.post<Page>('/api/pages', { sectionId: section.id, title });
  return { page, path: `/n/${section.notebookId}/s/${section.id}/p/${page.id}` };
}

/**
 * The 50-box page: ten rounds of a text box, three code blocks of 40 lines
 * and the welcome diagram, one under another as a long page is written.
 */
async function seedFiftyBoxes(api: Api) {
  const { page, path } = await newPage(api, 'Fifty boxes');
  const add = async (y: number, content: DocJSON, z: number) => {
    const box = await api.post<Box>('/api/boxes', { id: ulid(), pageId: page.id, x: 40, y, width: null, z, doc: content });
    return box.id;
  };
  const text: string[] = [];
  let y = 16;
  let z = 0;
  let code = 0;
  for (let round = 0; round < 10; round++) {
    text.push(await add(y, doc(para(`Round ${round + 1}: notes on the shard rollout`), para('Each block below is what ran, in order; the diagram shows the flow.')), z++));
    y += 120;
    for (let k = 0; k < 3; k++, code++) {
      const { language, text: src } = codeText(code, 40);
      await add(y, doc(codeNode(src, language, code % 2 ? 'user' : 'auto')), z++);
      y += 40 * 20 + 96;
    }
    const diagram = await api.post<DiagramMeta>('/api/diagrams', { id: ulid(), xml: WELCOME_XML, svg: WELCOME_SVG });
    await add(y, doc({ type: 'diagram', attrs: { diagramId: diagram.id, displayWidth: null } }), z++);
    y += 160;
  }
  const content = await api.get<PageContent>(`/api/pages/${page.id}/content`);
  expect(content.boxes).toHaveLength(50);
  return { page, path, text };
}

// ---- Measuring in the page ----

/** The page-ready marks so far: when (ms from the navigation), and their detail. */
const readyMarks = (page: PwPage) =>
  page.evaluate((name) => performance.getEntriesByName(name, 'mark').map((m) => ({ at: m.startTime, ...((m as PerformanceMark).detail as { pageId: string; boxes: number }) })), PAGE_READY);

/**
 * Start collecting Event Timing entries of key presses from now on (16 ms is
 * the least the browser reports; one pressed before, reported late, isn't counted).
 */
const watchKeys = (page: PwPage) =>
  page.evaluate(() => {
    const w = window as unknown as { __keys: Array<{ id: number; d: number }>; __keyObs: PerformanceObserver; __keysFrom: number };
    w.__keys = [];
    w.__keysFrom = performance.now();
    w.__keyObs = new PerformanceObserver((list) => {
      for (const e of list.getEntries() as Array<PerformanceEventTiming & { interactionId?: number }>) {
        if (e.interactionId && /^key/.test(e.name) && e.startTime >= w.__keysFrom) w.__keys.push({ id: e.interactionId, d: e.duration });
      }
    });
    w.__keyObs.observe({ type: 'event', durationThreshold: 16 } as PerformanceObserverInit);
  });

/** Stop collecting (after the last paint, when the browser reports); each key press's longest event, in ms. */
async function keyDurations(page: PwPage): Promise<number[]> {
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 150)))));
  return page.evaluate(() => {
    const w = window as unknown as { __keys: Array<{ id: number; d: number }>; __keyObs: PerformanceObserver; __keysFrom: number };
    for (const e of w.__keyObs.takeRecords() as Array<PerformanceEventTiming & { interactionId?: number }>) {
      if (e.interactionId && /^key/.test(e.name) && e.startTime >= w.__keysFrom) w.__keys.push({ id: e.interactionId, d: e.duration });
    }
    w.__keyObs.disconnect();
    const byInteraction = new Map<number, number>();
    for (const { id, d } of w.__keys) byInteraction.set(id, Math.max(byInteraction.get(id) ?? 0, d));
    return [...byInteraction.values()];
  });
}

/**
 * The p95 of `presses` key presses' Event Timing durations. A press the
 * browser didn't report took less than 16 ms: it counts as 16.
 */
function p95(reported: number[], presses: number): number {
  const all = [...reported, ...Array(Math.max(0, presses - reported.length)).fill(16)].sort((a, b) => a - b);
  return all[Math.ceil(0.95 * all.length) - 1];
}

/** Event Timing works here: a key press made slow on purpose (60 ms in its handler) is reported as at least that. */
async function checkEventTiming(page: PwPage) {
  expect(await page.evaluate(() => PerformanceObserver.supportedEntryTypes.includes('event'))).toBe(true);
  await watchKeys(page);
  await page.evaluate(() => {
    const slow = (e: KeyboardEvent) => {
      if (e.key !== 'Shift') return;
      const until = performance.now() + 60;
      while (performance.now() < until);
    };
    window.addEventListener('keydown', slow, { capture: true, once: true });
  });
  await page.keyboard.press('Shift');
  const seen = await keyDurations(page);
  expect(Math.max(0, ...seen), 'Event Timing reports a slow key press').toBeGreaterThanOrEqual(56);
}

/** Type `text` one key at a time (as a person types, a little apart); the p95 duration. */
async function typingP95(page: PwPage, text: string): Promise<{ p95: number; slowest: number; reported: number }> {
  await watchKeys(page);
  for (const ch of text) {
    await page.keyboard.type(ch);
    await page.waitForTimeout(15);
  }
  const reported = await keyDurations(page);
  return { p95: p95(reported, text.length), slowest: Math.max(0, ...reported), reported: reported.length };
}

/** Start collecting long tasks; checks first that a 250 ms task is reported as one. */
async function watchLongTasks(page: PwPage) {
  expect(await page.evaluate(() => PerformanceObserver.supportedEntryTypes.includes('longtask'))).toBe(true);
  await page.evaluate(() => {
    const w = window as unknown as { __long: number[]; __longObs: PerformanceObserver };
    w.__long = [];
    w.__longObs = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) w.__long.push(e.duration);
    });
    w.__longObs.observe({ type: 'longtask' });
  });
  await page.evaluate(() => new Promise<void>((done) => setTimeout(() => {
    const until = performance.now() + 250;
    while (performance.now() < until);
    done();
  })));
  await expect.poll(() => page.evaluate(() => (window as unknown as { __long: number[] }).__long.length), { message: 'a long task is reported' }).toBe(1);
  await page.evaluate(() => ((window as unknown as { __long: number[] }).__long.length = 0));
}

const longTasks = (page: PwPage) =>
  page.evaluate(() => {
    const w = window as unknown as { __long: number[]; __longObs: PerformanceObserver };
    for (const e of w.__longObs.takeRecords()) w.__long.push(e.duration);
    w.__longObs.disconnect();
    return w.__long;
  });

/** Report a measurement: on the console and with the test's results. */
async function report(info: TestInfo, name: string, values: Record<string, number | string>) {
  const line = `${name}: ${Object.entries(values).map(([k, v]) => `${k} ${typeof v === 'number' ? Math.round(v) : v}`).join(', ')}`;
  console.log(`[perf] ${line}`);
  await info.attach(name, { body: JSON.stringify(values, null, 2), contentType: 'application/json' });
}

/** The caret at the end of a box's text. */
async function caretAtEnd(editor: Locator) {
  await editor.click();
  await editor.page().keyboard.press('ControlOrMeta+End');
}

// ---- The tests ----

test.use({ trace: 'off' });

test('50-box page', async ({ page, api }, info) => {
  test.setTimeout(120_000);
  const { page: made, path, text } = await seedFiftyBoxes(api);

  // Loading the app at the page's address: from the navigation to page-ready
  await openApp(page, path);
  await expect.poll(() => readyMarks(page)).toHaveLength(1);
  const [load] = await readyMarks(page);
  expect(load).toMatchObject({ pageId: made.id, boxes: 50 });
  await expect(boxes(page)).toHaveCount(50);
  // A code block out of view is still its placeholder: mounted, not yet an editor
  await expect(canvas(page).locator('.code-block').last().locator('.cm-editor')).toHaveCount(0);

  // Opening it from the page list: from the press to page-ready
  const tree = page.getByRole('tree', { name: 'Pages' });
  await tree.getByRole('treeitem', { name: 'Welcome to Daedalus', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Welcome to Daedalus');
  await page.evaluate(() => {
    performance.clearMarks();
    addEventListener('pointerdown', () => performance.mark('daedalus:test-press'), { capture: true, once: true });
  });
  await tree.getByRole('treeitem', { name: 'Fifty boxes', exact: true }).click();
  await expect.poll(() => readyMarks(page)).toHaveLength(1);
  const [open] = await readyMarks(page);
  expect(open).toMatchObject({ pageId: made.id, boxes: 50 });
  const pressed = await page.evaluate(() => performance.getEntriesByName('daedalus:test-press')[0].startTime);
  await expect(boxes(page)).toHaveCount(50);

  // Typing in the first box
  await checkEventTiming(page);
  await caretAtEnd(boxById(page, text[0]).locator('.ProseMirror'));
  const typed = ' and the typing in here stays quick on a long page';
  expect(typed).toHaveLength(50);
  const typing = await typingP95(page, typed);
  expect(typing.reported).toBeLessThanOrEqual(50);
  await expect(boxById(page, text[0])).toContainText(`the diagram shows the flow.${typed}`);

  // Scrolling to the bottom with the wheel, as a person would; code blocks become editors on the way
  await watchLongTasks(page);
  const scroller = page.locator('.sheet-scroll');
  const box = (await scroller.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const atBottom = () => scroller.evaluate((el) => el.scrollTop + el.clientHeight >= el.scrollHeight - 1);
  for (let i = 0; i < 400 && !(await atBottom()); i++) {
    await page.mouse.wheel(0, 300);
    await page.waitForTimeout(16);
  }
  expect(await atBottom()).toBe(true);
  // The last code block is an editor now; whatever it set off has run
  await expect(canvas(page).locator('.code-block').last().locator('.cm-editor')).toHaveCount(1);
  await page.evaluate(() => new Promise((done) => setTimeout(done, 500)));
  const long = await longTasks(page);

  await report(info, '50-box page', {
    'load to page-ready ms': load.at,
    'list press to page-ready ms': open.at - pressed,
    'typing p95 ms': typing.p95,
    'typing slowest ms': typing.slowest,
    'key presses over 16 ms': typing.reported,
    'long tasks while scrolling': long.length,
    'longest task ms': Math.max(0, ...long),
  });
  expect(load.at, 'load to page-ready').toBeLessThanOrEqual(OPEN_BUDGET_MS);
  expect(open.at - pressed, 'press in the page list to page-ready').toBeLessThanOrEqual(OPEN_BUDGET_MS);
  expect(typing.p95, 'typing p95 (Event Timing)').toBeLessThanOrEqual(TYPING_P95_MS);
  expect(Math.max(0, ...long), 'longest task while scrolling').toBeLessThanOrEqual(LONG_TASK_MS);
});

test.describe('20k-line paste', () => {
  test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

  /** A 20,000-line service log: tabs, trailing spaces, Unicode, a long line now and then, CRLF line ends here and there. */
  function bigLog(): string {
    const levels = ['INFO', 'DEBUG', 'WARN', 'ERROR'];
    const lines: string[] = [];
    for (let i = 0; i < 20_000; i++) {
      const t = new Date(Date.UTC(2026, 11, 19, 8, 0, 0) + i * 37).toISOString();
      let line = `${t} ${levels[i % 4]}\t[worker-${i % 8}] req=${(i * 2654435761) % 4294967296} path=/api/boxes/${i}/doc status=${i % 13 ? 200 : 409} took=${i % 97}ms`;
      if (i % 50 === 0) line += '   ';
      if (i % 333 === 0) line += ` détail: ключ ✓ ${'x'.repeat(400)}`;
      lines.push(line);
    }
    return lines.map((l, i) => (i % 10 === 0 ? `${l}\r\n` : `${l}\n`)).join('').slice(0, -1);
  }

  test('20k-line paste', async ({ page, api }, info) => {
    test.setTimeout(120_000);
    const log = bigLog();
    const expected = log.replace(/\r\n?/g, '\n');
    expect(expected.split('\n')).toHaveLength(20_000);

    const { page: made, path } = await newPage(api, 'Big paste');
    const box = await api.post<Box>('/api/boxes', {
      id: ulid(),
      pageId: made.id,
      x: 40,
      y: 16,
      width: null,
      z: 0,
      doc: doc(para('The log from last night:'), codeNode('', 'plain', 'auto')),
    });
    await openApp(page, path);
    await expect(boxes(page)).toHaveCount(1);
    const block = boxById(page, box.id).locator('.code-block');
    await block.locator('pre, .cm-content').first().click();
    await expect(block.locator('.cm-content')).toBeFocused();

    const storedText = async () => {
      const [stored] = (await api.get<PageContent>(`/api/pages/${made.id}/content`)).boxes;
      const code = (stored.doc.content ?? []).find((n) => (n as { type: string }).type === 'code_block') as { content?: Array<{ text: string }> };
      return code.content?.map((c) => c.text).join('') ?? '';
    };

    // On the clipboard as another app would put it, then Ctrl+V; from the key press to the server's answer to the save
    await page.evaluate(async (text) => navigator.clipboard.writeText(text), log);
    const saved = page.waitForResponse(
      (r) => r.url().endsWith(`/api/boxes/${box.id}/doc`) && r.request().method() === 'PUT' && r.ok() && (r.request().postData()?.length ?? 0) > 1_000_000,
      { timeout: 30_000 }
    );
    const started = Date.now();
    await page.keyboard.press('ControlOrMeta+V');
    await saved;
    const pastedAndSaved = Date.now() - started;
    // Byte for byte on the server (line ends made LF); the block shows it
    const stored = await storedText();
    expect(stored.length).toBe(expected.length);
    expect(stored === expected, 'the stored text is the pasted text').toBe(true);
    await expect(block.locator('.cm-content')).toContainText('path=/api/boxes/19999/doc');

    // Typing at the end of the block afterwards
    await checkEventTiming(page);
    await block.locator('.cm-content').focus();
    await page.keyboard.press('ControlOrMeta+End');
    const typed = '\n# typed after the paste, still as fast as before';
    const typing = await typingP95(page, typed);
    await expect.poll(storedText, { timeout: 10_000 }).toBe(expected + typed);

    // The page opened again, its block's 20,000 lines shown as the placeholder first
    await page.reload();
    await expect.poll(() => readyMarks(page), { timeout: 60_000 }).toHaveLength(1);
    const [reopened] = await readyMarks(page);
    expect(reopened).toMatchObject({ pageId: made.id, boxes: 1 });
    // Its first lines show (CodeMirror draws only the lines in view)
    await expect(block).toContainText('[worker-0] req=0 path=/api/boxes/0/doc status=409');

    await report(info, '20k-line paste', {
      'bytes': expected.length,
      'paste to saved ms': pastedAndSaved,
      'typing after p95 ms': typing.p95,
      'typing after slowest ms': typing.slowest,
      'key presses over 16 ms': typing.reported,
      'reload to page-ready ms': reopened.at,
    });
    expect(pastedAndSaved, 'paste to saved').toBeLessThanOrEqual(PASTE_BUDGET_MS);
    expect(typing.p95, 'typing p95 after the paste (Event Timing)').toBeLessThanOrEqual(TYPING_P95_MS);
    expect(reopened.at, 'reload to page-ready, within the paste’s own budget').toBeLessThanOrEqual(PASTE_BUDGET_MS);
  });
});
