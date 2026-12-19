import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/svelte';
import type { SearchHit } from '@daedalus/shared';
import { api, ApiError } from '../src/lib/api.ts';
import { app } from '../src/lib/state.svelte.ts';
import SearchOverlay from '../src/search/SearchOverlay.svelte';
import { openHit, snippetParts } from '../src/search/jump.ts';
import { bootstrap, notebook, page, section } from './fixtures/tree.ts';

vi.mock('../src/search/jump.ts', async (original) => ({
  ...(await original<typeof import('../src/search/jump.ts')>()),
  openHit: vi.fn(),
  openPage: vi.fn(),
}));

const HIT: SearchHit = { pageId: 'p1', boxId: 'b1', kind: 'text', title: 'Runbook', path: ['Work', 'Ops'], snippet: 'the \u0002needle\u0003 here' };

/** A search answer that comes when the test says. */
function later() {
  let answer!: (hits: SearchHit[]) => void;
  const promise = new Promise<SearchHit[]>((resolve) => (answer = resolve));
  return { promise, answer };
}

beforeEach(() => {
  vi.useFakeTimers();
  // The tree the results' pages are in (p1, p2 and p3 in Work › Ops)
  app.load(bootstrap({ notebooks: [notebook('nb')], sections: [section('sec', 'nb')], pages: [page('p1', 'sec'), page('p2', 'sec'), page('p3', 'sec')] }));
});

afterEach(() => {
  app.unload();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.mocked(openHit).mockClear();
  document.body.innerHTML = '';
});

async function typeAndEnter(q: string) {
  const input = document.querySelector<HTMLInputElement>('[role="combobox"]')!;
  input.value = q;
  await fireEvent.input(input);
  // Typing rests: the request goes out, its answer not back yet
  await vi.advanceTimersByTimeAsync(200);
  await fireEvent.keyDown(input, { key: 'Enter' });
  return input;
}

const hit = (over: Partial<SearchHit>): SearchHit => ({ ...HIT, ...over });

describe('snippets', () => {
  const marked = (parts: { text: string; mark: boolean }[]) => parts.map((p) => (p.mark ? `[${p.text}]` : p.text)).join('');

  it('text runs on; code is the line that matched, as written; diagram labels run on with a dot between', () => {
    expect(marked(snippetParts('Find\n the  \u0002issuer\u0003\there'))).toBe('Find the [issuer] here');
    expect(marked(snippetParts('…describe-cluster \\\n\t--query "\u0002oidc\u0003"  \nhttps://x', 'code'))).toBe('  --query "[oidc]"');
    // The line with the most matches
    expect(marked(snippetParts('create-\u0002oidc\u0003 eks \\\n  --\u0002issuer\u0003-uri="https://\u0002oidc\u0003.eks"', 'code'))).toBe(
      '  --[issuer]-uri="https://[oidc].eks"'
    );
    // No match shown (a match elsewhere in the box): its first line
    expect(marked(snippetParts('ls -la\ncd /tmp', 'code'))).toBe('ls -la');
    // A match that runs on to the next line keeps both
    expect(marked(snippetParts('a \u0002b\nc\u0003 d\ne', 'code'))).toBe('a [b c] d');
    expect(marked(snippetParts('Load \u0002balancer\u0003\n Cache   tier \n\nRedis', 'diagram'))).toBe('Load [balancer] · Cache tier · Redis');
  });
});

describe('the search view', () => {
  it('each result says what matched: its icon; code in the code font on its surface; diagram labels named; marks only as text', async () => {
    const hits = [
      hit({ boxId: 'b1', kind: 'text', snippet: 'Every EKS cluster publishes an \u0002OIDC\u0003 document' }),
      hit({ boxId: 'b2', kind: 'code', snippet: 'kubectl get pods\n  --issuer-uri="\u0002https\u0003://<b>x</b>"\nnext' }),
      hit({ boxId: 'b3', kind: 'diagram', snippet: 'Load \u0002balancer\u0003\nCache tier' }),
      hit({ boxId: null, kind: 'title', snippet: '\u0002Runbook\u0003 for EKS' }),
    ];
    vi.spyOn(api, 'search').mockResolvedValue(hits);
    render(SearchOverlay, { props: { canFind: false, onclose: vi.fn(), onfind: vi.fn() } });
    const input = document.querySelector<HTMLInputElement>('[role="combobox"]')!;
    input.value = 'oidc';
    await fireEvent.input(input);
    await vi.advanceTimersByTimeAsync(200);

    const rows = Array.from(document.querySelectorAll('[role="option"]'));
    expect(rows.map((r) => r.querySelector('use')?.getAttribute('href'))).toEqual(['#i-description', '#i-code', '#i-schema', '#i-description']);
    const marks = (el: Element | null) => Array.from(el?.querySelectorAll('mark') ?? []).map((m) => m.textContent);

    expect(rows[0].querySelector('.sv-snippet')?.textContent).toBe('Every EKS cluster publishes an OIDC document');
    expect(marks(rows[0])).toEqual(['OIDC']);

    const code = rows[1].querySelector('code.sv-code');
    expect(code?.textContent).toBe('  --issuer-uri="https://<b>x</b>"');
    expect(marks(code)).toEqual(['https']);
    // What the snippet says is text, never markup
    expect(rows[1].querySelector('b')).toBeNull();
    expect(rows[1].querySelector('.sv-snippet')).toBeNull();

    expect(rows[2].querySelector('.sv-snippet')?.textContent).toBe('Diagram labels: Load balancer · Cache tier');
    expect(marks(rows[2])).toEqual(['balancer']);
    expect(rows[2].querySelector('code')).toBeNull();

    expect(rows[3].querySelector('.sv-title')?.textContent).toBe('Runbook for EKS');
    expect(marks(rows[3])).toEqual(['Runbook']);
  });

  it('Enter before the answer opens the first result once it comes', async () => {
    const pending = later();
    const search = vi.spyOn(api, 'search').mockReturnValue(pending.promise);
    const onclose = vi.fn();
    render(SearchOverlay, { props: { canFind: false, onclose, onfind: vi.fn() } });

    await typeAndEnter('needle');
    expect(search).toHaveBeenCalledTimes(1);
    expect(openHit).not.toHaveBeenCalled();

    pending.answer([HIT]);
    await vi.advanceTimersByTimeAsync(0);
    expect(openHit).toHaveBeenCalledWith(HIT, 'needle');
    expect(onclose).toHaveBeenCalled();
  });

  it('a late answer opens nothing once search was closed (Escape, the back button, a press outside)', async () => {
    // Taken away when it closes, or still there (the app hasn't taken it away yet): nothing opens either way
    for (const removed of [false, true]) {
      for (const how of ['escape', 'back', 'outside'] as const) {
        const label = `${how}${removed ? ', removed' : ''}`;
        const pending = later();
        vi.spyOn(api, 'search').mockReturnValue(pending.promise);
        const onclose = vi.fn();
        const view = render(SearchOverlay, { props: { canFind: false, onclose, onfind: vi.fn() } });

        const input = await typeAndEnter('needle');
        if (how === 'escape') await fireEvent.keyDown(input, { key: 'Escape' });
        else if (how === 'back') await fireEvent.click(document.querySelector('[aria-label="Close search"]')!);
        else await fireEvent.pointerDown(document.body);
        expect(onclose, label).toHaveBeenCalledTimes(1);
        if (removed) view.unmount();

        pending.answer([HIT]);
        await vi.advanceTimersByTimeAsync(0);
        expect(openHit, label).not.toHaveBeenCalled();
        expect(onclose, label).toHaveBeenCalledTimes(1);
        if (!removed) view.unmount();
        document.body.innerHTML = '';
      }
    }
  });
});

describe('nothing found', () => {
  async function typed(q: string) {
    const input = document.querySelector<HTMLInputElement>('[role="combobox"]')!;
    input.value = q;
    await fireEvent.input(input);
    await vi.advanceTimersByTimeAsync(200);
    return input;
  }

  it('says what was searched for, and offers all notebooks while a scope chip narrows it', async () => {
    const answers: Array<(hits: SearchHit[]) => void> = [];
    vi.spyOn(api, 'search').mockImplementation(() => new Promise<SearchHit[]>((resolve) => answers.push(resolve)));
    render(SearchOverlay, { props: { canFind: false, onclose: vi.fn(), onfind: vi.fn() } });
    const note = () => document.querySelector('.sv-empty')?.textContent?.replace(/\s+/g, ' ').trim();

    await typed('  zephyrine  ');
    answers.at(-1)!([]);
    await vi.advanceTimersByTimeAsync(0);
    expect(note()).toBe('No matches for “zephyrine”');
    // While the next query's answer is on its way, the line still names the query it answers
    await typed('zephyrine q');
    expect(note()).toBe('No matches for “zephyrine”');
    answers.at(-1)!([]);
    await vi.advanceTimersByTimeAsync(0);
    expect(note()).toBe('No matches for “zephyrine q”');

    // Narrowed to a section: the way back to everything is offered
    await fireEvent.click(document.querySelector<HTMLElement>('[role="radio"]:last-child')!);
    await vi.advanceTimersByTimeAsync(200);
    answers.at(-1)!([]);
    await vi.advanceTimersByTimeAsync(0);
    expect(note()).toBe('No matches for “zephyrine q” Search all notebooks');
  });
});

describe('what search says, and to whom', () => {
  async function typed(q: string) {
    const input = document.querySelector<HTMLInputElement>('[role="combobox"]')!;
    input.value = q;
    await fireEvent.input(input);
    await vi.advanceTimersByTimeAsync(200);
    return input;
  }
  const status = () => document.querySelector('.sv-body [role="status"]');
  const rowTitles = () => Array.from(document.querySelectorAll('[role="option"] .sv-title')).map((r) => r.textContent);

  it('the count, or that nothing matched, goes to a polite status once the answer has rested', async () => {
    const answers: Array<(hits: SearchHit[]) => void> = [];
    vi.spyOn(api, 'search').mockImplementation(() => new Promise<SearchHit[]>((resolve) => answers.push(resolve)));
    render(SearchOverlay, { props: { canFind: false, onclose: vi.fn(), onfind: vi.fn() } });
    expect(status()?.getAttribute('aria-live')).toBe('polite');
    expect(status()?.textContent).toBe('');

    await typed('needle');
    answers.at(-1)!([hit({ boxId: 'b1' }), hit({ boxId: 'b2' }), hit({ boxId: 'b3' })]);
    await vi.advanceTimersByTimeAsync(0);
    // Not at once: an answer replaced while typing goes on is never read
    expect(status()?.textContent).toBe('');
    await vi.advanceTimersByTimeAsync(500);
    expect(status()?.textContent).toBe('3 results');

    await typed('zz');
    answers.at(-1)!([]);
    await vi.advanceTimersByTimeAsync(500);
    expect(status()?.textContent).toBe('No matches for “zz”');

    await typed('');
    await vi.advanceTimersByTimeAsync(500);
    expect(status()?.textContent).toBe('');
  });

  it('a result whose page has gone to Trash isn’t shown, also once it goes while the results show', async () => {
    vi.spyOn(api, 'search').mockResolvedValue([
      hit({ pageId: 'p1', boxId: 'b1', title: 'Kept' }),
      hit({ pageId: 'gone', boxId: 'b2', title: 'Purged' }),
      hit({ pageId: 'p2', boxId: 'b3', title: 'Trashed later' }),
    ]);
    render(SearchOverlay, { props: { canFind: false, onclose: vi.fn(), onfind: vi.fn() } });
    await typed('needle');
    expect(rowTitles()).toEqual(['Kept', 'Trashed later']);
    expect(document.querySelector('.sv-label')?.textContent).toBe('2 results');

    const p2 = app.pages.get('p2')!;
    app.applyEvent({ type: 'upsert', entity: 'page', data: { ...p2, deletedAt: '2026-12-19T10:00:00.000Z', version: p2.version + 1 } });
    await vi.advanceTimersByTimeAsync(0);
    expect(rowTitles()).toEqual(['Kept']);
    expect(document.querySelector('.sv-label')?.textContent).toBe('1 result');
  });

  it('a search that fails shows only that it failed, not the results of the one before', async () => {
    const search = vi.spyOn(api, 'search').mockResolvedValueOnce([hit({ title: 'Before' })]).mockRejectedValueOnce(new ApiError(500, { error: 'internal_error' }));
    render(SearchOverlay, { props: { canFind: false, onclose: vi.fn(), onfind: vi.fn() } });
    await typed('before');
    expect(rowTitles()).toEqual(['Before']);
    await typed('before and');
    expect(search).toHaveBeenCalledTimes(2);
    expect(document.querySelector('[role="alert"]')?.textContent).toBe('Couldn’t search. Try again.');
    expect(rowTitles()).toEqual([]);
    expect(document.querySelector('.sv-label')).toBeNull();
  });
});
