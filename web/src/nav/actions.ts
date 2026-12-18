/**
 * What the navigation does to notebooks, sections and pages, through the API.
 *
 * - The row a write answers with goes into the tree at once (`app.accept`),
 *   ahead of its event, so the list never waits on the stream.
 * - A stale write (`409 stale`) takes the server's copy (`current`) and says
 *   nothing: names, colours and order are cheap to redo, and the newer copy
 *   shows at once.
 * - Delete sends the item and everything under it to Trash; the snackbar
 *   offers Undo (a restore).
 * - A page move is shown at once in this list (in the same section) and
 *   settles when the server answers; refused (`too_deep`), it goes back and
 *   the snackbar says why. A notebook or section reorder is shown at once
 *   the same way, and goes back if the server doesn't take it.
 * - Anything else that fails says so in the snackbar; nothing is kept that the
 *   server didn't take.
 */

import { generateKeyBetween } from 'fractional-indexing';
import type { FluentColorKey, Id, Notebook, Page, Section, TrashKind } from '@daedalus/shared';
import { api, ApiError } from '../lib/api.ts';
import { router } from '../lib/router.svelte.ts';
import { app } from '../lib/state.svelte.ts';
import { saver } from '../sync/saver.svelte.ts';
import { snackbar } from '../ui/snackbar.svelte.ts';
import { childrenOf, type Placement } from './tree.ts';

/** What the snackbar says when a page would go more than two levels deep. */
export const TOO_DEEP = 'Subpages go only two levels deep.';

/** The colours new notebooks and sections take in turn: the design's tones, then the rest wrap round. */
const TONES: FluentColorKey[] = ['teal', 'lavender', 'magenta', 'lightGreen', 'berry', 'lightTeal', 'brown', 'forest', 'cyan', 'grape', 'green', 'cornflower', 'gold'];

/** A colour for a new notebook or section: the first tone its neighbours don't use, else the next in turn. */
export function nextColour(used: FluentColorKey[]): FluentColorKey {
  return TONES.find((t) => !used.includes(t)) ?? TONES[used.length % TONES.length];
}

type Entity = 'notebook' | 'section' | 'page';
type Row = Notebook | Section | Page;

const NOUN: Record<Entity, string> = { notebook: 'notebook', section: 'section', page: 'page' };

/** A refused call: a stale write takes the server's copy; a 401 has put up Login; anything else is said. */
function refused(entity: Entity, error: unknown, text: string): void {
  if (error instanceof ApiError && error.code === 'stale' && error.body.current) {
    app.accept(entity, error.body.current as Row);
    return;
  }
  if (error instanceof ApiError && error.status === 401) return;
  snackbar.show({ text });
}

async function write<T extends Row>(entity: Entity, call: () => Promise<T>, failure: string): Promise<T | null> {
  try {
    const row = await app.track(call());
    app.accept(entity, row);
    return row;
  } catch (error) {
    refused(entity, error, failure);
    return null;
  }
}

// ---- Notebooks and sections ----

export async function createNotebook(name: string): Promise<Notebook | null> {
  const color = nextColour(app.notebookList.map((n) => n.color));
  const nb = await write('notebook', () => api.notebooks.create({ name, color }), 'Couldn’t make the notebook. Try again.');
  if (nb) router.go({ name: 'notebook', notebookId: nb.id });
  return nb;
}

export async function createSection(notebookId: Id, name: string): Promise<Section | null> {
  const color = nextColour(app.sectionsOf(notebookId).map((s) => s.color));
  const section = await write('section', () => api.sections.create({ notebookId, name, color }), 'Couldn’t make the section. Try again.');
  if (section) router.go({ name: 'section', notebookId, sectionId: section.id });
  return section;
}

/** A notebook or a section: the rows of the two flat lists, named and coloured alike. */
export type ListKind = 'notebook' | 'section';
export type ListRow = Notebook | Section;

const CLIENT = { notebook: api.notebooks, section: api.sections };

/** The tree's copy of a notebook or section. */
export function latestOf(kind: ListKind, id: Id): ListRow | undefined {
  return kind === 'notebook' ? app.notebooks.get(id) : app.sections.get(id);
}

/** The list a row sits in: every notebook, or the sections of its notebook. */
export function siblingsOf(kind: ListKind, row: ListRow): ListRow[] {
  return kind === 'notebook' ? app.notebookList : app.sectionsOf((row as Section).notebookId);
}

export function rename(kind: ListKind, row: ListRow, name: string) {
  return write(kind, () => CLIENT[kind].patch(row.id, { version: row.version, name }), `Couldn’t rename the ${NOUN[kind]}. Try again.`);
}

export function colour(kind: ListKind, row: ListRow, color: FluentColorKey) {
  return write(kind, () => CLIENT[kind].patch(row.id, { version: row.version, color }), 'Couldn’t change the colour. Try again.');
}

// ---- Trash ----

const TRASHED: Record<Entity, string> = {
  notebook: 'Notebook moved to Trash',
  section: 'Section moved to Trash',
  page: 'Page moved to Trash',
};

/** To Trash with everything under it; the tree lets go of it at once, and Undo restores it. */
export async function trash(entity: Entity, row: Row): Promise<boolean> {
  const remove = entity === 'notebook' ? api.notebooks.remove : entity === 'section' ? api.sections.remove : api.pages.remove;
  // Its events are this tab's own: the open page under it closes rather than staying open as trashed
  app.markLeaving(row.id);
  try {
    try {
      await app.track(remove(row.id));
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 404)) {
        refused(entity, error, `Couldn’t move the ${NOUN[entity]} to Trash. Try again.`);
        return false;
      }
    }
    // The newest copy here, so an older one can't keep it in the tree
    const latest = (entity === 'notebook' ? app.notebooks : entity === 'section' ? app.sections : app.pages).get(row.id) ?? row;
    app.accept(entity, { ...latest, deletedAt: new Date().toISOString() });
  } finally {
    app.unmark(row.id);
  }
  snackbar.show({
    text: TRASHED[entity],
    action: { label: 'Undo', run: () => void restore(entity, row.id) },
  });
  return true;
}

async function restore(kind: TrashKind, id: Id): Promise<void> {
  try {
    // The restored rows come back on the event stream
    await app.track(api.trash.restore(kind, id));
  } catch (error) {
    refused(kind, error, `Couldn’t restore the ${NOUN[kind]}. Try again.`);
  }
}

// ---- Pages ----

function openPage(page: Page): void {
  const section = app.sections.get(page.sectionId);
  if (section) router.go({ name: 'page', notebookId: section.notebookId, sectionId: section.id, pageId: page.id });
}

/**
 * A new, untitled page, opened. At the end of the section, or (`next`) right
 * after a page at that page's level: made at the end of its siblings, then
 * moved into place.
 */
export async function createPage(sectionId: Id, next?: Page): Promise<Page | null> {
  const failure = 'Couldn’t make the page. Try again.';
  const parentPageId = next?.parentPageId ?? null;
  const page = await write('page', () => api.pages.create({ sectionId, title: '', parentPageId }), failure);
  if (!page) return null;
  if (next) {
    const siblings = childrenOf([...app.pagesOf(sectionId)], parentPageId).filter((p) => p.id !== page.id);
    if (siblings.at(-1)?.id !== next.id) await movePage(page, { sectionId, parentPageId, after: next.id });
  }
  openPage(app.pages.get(page.id) ?? page);
  return page;
}

/** A page renamed in the list: saved like a title typed in its head (kept in the pending store until the server has it). */
export function renamePage(page: Page, title: string): Promise<void> {
  saver.queueTitle(page, title);
  return saver.flushTitle(page.id);
}

/** A place between two neighbours, for showing a move before the server has placed it (never sent). */
function shownPosition(siblings: Array<{ id: Id; position: string }>, after: Id | null): string | null {
  const i = after === null ? -1 : siblings.findIndex((p) => p.id === after);
  if (after !== null && i < 0) return null;
  try {
    return generateKeyBetween(siblings[i]?.position ?? null, siblings[i + 1]?.position ?? null);
  } catch {
    return null;
  }
}

/**
 * Move a page, with its subpages. In its own section the list shows the move
 * at once; the server's answer settles it, or puts it back.
 */
export async function movePage(page: Page, to: { sectionId: Id } & Omit<Placement, 'depth'>): Promise<boolean> {
  const before = app.pages.get(page.id) ?? page;
  if (to.sectionId === before.sectionId) {
    const siblings = childrenOf(app.pagesOf(to.sectionId), to.parentPageId).filter((p) => p.id !== page.id);
    const position = shownPosition(siblings, to.after);
    if (position) app.accept('page', { ...before, parentPageId: to.parentPageId, position });
  }
  try {
    // Only the three keys the route takes (a placement's depth stays here)
    const moved = await app.track(api.pages.move(page.id, { sectionId: to.sectionId, parentPageId: to.parentPageId, after: to.after }));
    for (const row of moved) app.accept('page', row);
    return true;
  } catch (error) {
    app.accept('page', before);
    if (error instanceof ApiError && error.code === 'too_deep') snackbar.show({ text: TOO_DEEP });
    else refused('page', error, 'Couldn’t move the page. Try again.');
    return false;
  }
}

/**
 * A notebook, or a section within its notebook, right after `after` (null:
 * first). Only `after` is sent; the server works out the place. Shown at once
 * among its siblings; the server's answer settles it, or it goes back.
 */
export async function reorder(kind: ListKind, row: ListRow, after: Id | null): Promise<boolean> {
  const before = latestOf(kind, row.id) ?? row;
  const position = shownPosition(
    siblingsOf(kind, before).filter((s) => s.id !== before.id),
    after
  );
  if (position) app.accept(kind, { ...before, position });
  try {
    app.accept(kind, await app.track(CLIENT[kind].move(row.id, { after })));
    return true;
  } catch (error) {
    app.accept(kind, before);
    refused(kind, error, `Couldn’t move the ${NOUN[kind]}. Try again.`);
    return false;
  }
}
