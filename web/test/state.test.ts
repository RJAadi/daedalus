import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type ServerEvent } from '@daedalus/shared';
import { AppState } from '../src/lib/state.svelte.ts';
import { api } from '../src/lib/api.ts';
import { bootstrap, notebook, page, section } from './fixtures/tree.ts';

afterEach(() => vi.restoreAllMocks());

/** Work › Identity with a page, its subpage and the subpage's own subpage, and a sibling page. */
function loaded(): AppState {
  const app = new AppState();
  app.load(
    bootstrap({
      notebooks: [notebook('nb')],
      sections: [section('sec', 'nb'), section('other', 'nb', { position: 'a1' })],
      pages: [
        page('p1', 'sec'),
        page('p2', 'sec', { parentPageId: 'p1' }),
        page('p3', 'sec', { parentPageId: 'p2' }),
        page('p4', 'sec', { position: 'a1' }),
        page('q1', 'other'),
      ],
    })
  );
  return app;
}

const ids = (rows: { id: string }[]) => rows.map((r) => r.id);

describe('state.test.ts', () => {
  it('upsert with deletedAt removes the page and its subpages from the tree', () => {
    const app = loaded();
    const p1 = app.pages.get('p1')!;
    app.applyEvent({ type: 'upsert', entity: 'page', data: { ...p1, deletedAt: '2026-12-18T10:00:00.000Z', version: 2 } });

    expect([...app.pages.keys()].sort()).toEqual(['p4', 'q1']);
    expect(ids(app.pagesOf('sec'))).toEqual(['p4']);
    expect(ids(app.pagesOf('other'))).toEqual(['q1']);
  });

  it('a section or notebook in Trash takes everything under it out of the tree', () => {
    const app = loaded();
    app.applyEvent({ type: 'upsert', entity: 'section', data: { ...app.sections.get('sec')!, deletedAt: '2026-12-18T10:00:00.000Z' } });
    expect(ids(app.sectionsOf('nb'))).toEqual(['other']);
    expect([...app.pages.keys()]).toEqual(['q1']);

    app.applyEvent({ type: 'delete', entity: 'notebook', id: 'nb' });
    expect(app.notebooks.size + app.sections.size + app.pages.size).toBe(0);
  });

  it('upserts add and replace rows, in position order, and an older copy never wins', () => {
    const app = loaded();
    app.applyEvent({ type: 'upsert', entity: 'page', data: page('p0', 'sec', { position: 'Zz' }) });
    expect(ids(app.pagesOf('sec'))).toEqual(['p0', 'p1', 'p2', 'p3', 'p4']);

    const p4 = app.pages.get('p4')!;
    app.applyEvent({ type: 'upsert', entity: 'page', data: { ...p4, title: 'Renamed', version: 3 } });
    app.applyEvent({ type: 'upsert', entity: 'page', data: { ...p4, title: 'Stale', version: 2 } });
    expect(app.pages.get('p4')!.title).toBe('Renamed');

    // A page moved to another section leaves this one's list
    app.applyEvent({ type: 'upsert', entity: 'page', data: { ...app.pages.get('p4')!, sectionId: 'other', version: 4 } });
    expect(ids(app.pagesOf('other'))).toEqual(['q1', 'p4']);
  });

  it('settings events replace the settings', () => {
    const app = loaded();
    const settings = structuredClone(DEFAULT_SETTINGS);
    settings.theme.mode = 'dark';
    app.applyEvent({ type: 'settings', data: settings });
    expect(app.settings.theme.mode).toBe('dark');
  });

  it('every event reaches the listeners, boxes and diagrams too', () => {
    const app = loaded();
    const heard: ServerEvent[] = [];
    const stop = app.onEvent((e) => heard.push(e));
    app.applyEvent({ type: 'delete', entity: 'box', id: 'b1' });
    stop();
    app.applyEvent({ type: 'delete', entity: 'box', id: 'b2' });
    expect(heard).toEqual([{ type: 'delete', entity: 'box', id: 'b1' }]);
  });

  it('reset re-bootstraps', async () => {
    const first = bootstrap({ notebooks: [notebook('old')], sections: [section('s-old', 'old')] });
    const second = bootstrap({ notebooks: [notebook('new')], version: '0.2.0' });
    second.settings.page.background = 'dots';
    const get = vi.spyOn(api, 'bootstrap').mockResolvedValueOnce(first).mockResolvedValueOnce(second);

    const app = new AppState();
    await app.boot();
    expect(app.booted).toBe(true);
    expect([...app.notebooks.keys()]).toEqual(['old']);

    app.applyEvent({ type: 'reset' });
    await vi.waitFor(() => expect(get).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect([...app.notebooks.keys()]).toEqual(['new']));
    expect(app.sections.size).toBe(0);
    expect(app.version).toBe('0.2.0');
    expect(app.settings.page.background).toBe('dots');
  });

  it('an older bootstrap answering last does not replace a newer one', async () => {
    let answerFirst: (b: ReturnType<typeof bootstrap>) => void = () => {};
    const slow = new Promise<ReturnType<typeof bootstrap>>((resolve) => (answerFirst = resolve));
    vi.spyOn(api, 'bootstrap')
      .mockReturnValueOnce(slow)
      .mockResolvedValueOnce(bootstrap({ notebooks: [notebook('new')] }));

    const app = new AppState();
    const one = app.boot();
    await app.boot();
    answerFirst(bootstrap({ notebooks: [notebook('old')] }));
    await one;
    expect([...app.notebooks.keys()]).toEqual(['new']);
  });

  describe('what a route opens', () => {
    it('a page opens with its own section and notebook', () => {
      const app = loaded();
      expect(app.resolve({ name: 'page', notebookId: 'x', sectionId: 'y', pageId: 'p2' })).toEqual({ notebookId: 'nb', sectionId: 'sec', pageId: 'p2' });
    });

    it('home opens the first notebook’s first section at its first page, or the last one opened there', () => {
      const app = loaded();
      expect(app.resolve({ name: 'home' })).toEqual({ notebookId: 'nb', sectionId: 'sec', pageId: 'p1' });
      expect(app.resolve({ name: 'home' }, { sec: 'p3' })).toEqual({ notebookId: 'nb', sectionId: 'sec', pageId: 'p3' });
      // A remembered page that is gone (or moved away) falls back to the first one
      expect(app.resolve({ name: 'section', notebookId: 'nb', sectionId: 'sec' }, { sec: 'q1' })).toEqual({ notebookId: 'nb', sectionId: 'sec', pageId: 'p1' });
    });

    it('a page that is gone opens its section from the address, and an empty section opens with no page', () => {
      const app = loaded();
      expect(app.resolve({ name: 'page', notebookId: 'nb', sectionId: 'other', pageId: 'gone' })).toEqual({ notebookId: 'nb', sectionId: 'other', pageId: 'q1' });
      app.applyEvent({ type: 'delete', entity: 'page', id: 'q1' });
      expect(app.resolve({ name: 'section', notebookId: 'nb', sectionId: 'other' })).toEqual({ notebookId: 'nb', sectionId: 'other', pageId: null });
      expect(new AppState().resolve({ name: 'home' })).toEqual({ notebookId: null, sectionId: null, pageId: null });
    });
  });
});
