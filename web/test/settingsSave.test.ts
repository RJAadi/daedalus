/**
 * Settings save as they are made: a change shows at once, goes out as a
 * PATCH one at a time (so changes land in the order made), and a settings
 * event meanwhile (another tab) becomes the base with the waiting changes
 * still on top. A refusal takes the change back off and says so.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type Settings } from '@daedalus/shared';
import { api, ApiError } from '../src/lib/api.ts';
import { mergeSettings } from '../src/lib/settings.ts';
import { AppState } from '../src/lib/state.svelte.ts';
import { bootstrap } from './fixtures/tree.ts';

afterEach(() => vi.restoreAllMocks());

/** A PATCH answered when the test says, with the server's merge of it. */
function patches() {
  const calls: { change: unknown; answer: (s: Settings) => void; refuse: (e: unknown) => void }[] = [];
  vi.spyOn(api.settings, 'patch').mockImplementation(
    (change) => new Promise((answer, refuse) => calls.push({ change, answer, refuse }))
  );
  return calls;
}

const settle = () => new Promise((r) => setTimeout(r, 0));

describe('mergeSettings', () => {
  it('merges a change group by group, as the server does', () => {
    const merged = mergeSettings(DEFAULT_SETTINGS, { editor: { snap: false }, page: { background: 'dots' } });
    expect(merged.editor).toEqual({ ...DEFAULT_SETTINGS.editor, snap: false });
    expect(merged.page).toEqual({ ...DEFAULT_SETTINGS.page, background: 'dots' });
    expect(merged.theme).toBe(DEFAULT_SETTINGS.theme);
    // The base is left as it was
    expect(DEFAULT_SETTINGS.editor.snap).toBe(true);
  });
});

describe('AppState.patchSettings', () => {
  it('shows a change at once and sends the changes one at a time, in order', async () => {
    const app = new AppState();
    app.load(bootstrap());
    const calls = patches();

    const first = app.patchSettings({ editor: { snap: false } });
    const second = app.patchSettings({ editor: { lineNumbers: true } });
    expect(app.settings.editor).toMatchObject({ snap: false, lineNumbers: true });
    expect(calls.map((c) => c.change)).toEqual([{ editor: { snap: false } }]);

    calls[0].answer(mergeSettings(DEFAULT_SETTINGS, { editor: { snap: false } }));
    await settle();
    // The second goes once the first is answered; both still show
    expect(calls.map((c) => c.change)).toEqual([{ editor: { snap: false } }, { editor: { lineNumbers: true } }]);
    expect(app.settings.editor).toMatchObject({ snap: false, lineNumbers: true });

    calls[1].answer(mergeSettings(DEFAULT_SETTINGS, { editor: { snap: false, lineNumbers: true } }));
    await expect(first).resolves.toBe(true);
    await expect(second).resolves.toBe(true);
    expect(app.settings.editor).toMatchObject({ snap: false, lineNumbers: true });
  });

  it('a settings event while a change waits becomes its base; the change stays on top', async () => {
    const app = new AppState();
    app.load(bootstrap());
    const calls = patches();

    void app.patchSettings({ page: { background: 'ruled' } });
    // Another tab turned dark mode on meanwhile
    app.applyEvent({ type: 'settings', data: mergeSettings(DEFAULT_SETTINGS, { theme: { mode: 'dark' } }) });
    expect(app.settings.theme.mode).toBe('dark');
    expect(app.settings.page.background).toBe('ruled');

    calls[0].answer(mergeSettings(DEFAULT_SETTINGS, { theme: { mode: 'dark' }, page: { background: 'ruled' } }));
    await settle();
    expect(app.settings.theme.mode).toBe('dark');
    expect(app.settings.page.background).toBe('ruled');
    // With nothing waiting, an event is taken as it is
    app.applyEvent({ type: 'settings', data: DEFAULT_SETTINGS });
    expect(app.settings).toEqual(DEFAULT_SETTINGS);
  });

  it('a refused change comes back off and rejects; the next one still goes', async () => {
    const app = new AppState();
    app.load(bootstrap());
    const calls = patches();

    const refused = app.patchSettings({ editor: { indentWidth: 8 } });
    const next = app.patchSettings({ editor: { spellcheck: false } });
    calls[0].refuse(new ApiError(400, { error: 'invalid' }));
    await expect(refused).rejects.toBeInstanceOf(ApiError);
    expect(app.settings.editor.indentWidth).toBe(4);
    expect(app.settings.editor.spellcheck).toBe(false);

    calls[1].answer(mergeSettings(DEFAULT_SETTINGS, { editor: { spellcheck: false } }));
    await expect(next).resolves.toBe(true);
    expect(app.settings.editor).toMatchObject({ indentWidth: 4, spellcheck: false });
  });

  it('a bootstrap while a change waits becomes its base too', async () => {
    const app = new AppState();
    app.load(bootstrap());
    patches();
    void app.patchSettings({ trash: { retentionDays: 7 } });
    app.load(bootstrap({ settings: mergeSettings(DEFAULT_SETTINGS, { page: { codeFontSize: 16 } }) }));
    expect(app.settings.trash.retentionDays).toBe(7);
    expect(app.settings.page.codeFontSize).toBe(16);
  });
});
