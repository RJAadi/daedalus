import { afterEach, describe, expect, it, vi } from 'vitest';
import { localDraftKey, readLocalDraft, removeLocalDraft, writeLocalDraft, type LocalDraft } from '../src/diagram/localDraft.ts';

/** A Storage kept in a Map; `full` makes every write fail as a full localStorage does. */
function memoryStorage(opts: { full?: boolean } = {}): Storage {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    clear: () => items.clear(),
    getItem: (key) => items.get(key) ?? null,
    key: (i) => [...items.keys()][i] ?? null,
    removeItem: (key) => void items.delete(key),
    setItem: (key, value) => {
      if (opts.full) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      items.set(key, value);
    },
  };
}

const PAGE = '01JPAGE0000000000000000000';
const OTHER = '01JPAGE0000000000000000001';
const draft = (over: Partial<LocalDraft> = {}): LocalDraft => ({
  id: '01JDIAGRAM0000000000000000',
  xml: '<mxfile><diagram id="a" name="Page-1"><mxGraphModel><root><mxCell id="0"/></root></mxGraphModel></diagram></mxfile>',
  target: { kind: 'box', boxId: '01JBOX00000000000000000000', pos: 7 },
  savedAt: 1_797_000_000_000,
  ...over,
});

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('a new diagram’s draft in this browser', () => {
  it('write, then read: one per page, under its own key', () => {
    const storage = memoryStorage();
    expect(writeLocalDraft(PAGE, draft(), storage)).toBe(true);
    expect(readLocalDraft(PAGE, storage)).toEqual(draft());
    expect(readLocalDraft(OTHER, storage)).toBeNull();
    expect(storage.getItem(localDraftKey(PAGE))).toContain('"savedAt":1797000000000');

    // A later write on the page replaces it; a new-box point is a target too
    const later = draft({ xml: '<mxfile/>', target: { kind: 'point', x: 320, y: 200 }, savedAt: 1_797_000_002_000 });
    writeLocalDraft(PAGE, later, storage);
    expect(readLocalDraft(PAGE, storage)).toEqual(later);
  });

  it('remove: gone; with ids, only when the stored draft is one of them', () => {
    const storage = memoryStorage();
    writeLocalDraft(PAGE, draft(), storage);
    removeLocalDraft(PAGE, ['01JSOMEOTHER00000000000000'], storage);
    expect(readLocalDraft(PAGE, storage)).toEqual(draft());
    removeLocalDraft(PAGE, [null, draft().id], storage);
    expect(readLocalDraft(PAGE, storage)).toBeNull();

    writeLocalDraft(PAGE, draft(), storage);
    removeLocalDraft(PAGE, undefined, storage);
    expect(readLocalDraft(PAGE, storage)).toBeNull();
  });

  it('a full storage: warns, answers false, and goes on (what was kept before stays)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const storage = memoryStorage();
    writeLocalDraft(PAGE, draft(), storage);
    const full = { ...storage, setItem: memoryStorage({ full: true }).setItem, getItem: storage.getItem } as Storage;
    expect(() => writeLocalDraft(PAGE, draft({ xml: '<mxfile>newer</mxfile>' }), full)).not.toThrow();
    expect(writeLocalDraft(PAGE, draft({ xml: '<mxfile>newer</mxfile>' }), full)).toBe(false);
    expect(warn).toHaveBeenCalled();
    expect(readLocalDraft(PAGE, storage)).toEqual(draft());
  });

  it('no storage at all, or what is stored isn’t a draft: nothing, no throw', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(writeLocalDraft(PAGE, draft(), null)).toBe(false);
    expect(readLocalDraft(PAGE, null)).toBeNull();
    expect(() => removeLocalDraft(PAGE, undefined, null)).not.toThrow();

    const storage = memoryStorage();
    for (const junk of ['not json', '{"id":1}', JSON.stringify({ ...draft(), target: { kind: 'box', boxId: 'x' } })]) {
      storage.setItem(localDraftKey(PAGE), junk);
      expect(readLocalDraft(PAGE, storage)).toBeNull();
    }
  });

  it('localStorage by default', () => {
    writeLocalDraft(PAGE, draft());
    expect(readLocalDraft(PAGE)).toEqual(draft());
    expect(localStorage.getItem(localDraftKey(PAGE))).not.toBeNull();
    removeLocalDraft(PAGE);
    expect(localStorage.getItem(localDraftKey(PAGE))).toBeNull();
  });
});
