/**
 * The navigation's writes (nav/actions.ts) against a mocked API: a stale
 * write takes the server's copy; a move or reorder shows at once and goes
 * back when the server refuses it (too deep, or any other failure, which the
 * snackbar names); a page moved to another section lands there with its
 * subpages; and a delete (a notebook too) leaves the tree with what is under
 * it, with Undo restoring it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Notebook, Page, Section } from '@daedalus/shared';
import { api, ApiError } from '../src/lib/api.ts';
import { router } from '../src/lib/router.svelte.ts';
import { app } from '../src/lib/state.svelte.ts';
import { snackbar } from '../src/ui/snackbar.svelte.ts';
import { movePage, rename, colour, reorder, trash, TOO_DEEP } from '../src/nav/actions.ts';
import { bootstrap, notebook, page, section } from './fixtures/tree.ts';

const DELETED = '2026-12-19T10:00:00.000Z';

/** Work (Identity, Cloud) and Home lab (Lab); Identity holds p1 › p2 and p3. */
function load() {
  app.load(
    bootstrap({
      notebooks: [notebook('nb', { name: 'Work' }), notebook('nb2', { name: 'Home lab', position: 'a1' })],
      sections: [
        section('sec', 'nb', { name: 'Identity' }),
        section('cloud', 'nb', { name: 'Cloud', position: 'a1' }),
        section('lab', 'nb2', { name: 'Lab' }),
      ],
      pages: [
        page('p1', 'sec', { position: 'a0' }),
        page('p2', 'sec', { parentPageId: 'p1' }),
        page('p3', 'sec', { position: 'a1' }),
        page('c1', 'cloud'),
      ],
    })
  );
}

const ids = (rows: { id: string }[]) => rows.map((r) => r.id);
const stale = (current: unknown) => new ApiError(409, { error: 'stale', current });

/** A call held until `answer` or `fail`. */
function held<T>() {
  let answer!: (value: T) => void;
  let fail!: (error: unknown) => void;
  const promise = new Promise<T>((resolve, reject) => {
    answer = resolve;
    fail = reject;
  });
  return { promise, answer, fail };
}

beforeEach(() => {
  load();
  vi.spyOn(router, 'go').mockImplementation(() => {});
});

afterEach(() => {
  snackbar.dismiss();
  app.unload();
  vi.restoreAllMocks();
});

describe('a stale write (409)', () => {
  it('takes the server’s copy and says nothing: a rename, a colour', async () => {
    const work = app.notebooks.get('nb')!;
    const newer: Notebook = { ...work, name: 'Work (renamed elsewhere)', version: 4 };
    const patch = vi.spyOn(api.notebooks, 'patch').mockRejectedValue(stale(newer));

    expect(await rename('notebook', work, 'Mine')).toBeNull();
    expect(patch).toHaveBeenCalledWith('nb', { version: 1, name: 'Mine' });
    expect(app.notebooks.get('nb')).toEqual(newer);
    expect(snackbar.message).toBeNull();

    const cloud = app.sections.get('cloud')!;
    const current: Section = { ...cloud, color: 'grape', version: 2 };
    vi.spyOn(api.sections, 'patch').mockRejectedValue(stale(current));
    expect(await colour('section', cloud, 'berry')).toBeNull();
    expect(app.sections.get('cloud')!.color).toBe('grape');
    expect(snackbar.message).toBeNull();
  });

  it('a page move answered 409 shows the page where the server has it', async () => {
    const p3 = app.pages.get('p3')!;
    // Moved meanwhile (elsewhere) under p1
    const current: Page = { ...p3, parentPageId: 'p1', position: 'a5', version: 3 };
    vi.spyOn(api.pages, 'move').mockRejectedValue(stale(current));

    expect(await movePage(p3, { sectionId: 'sec', parentPageId: null, after: null })).toBe(false);
    expect(app.pages.get('p3')).toEqual(current);
    expect(ids(app.pagesOf('sec')).sort()).toEqual(['p1', 'p2', 'p3']);
    expect(snackbar.message).toBeNull();
  });
});

describe('a refused move goes back', () => {
  it('a page move shows at once in its section, and goes back when the server answers too_deep', async () => {
    const p3 = app.pages.get('p3')!;
    const call = held<Page[]>();
    const move = vi.spyOn(api.pages, 'move').mockReturnValue(call.promise);

    // p3 under p2, a third level: shown there at once
    const moving = movePage(p3, { sectionId: 'sec', parentPageId: 'p2', after: null });
    expect(move).toHaveBeenCalledWith('p3', { sectionId: 'sec', parentPageId: 'p2', after: null });
    expect(app.pages.get('p3')!.parentPageId).toBe('p2');

    call.fail(new ApiError(400, { error: 'too_deep' }));
    expect(await moving).toBe(false);
    expect(app.pages.get('p3')).toEqual(p3);
    expect(snackbar.message).toBe(TOO_DEEP);
  });

  it('a page move that fails otherwise goes back and says so', async () => {
    const p3 = app.pages.get('p3')!;
    const call = held<Page[]>();
    vi.spyOn(api.pages, 'move').mockReturnValue(call.promise);

    const moving = movePage(p3, { sectionId: 'sec', parentPageId: null, after: null });
    // Shown first, before p1
    expect(ids(app.pagesOf('sec').filter((p) => !p.parentPageId))).toEqual(['p3', 'p1']);

    call.fail(new TypeError('Failed to fetch'));
    expect(await moving).toBe(false);
    expect(ids(app.pagesOf('sec').filter((p) => !p.parentPageId))).toEqual(['p1', 'p3']);
    expect(app.pages.get('p3')).toEqual(p3);
    expect(snackbar.message).toBe('Couldn’t move the page. Try again.');
  });

  it('a section reorder shows at once and goes back when the write fails', async () => {
    const cloud = app.sections.get('cloud')!;
    const call = held<Section>();
    const move = vi.spyOn(api.sections, 'move').mockReturnValue(call.promise);

    const moving = reorder('section', cloud, null);
    expect(move).toHaveBeenCalledWith('cloud', { after: null });
    expect(ids(app.sectionsOf('nb'))).toEqual(['cloud', 'sec']);

    call.fail(new ApiError(500, { error: 'internal' }));
    expect(await moving).toBe(false);
    expect(ids(app.sectionsOf('nb'))).toEqual(['sec', 'cloud']);
    expect(app.sections.get('cloud')).toEqual(cloud);
    expect(snackbar.message).toBe('Couldn’t move the section. Try again.');
  });

  it('a notebook reorder the server takes settles on the server’s place', async () => {
    const home = app.notebooks.get('nb2')!;
    const placed: Notebook = { ...home, position: 'Zz', version: 2 };
    vi.spyOn(api.notebooks, 'move').mockResolvedValue(placed);

    expect(await reorder('notebook', home, null)).toBe(true);
    expect(app.notebooks.get('nb2')).toEqual(placed);
    expect(ids(app.notebookList)).toEqual(['nb2', 'nb']);
  });
});

describe('a page dropped on another section', () => {
  it('is not shown there until the server answers, then lands there with its subpages', async () => {
    const p1 = app.pages.get('p1')!;
    const call = held<Page[]>();
    const move = vi.spyOn(api.pages, 'move').mockReturnValue(call.promise);

    const moving = movePage(p1, { sectionId: 'lab', parentPageId: null, after: null });
    expect(move).toHaveBeenCalledWith('p1', { sectionId: 'lab', parentPageId: null, after: null });
    // Another section: nothing is guessed in the meantime
    expect(app.pages.get('p1')).toEqual(p1);

    call.answer([
      { ...p1, sectionId: 'lab', position: 'a0', version: 2 },
      { ...app.pages.get('p2')!, sectionId: 'lab', version: 2 },
    ]);
    expect(await moving).toBe(true);
    expect(ids(app.pagesOf('lab')).sort()).toEqual(['p1', 'p2']);
    expect(ids(app.pagesOf('sec'))).toEqual(['p3']);
    expect(app.pages.get('p2')!.parentPageId).toBe('p1');
  });
});

describe('delete to Trash, and Undo', () => {
  it('a page leaves the tree with its subpages; Undo restores it', async () => {
    const remove = vi.spyOn(api.pages, 'remove').mockResolvedValue({ ok: true });
    const restore = vi.spyOn(api.trash, 'restore').mockResolvedValue({ ok: true });

    expect(await trash('page', app.pages.get('p1')!)).toBe(true);
    expect(remove).toHaveBeenCalledWith('p1');
    expect(ids(app.pagesOf('sec'))).toEqual(['p3']);
    expect(snackbar.message).toBe('Page moved to Trash');

    expect(snackbar.current!.action!.label).toBe('Undo');
    snackbar.current!.action!.run();
    await vi.waitFor(() => expect(restore).toHaveBeenCalledWith('page', 'p1'));
  });

  it('a notebook leaves the tree with its sections and pages; Undo restores it', async () => {
    const remove = vi.spyOn(api.notebooks, 'remove').mockResolvedValue({ ok: true });
    const restore = vi.spyOn(api.trash, 'restore').mockResolvedValue({ ok: true });

    expect(await trash('notebook', app.notebooks.get('nb')!)).toBe(true);
    expect(remove).toHaveBeenCalledWith('nb');
    expect(ids(app.notebookList)).toEqual(['nb2']);
    expect(ids([...app.sections.values()])).toEqual(['lab']);
    expect(app.pages.size).toBe(0);
    expect(snackbar.message).toBe('Notebook moved to Trash');
    expect(snackbar.current!.action!.label).toBe('Undo');

    snackbar.current!.action!.run();
    await vi.waitFor(() => expect(restore).toHaveBeenCalledWith('notebook', 'nb'));
  });

  it('an item already gone counts as deleted; a refused delete keeps it and says so', async () => {
    vi.spyOn(api.sections, 'remove').mockRejectedValueOnce(new ApiError(404, { error: 'not_found' }));
    expect(await trash('section', app.sections.get('cloud')!)).toBe(true);
    expect(ids(app.sectionsOf('nb'))).toEqual(['sec']);
    expect(snackbar.message).toBe('Section moved to Trash');

    vi.spyOn(api.notebooks, 'remove').mockRejectedValueOnce(new ApiError(500, { error: 'internal' }));
    expect(await trash('notebook', app.notebooks.get('nb2')!)).toBe(false);
    expect(ids(app.notebookList)).toEqual(['nb', 'nb2']);
    expect(snackbar.message).toBe('Couldn’t move the notebook to Trash. Try again.');
  });

  it('an Undo the server refuses says so', async () => {
    vi.spyOn(api.pages, 'remove').mockResolvedValue({ ok: true });
    vi.spyOn(api.trash, 'restore').mockRejectedValue(new ApiError(500, { error: 'internal' }));

    await trash('page', app.pages.get('p3')!);
    snackbar.current!.action!.run();
    await vi.waitFor(() => expect(snackbar.message).toBe('Couldn’t restore the page. Try again.'));
  });

  it('the open page under a notebook this tab deletes is left, not kept open as trashed', async () => {
    vi.spyOn(api.notebooks, 'remove').mockImplementation(async () => {
      // The delete's own event arrives while the request is out
      app.applyEvent({ type: 'upsert', entity: 'notebook', data: { ...app.notebooks.get('nb')!, deletedAt: DELETED, version: 2 } });
      return { ok: true };
    });
    app.current = { notebookId: 'nb', sectionId: 'sec', pageId: 'p3' };

    await trash('notebook', app.notebooks.get('nb')!);
    expect(app.openTrashed).toBeNull();
  });
});
