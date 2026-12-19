/**
 * A new diagram's draft, kept in this browser until its first save: there is
 * no diagram on the server to keep it on yet, and none is made before the
 * user saves. One per page, under `daedalus:diagram-draft:<pageId>`: the
 * diagram's id, its XML, where it was going (the box and the position in
 * its text, or the new box's point) and when it was written.
 *
 * localStorage is synchronous, so the write as the tab closes lands. A full
 * storage (or none) warns and goes on: the editor keeps working, only this
 * copy is missing.
 */

import type { Id } from '@daedalus/shared';

/** Where the new diagram was going: into a box at a position in its text, or a new box at a point. */
export type LocalDraftTarget = { kind: 'box'; boxId: Id; pos: number } | { kind: 'point'; x: number; y: number };

export interface LocalDraft {
  id: Id;
  xml: string;
  target: LocalDraftTarget;
  /** When it was written, epoch ms. */
  savedAt: number;
}

export const localDraftKey = (pageId: Id): string => `daedalus:diagram-draft:${pageId}`;

/** The storage given (null: none), else this browser's localStorage when it can be reached. */
function storageOf(storage: Storage | null | undefined): Storage | null {
  if (storage !== undefined) return storage;
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

function isTarget(t: unknown): t is LocalDraftTarget {
  if (!t || typeof t !== 'object') return false;
  const o = t as Record<string, unknown>;
  if (o.kind === 'box') return typeof o.boxId === 'string' && finite(o.pos);
  return o.kind === 'point' && finite(o.x) && finite(o.y);
}

function isDraft(d: unknown): d is LocalDraft {
  if (!d || typeof d !== 'object') return false;
  const o = d as Record<string, unknown>;
  return typeof o.id === 'string' && typeof o.xml === 'string' && finite(o.savedAt) && isTarget(o.target);
}

/** Keep the page's draft (replacing the one before); false when it couldn't be kept. */
export function writeLocalDraft(pageId: Id, draft: LocalDraft, storage?: Storage | null): boolean {
  const s = storageOf(storage);
  try {
    if (!s) throw new Error('no localStorage');
    s.setItem(localDraftKey(pageId), JSON.stringify(draft));
    return true;
  } catch (error) {
    console.warn('Couldn’t keep the diagram’s draft in this browser', error);
    return false;
  }
}

/** The page's draft, or null (none, or what is stored isn't one). */
export function readLocalDraft(pageId: Id, storage?: Storage | null): LocalDraft | null {
  try {
    const raw = storageOf(storage)?.getItem(localDraftKey(pageId));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return isDraft(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** Drop the page's draft; with `ids`, only when the stored one is among them (a newer diagram's stays). */
export function removeLocalDraft(pageId: Id, ids?: Array<Id | null | undefined>, storage?: Storage | null): void {
  const s = storageOf(storage);
  if (!s) return;
  try {
    if (ids) {
      const stored = readLocalDraft(pageId, s);
      if (!stored || !ids.includes(stored.id)) return;
    }
    s.removeItem(localDraftKey(pageId));
  } catch (error) {
    console.warn('Couldn’t drop the diagram’s draft in this browser', error);
  }
}
