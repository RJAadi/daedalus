/**
 * The diagram editor's writes, with draw.io played by the test: messages go
 * in as the editor's window would send them, what the app posts back is
 * read off that window, and the API is a set of mocks.
 */

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/svelte';
import { tick } from 'svelte';
import type { DiagramFull, DiagramMeta } from '@daedalus/shared';
import { ApiError } from '../src/lib/api.ts';
import { readLocalDraft } from '../src/diagram/localDraft.ts';
import { formatDayTime } from '../src/lib/dates.ts';
import { confirms } from '../src/ui/confirm.svelte.ts';

const diagrams = vi.hoisted(() => ({
  get: vi.fn(),
  create: vi.fn(),
  save: vi.fn(),
  saveDraft: vi.fn(),
  dropDraft: vi.fn(),
}));

vi.mock('../src/lib/api.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/api.ts')>();
  return { ...actual, api: { ...actual.api, diagrams: { ...actual.api.diagrams, ...diagrams } } };
});

import DiagramEditor from '../src/diagram/DiagramEditor.svelte';

const XML = '<mxfile><diagram id="p" name="Page-1"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/></root></mxGraphModel></diagram></mxfile>';
const withLabel = (label: string) => XML.replace('</root>', `<mxCell id="2" value="${label}" vertex="1" parent="1"/></root>`);
const SVG_URI = `data:image/svg+xml;base64,${btoa('<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>')}`;
const PAGE = '01JPAGE0000000000000000000';

const meta = (id: string, version: number): DiagramMeta => ({
  id,
  version,
  hasDraft: false,
  createdAt: '2026-12-19T00:00:00.000Z',
  updatedAt: `2026-12-19T00:00:0${version}.000Z`,
});
/** A diagram at `version`; a draft is based on that version unless `draftBase` says otherwise. */
const full = (id: string, version: number, draftXml: string | null = null, draftBase = version): DiagramFull => ({
  ...meta(id, version),
  hasDraft: draftXml !== null,
  xml: XML,
  draftXml,
  draftBaseVersion: draftXml === null ? null : draftBase,
});

beforeAll(() => {
  Element.prototype.animate = vi.fn(() => ({ finished: Promise.resolve(), cancel() {} }) as unknown as Animation);
});

afterEach(() => {
  vi.useRealTimers();
  for (const fn of Object.values(diagrams)) fn.mockReset();
  localStorage.clear();
  document.body.innerHTML = '';
});

/** Settle the editor's queued writes (each a few awaits deep). */
async function settle() {
  for (let i = 0; i < 20; i++) await Promise.resolve();
  await tick();
}

/** The editor open on `id` (null: a new diagram), with draw.io started in its frame (once `answer` is given to the Restore question). */
async function open(
  props: { id: string | null; local?: { pageId: string; target: { kind: 'point'; x: number; y: number } } },
  { answer }: { answer?: 'Restore' | 'Discard' } = {}
) {
  const on = { oninsert: vi.fn(), onconflict: vi.fn(), onsaved: vi.fn(), onclose: vi.fn() };
  render(DiagramEditor, { props: { mode: 'light', ...on, ...props } });
  if (answer) {
    const button = await vi.waitFor(() => {
      const found = Array.from(document.querySelectorAll<HTMLButtonElement>('.de-state button')).find(
        (b) => b.textContent?.trim() === answer
      );
      expect(found).toBeDefined();
      return found!;
    });
    button.click();
  }
  await vi.waitFor(() => expect(document.querySelector('iframe')).not.toBeNull());
  const win = document.querySelector('iframe')!.contentWindow!;
  const posted: Array<Record<string, unknown>> = [];
  vi.spyOn(win, 'postMessage').mockImplementation((m: unknown) => void posted.push(JSON.parse(m as string) as Record<string, unknown>));
  const send = async (msg: Record<string, unknown>) => {
    window.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(msg), source: win, origin: location.origin }));
    await settle();
  };
  await send({ event: 'configure' });
  await send({ event: 'init' });
  await send({ event: 'load' });
  /** draw.io's Save: the app asks for the SVG, draw.io answers. */
  const save = async (xml: string, exit = false) => {
    await send({ event: 'save', xml, exit });
    const ask = posted.findLast((m) => m.action === 'export');
    await send({ event: 'export', format: 'svg', data: SVG_URI, xml, message: ask });
  };
  const status = () => posted.filter((m) => m.action === 'status').at(-1);
  return { ...on, posted, send, save, status };
}

describe('a diagram that can’t be opened', () => {
  it('deleted (404): says so, with only Close, focused', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    diagrams.get.mockRejectedValue(new ApiError(404, { error: 'not_found' }));
    const on = { oninsert: vi.fn(), onconflict: vi.fn(), onsaved: vi.fn(), onclose: vi.fn() };
    render(DiagramEditor, { props: { mode: 'light', id: 'D1', ...on } });
    const alert = await vi.waitFor(() => {
      const found = document.querySelector<HTMLElement>('.de-state[role="alert"]');
      expect(found).not.toBeNull();
      return found!;
    });
    expect(alert.querySelector('p')?.textContent).toBe('This diagram was deleted.');
    const buttons = Array.from(alert.querySelectorAll('button')).map((b) => b.textContent?.trim());
    expect(buttons).toEqual(['Close']);
    await tick();
    expect(document.activeElement?.textContent?.trim()).toBe('Close');
    expect(document.querySelector('iframe')).toBeNull();
  });

  it('not loaded for another reason (the server unreachable): says the diagram didn’t load, with Close and Retry', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    diagrams.get.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue(full('D1', 1));
    const on = { oninsert: vi.fn(), onconflict: vi.fn(), onsaved: vi.fn(), onclose: vi.fn() };
    render(DiagramEditor, { props: { mode: 'light', id: 'D1', ...on } });
    const alert = await vi.waitFor(() => {
      const found = document.querySelector<HTMLElement>('.de-state[role="alert"]');
      expect(found).not.toBeNull();
      return found!;
    });
    expect(alert.querySelector('p')?.textContent).toBe('Couldn’t load the diagram.');
    const buttons = Array.from(alert.querySelectorAll('button'));
    expect(buttons.map((b) => b.textContent?.trim())).toEqual(['Close', 'Retry']);
    buttons[1].click();
    await vi.waitFor(() => expect(document.querySelector('iframe')).not.toBeNull());
    expect(diagrams.get).toHaveBeenCalledTimes(2);
  });
});

describe('leaving while a save is being written', () => {
  it('Exit with nothing changed since the save: no question; it closes once the save is written', async () => {
    let written!: (meta: DiagramMeta) => void;
    diagrams.get.mockResolvedValue(full('D1', 1));
    diagrams.save.mockImplementation(() => new Promise<DiagramMeta>((resolve) => (written = resolve)));
    const e = await open({ id: 'D1' });
    await e.send({ event: 'autosave', xml: withLabel('Edited') });
    await e.save(withLabel('Edited'));
    expect(diagrams.save).toHaveBeenCalledTimes(1);
    await e.send({ event: 'exit', modified: false });
    expect(confirms.current).toBeNull();
    expect(e.onclose).not.toHaveBeenCalled();
    written(meta('D1', 2));
    await settle();
    expect(e.onclose).toHaveBeenCalledTimes(1);
  });

  it('Escape the same way; and if the write then fails, it stays open and says so', async () => {
    let failed!: (error: unknown) => void;
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    diagrams.get.mockResolvedValue(full('D1', 1));
    diagrams.save.mockImplementation(() => new Promise<DiagramMeta>((_, reject) => (failed = reject)));
    diagrams.saveDraft.mockResolvedValue(meta('D1', 1));
    const e = await open({ id: 'D1' });
    await e.send({ event: 'autosave', xml: withLabel('Edited') });
    await e.save(withLabel('Edited'));
    document.querySelector<HTMLElement>('.dialog-box')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();
    expect(confirms.current).toBeNull();
    expect(e.onclose).not.toHaveBeenCalled();
    failed(new ApiError(503, { error: 'unavailable' }));
    await settle();
    expect(e.onclose).not.toHaveBeenCalled();
    expect(document.querySelector('.de-notice')?.textContent).toContain('Couldn’t save the diagram. Try again.');
  });
});

describe('the diagram editor’s saves', () => {
  it('a save over a newer version: the copy is made, and the original’s draft from here goes', async () => {
    diagrams.get.mockResolvedValue(full('D1', 1, XML));
    diagrams.save.mockRejectedValue(new ApiError(409, { error: 'stale' }));
    diagrams.create.mockResolvedValue(meta('C1', 1));
    diagrams.dropDraft.mockResolvedValue(meta('D1', 2));
    const e = await open({ id: 'D1' });
    await e.save(withLabel('Edited here'));
    expect(diagrams.create).toHaveBeenCalledWith(expect.objectContaining({ xml: withLabel('Edited here') }));
    expect(e.onconflict).toHaveBeenCalledWith('D1', meta('C1', 1));
    // Its content lives in the copy now: offered again on the original, a Restore would put it over the newer version
    expect(diagrams.dropDraft).toHaveBeenCalledWith('D1');
  });

  it('a draft written here, then a save over a newer version: that draft goes too', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    diagrams.get.mockResolvedValue(full('D1', 1));
    diagrams.saveDraft.mockResolvedValue(meta('D1', 1));
    diagrams.save.mockRejectedValue(new ApiError(409, { error: 'stale' }));
    diagrams.create.mockResolvedValue(meta('C1', 1));
    diagrams.dropDraft.mockResolvedValue(meta('D1', 2));
    const e = await open({ id: 'D1' });
    await e.send({ event: 'autosave', xml: withLabel('Draft') });
    vi.advanceTimersByTime(2_500);
    await settle();
    expect(diagrams.saveDraft).toHaveBeenCalledWith('D1', { xml: withLabel('Draft'), baseVersion: 1 });
    await e.save(withLabel('Edited here'));
    expect(diagrams.dropDraft).toHaveBeenCalledWith('D1');
  });

  it('a restored draft goes on from the version it was based on: a save over a newer one makes a copy', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    // Written at version 1; version 2 was saved elsewhere after it
    diagrams.get.mockResolvedValue(full('D1', 2, withLabel('Old draft'), 1));
    diagrams.saveDraft.mockResolvedValue(meta('D1', 2));
    diagrams.save.mockRejectedValue(new ApiError(409, { error: 'stale' }));
    diagrams.create.mockResolvedValue(meta('C1', 1));
    diagrams.dropDraft.mockResolvedValue(meta('D1', 2));
    const e = await open({ id: 'D1' }, { answer: 'Restore' });
    expect(e.posted.find((m) => m.action === 'load')).toMatchObject({ xml: withLabel('Old draft') });

    await e.send({ event: 'autosave', xml: withLabel('Old draft, more') });
    vi.advanceTimersByTime(2_500);
    await settle();
    expect(diagrams.saveDraft).toHaveBeenCalledWith('D1', { xml: withLabel('Old draft, more'), baseVersion: 1 });

    await e.save(withLabel('Old draft, more'));
    expect(diagrams.save).toHaveBeenCalledWith('D1', { xml: withLabel('Old draft, more'), svg: expect.stringContaining('<svg'), version: 1 });
    expect(diagrams.create).toHaveBeenCalledWith(expect.objectContaining({ xml: withLabel('Old draft, more') }));
    expect(e.onconflict).toHaveBeenCalledWith('D1', meta('C1', 1));
  });

  it('a discarded draft: the saved diagram opens at its own version', async () => {
    diagrams.get.mockResolvedValue(full('D1', 2, withLabel('Old draft'), 1));
    diagrams.dropDraft.mockResolvedValue(meta('D1', 2));
    diagrams.save.mockResolvedValue(meta('D1', 3));
    const e = await open({ id: 'D1' }, { answer: 'Discard' });
    expect(e.posted.find((m) => m.action === 'load')).toMatchObject({ xml: XML });
    await e.save(withLabel('Fresh'));
    expect(diagrams.dropDraft).toHaveBeenCalledWith('D1');
    expect(diagrams.save).toHaveBeenCalledWith('D1', { xml: withLabel('Fresh'), svg: expect.stringContaining('<svg'), version: 2 });
  });

  it('a draft goes with the version the editor works from, a save’s new one once it lands', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    diagrams.get.mockResolvedValue(full('D1', 1));
    diagrams.saveDraft.mockResolvedValue(meta('D1', 1));
    let land!: (m: DiagramMeta) => void;
    diagrams.save.mockImplementation(() => new Promise<DiagramMeta>((resolve) => (land = resolve)));
    const e = await open({ id: 'D1' });
    await e.save(withLabel('Saved'));
    // Edited while that save is on its way: the draft waits for it, and is based on what it made
    await e.send({ event: 'autosave', xml: withLabel('Saved, then more') });
    vi.advanceTimersByTime(2_500);
    await settle();
    expect(diagrams.saveDraft).not.toHaveBeenCalled();
    land(meta('D1', 2));
    await settle();
    expect(diagrams.saveDraft).toHaveBeenCalledWith('D1', { xml: withLabel('Saved, then more'), baseVersion: 2 });
  });

  it('a save that fails: what it held becomes the draft, and draw.io says the changes are unsaved', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    diagrams.get.mockResolvedValue(full('D1', 1));
    diagrams.save.mockRejectedValue(new ApiError(500, { error: 'internal' }));
    diagrams.saveDraft.mockResolvedValue(meta('D1', 1));
    const e = await open({ id: 'D1' });
    await e.save(withLabel('Not saved'));
    expect(diagrams.saveDraft).toHaveBeenCalledWith('D1', { xml: withLabel('Not saved'), baseVersion: 1 });
    expect(e.status()).toEqual({ action: 'status', messageKey: 'unsavedChanges', modified: false });
    expect(document.querySelector('.de-notice')?.textContent).toContain('Couldn’t save the diagram. Try again.');
  });

  it('a save refused for a lapsed session: draw.io doesn’t stay on “Saving”, and the draft keeps it', async () => {
    diagrams.get.mockResolvedValue(full('D1', 1));
    diagrams.save.mockRejectedValue(new ApiError(401, { error: 'unauthorized' }));
    diagrams.saveDraft.mockRejectedValue(new ApiError(401, { error: 'unauthorized' }));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const e = await open({ id: 'D1' });
    await e.save(withLabel('Not saved'));
    expect(e.status()).toEqual({ action: 'status', messageKey: 'unsavedChanges', modified: false });
    expect(diagrams.saveDraft).toHaveBeenCalledWith('D1', { xml: withLabel('Not saved'), baseVersion: 1 });
  });

  it('a new diagram’s first save: kept in this browser before it goes, and still there when it fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const local = { pageId: PAGE, target: { kind: 'point' as const, x: 40, y: 40 } };
    let keptAsItWent: string | undefined;
    diagrams.create.mockImplementation(() => {
      keptAsItWent = readLocalDraft(PAGE)?.xml;
      return Promise.reject(new TypeError('Failed to fetch'));
    });
    const e = await open({ id: null, local });
    await e.save(withLabel('New and unsaved'));
    expect(keptAsItWent).toBe(withLabel('New and unsaved'));
    expect(readLocalDraft(PAGE)?.xml).toBe(withLabel('New and unsaved'));
    expect(e.status()).toEqual({ action: 'status', messageKey: 'unsavedChanges', modified: false });
    expect(e.oninsert).not.toHaveBeenCalled();
  });

  it('a retried first save: what the server kept from the first try is replaced by this one', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    // The first try's answer is lost (it was made); the retry gets back that first diagram, whatever it sent
    diagrams.create.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce(meta('N1', 1));
    diagrams.save.mockResolvedValue(meta('N1', 2));
    const e = await open({ id: null });
    await e.save(withLabel('First'));
    await e.save(withLabel('Second'));
    const [first, second] = diagrams.create.mock.calls.map(([body]) => (body as { id: string }).id);
    expect(second).toBe(first);
    expect(diagrams.save).toHaveBeenCalledWith(first, { xml: withLabel('Second'), svg: expect.stringContaining('<svg'), version: 1 });
    expect(e.oninsert).toHaveBeenCalledWith(meta('N1', 2));
    expect(e.onsaved).toHaveBeenLastCalledWith(meta('N1', 2));
  });

  it('a first save that is no retry is just made', async () => {
    diagrams.create.mockResolvedValue(meta('N1', 1));
    const e = await open({ id: null });
    await e.save(withLabel('Only'));
    expect(diagrams.create).toHaveBeenCalledTimes(1);
    expect(diagrams.save).not.toHaveBeenCalled();
    expect(e.oninsert).toHaveBeenCalledWith(meta('N1', 1));
  });
});

describe('the Restore question', () => {
  /** The question once it is up: its text, its picture, its buttons in order. */
  async function question() {
    const box = await vi.waitFor(() => {
      const found = document.querySelector<HTMLElement>('[role="alertdialog"]');
      expect(found).not.toBeNull();
      return found!;
    });
    await tick();
    return {
      box,
      text: box.textContent?.replace(/\s+/g, ' ').trim() ?? '',
      img: box.querySelector('img'),
      buttons: Array.from(box.querySelectorAll('button')).map((b) => b.textContent?.trim()),
    };
  }

  it('shows the diagram’s last saved version and its time, says what Discard keeps, and puts Restore first', async () => {
    diagrams.get.mockResolvedValue(full('D1', 3, withLabel('Draft')));
    render(DiagramEditor, { props: { id: 'D1', mode: 'light', oninsert: vi.fn(), onconflict: vi.fn(), onsaved: vi.fn(), onclose: vi.fn() } });
    const q = await question();
    const saved = full('D1', 3);
    expect(q.img?.getAttribute('src')).toBe(`/api/diagrams/D1/preview.svg?v=3-${Date.parse(saved.updatedAt)}`);
    expect(q.text).toContain(`Last saved ${formatDayTime(saved.updatedAt)}`);
    expect(q.text).toContain('Restore unsaved diagram changes?');
    expect(q.text).toContain('Discard keeps the last saved version.');
    expect(q.buttons).toEqual(['Restore', 'Discard']);
    await vi.waitFor(() => expect(document.activeElement?.textContent?.trim()).toBe('Restore'));
  });

  it('for a diagram never saved: when its changes are from, and that Discard leaves nothing', async () => {
    const savedAt = Date.parse('2026-12-19T09:41:00.000Z');
    const draft = { id: '01JDRAFT000000000000000000', xml: withLabel('New'), target: { kind: 'point' as const, x: 8, y: 8 }, savedAt };
    render(DiagramEditor, {
      props: {
        id: null,
        mode: 'light',
        local: { pageId: PAGE, target: draft.target, draft },
        oninsert: vi.fn(),
        onconflict: vi.fn(),
        onsaved: vi.fn(),
        onclose: vi.fn(),
      },
    });
    const q = await question();
    expect(q.img).toBeNull();
    expect(q.text).toContain(`Changes from ${formatDayTime(new Date(savedAt).toISOString())}.`);
    expect(q.text).toContain('This diagram was never saved: Discard removes it.');
    expect(q.buttons).toEqual(['Restore', 'Discard']);
  });
});
