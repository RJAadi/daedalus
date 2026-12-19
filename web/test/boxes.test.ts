import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Box } from '@daedalus/shared';

const calls = vi.hoisted(() => ({
  create: vi.fn(),
  geometry: vi.fn(),
  doc: vi.fn(),
  remove: vi.fn(),
  keep: vi.fn(),
  content: vi.fn(),
}));

vi.mock('../src/lib/api.ts', async (original) => {
  const real = await original<typeof import('../src/lib/api.ts')>();
  return {
    ...real,
    api: {
      ...real.api,
      pages: { ...real.api.pages, content: calls.content },
      boxes: { ...real.api.boxes, create: calls.create, geometry: calls.geometry, doc: calls.doc, remove: calls.remove, keep: calls.keep },
    },
  };
});

const { ApiError } = await import('../src/lib/api.ts');
const { PageBoxes } = await import('../src/page/boxes.svelte.ts');
const { Saver, RETRY_MS } = await import('../src/sync/saver.svelte.ts');
const { memoryStore } = await import('../src/sync/pending.ts');
type BoxCreate = import('../src/lib/api.ts').BoxCreate;

/** Each test's own saver (its store in memory), which the page's boxes save through. */
let saver: InstanceType<typeof Saver>;
/** A server event, as the app hands it on: to the saver, which tells the page. */
const hear = (event: Parameters<InstanceType<typeof Saver>['hear']>[0]) => saver.hear(event);

const T = '2026-12-18T09:41:00.000Z';
const PAGE = '01JPAGE0000000000000000000';

function box(id: string, at: Partial<Box> = {}): Box {
  return {
    id,
    owner: 'me',
    createdAt: T,
    updatedAt: T,
    pageId: PAGE,
    x: 16,
    y: 16,
    width: null,
    z: 0,
    geomVersion: 0,
    doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: id }] }] },
    docVersion: 0,
    conflictOf: null,
    ...at,
  };
}

const stale = (current: Box) => new ApiError(409, { error: 'stale', current });
const para = (text: string) => ({ type: 'doc' as const, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
const upsert = (data: Box) => ({ type: 'upsert' as const, entity: 'box' as const, data });

/** A write held open until the test lets it settle. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** The server's answers when a write goes through. */
const savedGeometry = async (id: string, g: Box) => box(id, { ...g, geomVersion: g.geomVersion + 1 });
const savedDoc = async (id: string, body: { doc: Box['doc']; docVersion: number }) => box(id, { ...body, docVersion: body.docVersion + 1 });
const made = async (b: Box) => box(b.id, { ...b });

function move(model: InstanceType<typeof PageBoxes>, id: string, at: { x: number; y: number }) {
  const before = model.hold([id]);
  model.place(id, at);
  model.drop('move', before);
}

async function loaded(...boxes: Box[]) {
  calls.content.mockResolvedValue({ page: {}, boxes, diagrams: [] });
  const model = new PageBoxes(PAGE, saver);
  await model.load();
  return model;
}

/** Boxes not on the server yet. */
const unconfirmed = (model: InstanceType<typeof PageBoxes>) => [...model.boxes.keys()].filter((id) => saver.unconfirmed(id));

/** Let every pending write settle. */
const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  for (const fn of Object.values(calls)) fn.mockReset();
  saver = new Saver({ store: memoryStore(), tab: 'tab-1' });
});

describe('PageBoxes geometry writes', () => {
  it('a move sends whole-pixel geometry with the box’s geometry version', async () => {
    const model = await loaded(box('a', { geomVersion: 3 }));
    calls.geometry.mockImplementation(async (id: string, g: Box) => box(id, { ...g, geomVersion: 4 }));
    const before = model.hold(['a']);
    model.place('a', { x: 48, y: 40 });
    model.drop('move', before);
    await vi.waitFor(() => expect(calls.geometry).toHaveBeenCalledTimes(1));
    expect(calls.geometry.mock.calls[0]).toEqual(['a', { x: 48, y: 40, width: null, z: 0, geomVersion: 3 }]);
    await settle();
    expect(model.boxes.get('a')?.geomVersion).toBe(4);
  });

  it('a stale move takes the server’s copy when the same fields changed there, and is not sent again', async () => {
    const model = await loaded(box('a'));
    const theirs = box('a', { x: 200, y: 16, geomVersion: 1 });
    calls.geometry.mockRejectedValue(stale(theirs));
    const before = model.hold(['a']);
    model.place('a', { x: 48, y: 16 });
    model.drop('move', before);
    await vi.waitFor(() => expect(model.boxes.get('a')?.x).toBe(200));
    await settle();
    expect(calls.geometry).toHaveBeenCalledTimes(1);
    expect(model.boxes.get('a')?.geomVersion).toBe(1);
  });

  it('a stale move goes again, once, on top of the server’s copy when only other fields changed there', async () => {
    const model = await loaded(box('a'));
    // Another tab brought it to the front; this one moved it
    const theirs = box('a', { z: 5, geomVersion: 1 });
    calls.geometry.mockRejectedValueOnce(stale(theirs)).mockImplementation(async (id: string, g: Box) => box(id, { ...g, geomVersion: g.geomVersion + 1 }));
    const before = model.hold(['a']);
    model.place('a', { x: 48, y: 16 });
    model.drop('move', before);
    await vi.waitFor(() => expect(calls.geometry).toHaveBeenCalledTimes(2));
    expect(calls.geometry.mock.calls[1]).toEqual(['a', { x: 48, y: 16, width: null, z: 5, geomVersion: 1 }]);
    await settle();
    expect(model.boxes.get('a')).toMatchObject({ x: 48, z: 5, geomVersion: 2 });
  });

  it('never loops: stale again after the second try, it takes the server’s copy', async () => {
    const model = await loaded(box('a'));
    calls.geometry
      .mockRejectedValueOnce(stale(box('a', { z: 5, geomVersion: 1 })))
      .mockRejectedValueOnce(stale(box('a', { z: 5, width: 300, geomVersion: 2 })))
      .mockRejectedValue(new Error('should not be called a third time'));
    const before = model.hold(['a']);
    model.place('a', { x: 48, y: 16 });
    model.drop('move', before);
    await vi.waitFor(() => expect(model.boxes.get('a')?.geomVersion).toBe(2));
    await settle();
    expect(calls.geometry).toHaveBeenCalledTimes(2);
    expect(model.boxes.get('a')).toMatchObject({ x: 16, z: 5, width: 300 });
  });
});

describe('PageBoxes creating and deleting', () => {
  it('a draft is created on the first input, with its own id; an id in use on another page takes a new id', async () => {
    const model = await loaded();
    const draft = model.draft({ x: 200, y: 104 });
    expect(calls.create).not.toHaveBeenCalled();
    calls.create.mockRejectedValueOnce(new ApiError(409, { error: 'id_in_use' })).mockImplementation(async (b: Box) => box(b.id, { ...b }));
    const doc = { type: 'doc' as const, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hi' }] }] };
    model.typed(draft.id, doc, false);
    await vi.waitFor(() => expect(calls.create).toHaveBeenCalledTimes(2));
    const [first, second] = calls.create.mock.calls.map((c) => c[0] as Box);
    expect(first).toMatchObject({ id: draft.id, x: 200, y: 104, width: null, doc });
    expect(second.id).not.toBe(draft.id);
    expect(second).toMatchObject({ x: 200, y: 104, doc });
    await settle();
    expect([...model.boxes.keys()]).toEqual([second.id]);
    expect(unconfirmed(model).length).toBe(0);
  });

  it('an emptied box is not created, and a draft that is left empty is just dropped', async () => {
    const model = await loaded();
    const draft = model.draft({ x: 8, y: 8 });
    model.typed(draft.id, { type: 'doc', content: [{ type: 'paragraph' }] }, true);
    model.left(draft.id, true);
    await settle();
    expect(calls.create).not.toHaveBeenCalled();
    expect(calls.remove).not.toHaveBeenCalled();
    expect(model.boxes.size).toBe(0);
  });

  it('undo of a delete makes the boxes again; the delete’s own late event does not remove them', async () => {
    const model = await loaded(box('a'), box('b', { x: 300 }));
    calls.remove.mockResolvedValue({ ok: true });
    calls.create.mockImplementation(async (b: Box) => box(b.id, { ...b }));
    const op = model.remove(['a', 'b'])!;
    expect(model.boxes.size).toBe(0);
    await vi.waitFor(() => expect(calls.remove).toHaveBeenCalledTimes(2));
    model.undoOp(op);
    await vi.waitFor(() => expect(calls.create).toHaveBeenCalledTimes(2));
    expect(calls.create.mock.calls.map((c) => (c[0] as Box).id)).toEqual(['a', 'b']);
    // The stream brings the deletes' events after the boxes are back: they are this page's own
    hear({ type: 'delete', entity: 'box', id: 'a' });
    hear({ type: 'delete', entity: 'box', id: 'b' });
    await settle();
    expect([...model.boxes.keys()].sort()).toEqual(['a', 'b']);
    // A later delete from elsewhere does remove one
    hear({ type: 'delete', entity: 'box', id: 'a' });
    expect([...model.boxes.keys()]).toEqual(['b']);
  });

  it('events from elsewhere: a newer geometry moves a box, a newer document replaces its text, an older copy changes nothing', async () => {
    const model = await loaded(box('a', { geomVersion: 2, docVersion: 2 }));
    hear({ type: 'upsert', entity: 'box', data: box('a', { x: 500, geomVersion: 3, docVersion: 2 }) });
    expect(model.boxes.get('a')?.x).toBe(500);
    const newer = { type: 'doc' as const, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'theirs' }] }] };
    hear({ type: 'upsert', entity: 'box', data: box('a', { x: 500, geomVersion: 3, docVersion: 3, doc: newer }) });
    expect(model.boxes.get('a')?.doc).toEqual(newer);
    hear({ type: 'upsert', entity: 'box', data: box('a', { x: 1, geomVersion: 1, docVersion: 1 }) });
    expect(model.boxes.get('a')).toMatchObject({ x: 500, doc: newer });
    // Another page's box isn't this page's
    hear({ type: 'upsert', entity: 'box', data: box('z', { pageId: 'other' }) });
    expect(model.boxes.has('z')).toBe(false);
  });
});

describe('PageBoxes after a backup is restored', () => {
  it('takes the restored copies as they are, older versions too, forgets the boxes the backup hasn’t got, and drops the undo history', async () => {
    calls.geometry.mockImplementation(savedGeometry);
    const model = await loaded(box('a', { x: 300, geomVersion: 4, docVersion: 5, doc: para('Changed later') }), box('later'));
    move(model, 'later', { x: 40, y: 40 });
    await settle();
    expect(model.undoStack.peek()).not.toBeNull();

    calls.content.mockResolvedValue({ page: {}, boxes: [box('a', { x: 16, geomVersion: 1, docVersion: 1, doc: para('As it was') })], diagrams: [] });
    await model.load({ restored: true });
    expect(model.boxes.get('a')).toMatchObject({ x: 16, geomVersion: 1, docVersion: 1, doc: para('As it was') });
    expect(model.boxes.has('later')).toBe(false);
    expect(model.undoStack.peek()).toBeNull();

    // From there on, versions count from the restored copy: a newer one shows, an older one doesn't
    hear(upsert(box('a', { x: 16, geomVersion: 1, docVersion: 2, doc: para('Edited after') })));
    expect(model.boxes.get('a')?.doc).toEqual(para('Edited after'));
    hear(upsert(box('a', { x: 16, geomVersion: 1, docVersion: 1, doc: para('As it was') })));
    expect(model.boxes.get('a')?.doc).toEqual(para('Edited after'));
  });

  it('work waiting at the reset goes with it: text not saved, a create not confirmed and an empty draft neither show nor are sent; an edit made after it saves', async () => {
    calls.create.mockRejectedValue(new TypeError('Failed to fetch'));
    const model = await loaded(box('a', { docVersion: 5, doc: para('Changed later') }));
    // Typed into a, its typing pause not over; a new box typed into, offline; an empty draft with the caret in it
    model.typed('a', para('typed before'), false);
    const made = model.draft({ x: 200, y: 200 });
    model.typed(made.id, para('made before'), false);
    await vi.waitFor(() => expect(calls.create).toHaveBeenCalledTimes(1));
    model.draft({ x: 400, y: 400 });
    expect(model.boxes.size).toBe(3);

    calls.content.mockResolvedValue({ page: {}, boxes: [box('a', { docVersion: 1, doc: para('As it was') })], diagrams: [] });
    hear({ type: 'reset' });
    await model.load({ restored: true });
    expect([...model.boxes.keys()]).toEqual(['a']);
    expect(model.boxes.get('a')).toMatchObject({ docVersion: 1, doc: para('As it was') });
    expect(model.drafts.size).toBe(0);
    expect(unconfirmed(model)).toEqual([]);
    // Nothing from before is sent, not even when everything waiting is sent now
    await saver.flush();
    await settle();
    expect(calls.doc).not.toHaveBeenCalled();
    expect(calls.create).toHaveBeenCalledTimes(1);

    // Typing after the restore saves on the restored copy
    calls.doc.mockImplementation(savedDoc);
    model.typed('a', para('typed after'), false);
    await saver.flush('a');
    expect(calls.doc.mock.calls).toEqual([['a', { doc: para('typed after'), docVersion: 1 }]]);
  });

  it('a plain load (after a reconnect) still keeps the newer copy it has', async () => {
    const model = await loaded(box('a', { docVersion: 5, doc: para('Newer') }));
    calls.content.mockResolvedValue({ page: {}, boxes: [box('a', { docVersion: 1, doc: para('Older') })], diagrams: [] });
    await model.load();
    expect(model.boxes.get('a')?.doc).toEqual(para('Newer'));
  });
});

describe('PageBoxes and changes from elsewhere', () => {
  it('typing not saved yet: a newer copy from elsewhere waits, the save goes with the version it was typed on, and the stale answer keeps both texts', async () => {
    const model = await loaded(box('a', { docVersion: 2, x: 40, y: 80, z: 1 }), box('b', { z: 4 }));
    model.measure = (id) => (id === 'a' ? 312 : null);
    model.typed('a', para('mine'), false);
    hear(upsert(box('a', { docVersion: 3, doc: para('theirs'), x: 40, y: 80, z: 1 })));
    // Not into the box being typed in
    expect(model.boxes.get('a')).toMatchObject({ doc: para('mine'), docVersion: 2 });

    calls.doc.mockRejectedValue(stale(box('a', { docVersion: 3, doc: para('theirs'), x: 40, y: 80, z: 1 })));
    calls.create.mockImplementation(made);
    model.left('a', false);
    await vi.waitFor(() => expect(calls.doc).toHaveBeenCalledTimes(1));
    expect(calls.doc.mock.calls[0]).toEqual(['a', { doc: para('mine'), docVersion: 2 }]);
    await vi.waitFor(() => expect(calls.create).toHaveBeenCalledTimes(1));
    // The box shows the server's text; the text from here is a copy just right of it (as measured), on top
    expect(model.boxes.get('a')).toMatchObject({ doc: para('theirs'), docVersion: 3 });
    const copy = calls.create.mock.calls[0][0] as BoxCreate;
    expect(copy).toMatchObject({ x: 40 + 312 + 24, y: 80, width: null, z: 5, doc: para('mine'), conflictOf: 'a' });
    expect(model.boxes.get(copy.id)).toMatchObject({ doc: para('mine'), conflictOf: 'a' });
    await settle();
    expect(unconfirmed(model)).toEqual([]);
    expect(model.boxes.size).toBe(3);
  });

  it('a move dropped after another tab restacked the box goes with the version it was built on, then once more on top', async () => {
    const model = await loaded(box('a'));
    const before = model.hold(['a']);
    hear(upsert(box('a', { z: 5, geomVersion: 1 })));
    model.place('a', { x: 48, y: 16 });
    calls.geometry.mockImplementation(async (id: string, g: Box) => {
      if (g.geomVersion === 0) throw stale(box('a', { z: 5, geomVersion: 1 }));
      return savedGeometry(id, g);
    });
    model.drop('move', before);
    await vi.waitFor(() => expect(calls.geometry).toHaveBeenCalledTimes(2));
    expect(calls.geometry.mock.calls.map((c) => c[1])).toEqual([
      { x: 48, y: 16, width: null, z: 0, geomVersion: 0 },
      { x: 48, y: 16, width: null, z: 5, geomVersion: 1 },
    ]);
    await settle();
    expect(model.boxes.get('a')).toMatchObject({ x: 48, z: 5, geomVersion: 2 });
  });

  it('a newer document from elsewhere shows at once while this page’s move is out, and the next save builds on it', async () => {
    const model = await loaded(box('a'));
    const out = deferred<Box>();
    calls.geometry.mockReturnValueOnce(out.promise);
    move(model, 'a', { x: 48, y: 16 });
    await vi.waitFor(() => expect(calls.geometry).toHaveBeenCalledTimes(1));

    hear(upsert(box('a', { docVersion: 1, doc: para('theirs') })));
    expect(model.boxes.get('a')).toMatchObject({ x: 48, doc: para('theirs'), docVersion: 1 });
    out.resolve(box('a', { x: 48, geomVersion: 1, docVersion: 1, doc: para('theirs') }));
    await settle();
    expect(model.boxes.get('a')).toMatchObject({ x: 48, geomVersion: 1, doc: para('theirs'), docVersion: 1 });

    calls.doc.mockImplementation(savedDoc);
    model.typed('a', para('theirs, then mine'), false);
    model.left('a', false);
    await vi.waitFor(() => expect(calls.doc).toHaveBeenCalledTimes(1));
    expect(calls.doc.mock.calls[0]).toEqual(['a', { doc: para('theirs, then mine'), docVersion: 1 }]);
  });

  it('during this page’s document save, a move from elsewhere shows at once, and a newer document once the save is back', async () => {
    const model = await loaded(box('a'));
    const out = deferred<Box>();
    calls.doc.mockReturnValueOnce(out.promise);
    model.typed('a', para('mine'), false);
    model.left('a', false);
    await vi.waitFor(() => expect(calls.doc).toHaveBeenCalledTimes(1));

    hear(upsert(box('a', { x: 300, geomVersion: 1 })));
    expect(model.boxes.get('a')).toMatchObject({ x: 300, geomVersion: 1, doc: para('mine'), docVersion: 0 });
    // Saved elsewhere just after this page's save went through, heard before its answer
    hear(upsert(box('a', { x: 300, geomVersion: 1, docVersion: 2, doc: para('theirs, after') })));
    expect(model.boxes.get('a')?.doc).toEqual(para('mine'));
    out.resolve(box('a', { x: 300, geomVersion: 1, docVersion: 1, doc: para('mine') }));
    await settle();
    expect(model.boxes.get('a')).toMatchObject({ doc: para('theirs, after'), docVersion: 2 });
    expect(calls.doc).toHaveBeenCalledTimes(1);
  });

  it('a move from elsewhere during a drag shows when the drag is dropped where it began, or given up', async () => {
    const model = await loaded(box('a'), box('b'));
    const holding = model.hold(['a']);
    hear(upsert(box('a', { x: 300, geomVersion: 1 })));
    expect(model.boxes.get('a')?.x).toBe(16);
    model.drop('move', holding);
    expect(model.boxes.get('a')).toMatchObject({ x: 300, geomVersion: 1 });

    const dragging = model.hold(['b']);
    model.place('b', { x: 48, y: 16 });
    hear(upsert(box('b', { y: 400, geomVersion: 1 })));
    expect(model.boxes.get('b')).toMatchObject({ x: 48, y: 16 });
    model.cancel(dragging);
    expect(model.boxes.get('b')).toMatchObject({ x: 16, y: 400, geomVersion: 1 });
    await settle();
    expect(calls.geometry).not.toHaveBeenCalled();
  });

  it('a box deleted elsewhere while text typed here is unsaved: its copy takes its place on the page, in the undo history, and the page is told', async () => {
    const model = await loaded(box('a'), box('b'));
    const told: string[] = [];
    model.onReplaced = (from, to) => told.push(`replaced ${from} by ${to}`);
    model.onGone = (id) => told.push(`gone ${id}`);
    calls.geometry.mockImplementation(savedGeometry);
    move(model, 'a', { x: 48, y: 40 });
    await vi.waitFor(() => expect(model.boxes.get('a')?.geomVersion).toBe(1));
    expect(saver.hasPending('a')).toBe(false);

    calls.create.mockImplementation(made);
    model.typed('a', para('typed here'), false);
    hear({ type: 'delete', entity: 'box', id: 'a' });
    expect(model.boxes.has('a')).toBe(false);
    const copyId = [...model.boxes.keys()].find((id) => id !== 'a' && id !== 'b')!;
    expect(model.boxes.get(copyId)).toMatchObject({ x: 48, y: 40, doc: para('typed here'), conflictOf: 'a' });
    expect(told).toEqual([`replaced a by ${copyId}`, 'gone a']);
    await vi.waitFor(() => expect(calls.create).toHaveBeenCalledTimes(1));
    expect(calls.create.mock.calls[0][0]).toMatchObject({ id: copyId, pageId: PAGE, x: 48, y: 40, doc: para('typed here'), conflictOf: 'a' });

    // Its move, undone, moves the copy that stands for it
    model.undo();
    expect(model.boxes.get(copyId)).toMatchObject({ x: 16, y: 16 });

    // A box with nothing unsaved just goes
    hear({ type: 'delete', entity: 'box', id: 'b' });
    expect(model.boxes.has('b')).toBe(false);
    expect(told.at(-1)).toBe('gone b');
    expect(model.boxes.size).toBe(1);
    await settle();
  });
});

describe('PageBoxes failed writes', () => {
  const down = () => new ApiError(500, { error: 'internal' });

  it('a failed move is still due when the document saves while it is out', async () => {
    const model = await loaded(box('a'));
    const out = deferred<Box>();
    calls.geometry.mockReturnValueOnce(out.promise).mockImplementation(savedGeometry);
    calls.doc.mockImplementation(savedDoc);
    move(model, 'a', { x: 48, y: 16 });
    await vi.waitFor(() => expect(calls.geometry).toHaveBeenCalledTimes(1));
    model.typed('a', para('mine'), false);
    model.left('a', false);
    out.reject(down());
    await settle();

    saver.retryAll();
    await vi.waitFor(() => expect(calls.geometry).toHaveBeenCalledTimes(2));
    expect(calls.geometry.mock.calls[1]).toEqual(['a', { x: 48, y: 16, width: null, z: 0, geomVersion: 0 }]);
    expect(calls.doc).toHaveBeenCalledTimes(1);
  });

  it('a failed document save is still due when a nudge comes while it is out', async () => {
    const model = await loaded(box('a'));
    const out = deferred<Box>();
    calls.doc.mockReturnValueOnce(out.promise).mockImplementation(savedDoc);
    calls.geometry.mockImplementation(savedGeometry);
    model.typed('a', para('mine'), false);
    model.left('a', false);
    await vi.waitFor(() => expect(calls.doc).toHaveBeenCalledTimes(1));
    model.nudge(['a'], (b) => ({ x: b.x + 8, y: b.y }));
    out.reject(down());
    await settle();

    saver.retryAll();
    await vi.waitFor(() => expect(calls.doc).toHaveBeenCalledTimes(2));
    expect(calls.doc.mock.calls[1]).toEqual(['a', { doc: para('mine'), docVersion: 0 }]);
    await vi.waitFor(() => expect(calls.geometry).toHaveBeenCalledTimes(1));
  });

  it('a create that failed goes again with the next thing typed', async () => {
    const model = await loaded();
    const draft = model.draft({ x: 8, y: 8 });
    calls.create.mockRejectedValueOnce(down()).mockImplementation(made);
    model.typed(draft.id, para('H'), false);
    await vi.waitFor(() => expect(calls.create).toHaveBeenCalledTimes(1));
    await settle();

    model.typed(draft.id, para('Hi'), false);
    model.left(draft.id, false);
    await vi.waitFor(() => expect(calls.create).toHaveBeenCalledTimes(2));
    expect(calls.create.mock.calls[1][0]).toMatchObject({ id: draft.id, doc: para('Hi') });
    await settle();
    expect(unconfirmed(model).length).toBe(0);
  });

  it('the page closing sends what is waiting and what failed', async () => {
    const model = await loaded(box('a'));
    calls.geometry.mockRejectedValueOnce(new ApiError(503, { error: 'unavailable' })).mockImplementation(savedGeometry);
    calls.create.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockImplementation(made);
    calls.doc.mockImplementation(savedDoc);
    move(model, 'a', { x: 48, y: 16 });
    const draft = model.draft({ x: 200, y: 200 });
    model.typed(draft.id, para('Not saved yet'), false);
    await vi.waitFor(() => {
      expect(calls.geometry).toHaveBeenCalledTimes(1);
      expect(calls.create).toHaveBeenCalledTimes(1);
    });
    await settle();
    model.typed('a', para('a, edited'), false);

    model.close();
    await vi.waitFor(() => {
      expect(calls.geometry).toHaveBeenCalledTimes(2);
      expect(calls.create).toHaveBeenCalledTimes(2);
      expect(calls.doc).toHaveBeenCalledTimes(1);
    });
    await settle();
    expect(saver.hasAnyPending()).toBe(false);
    expect(calls.doc.mock.calls[0]).toEqual(['a', { doc: para('a, edited'), docVersion: 0 }]);
  });

  it('a failure that may pass is tried again after 1 s, then 2 s; a refusal waits for the next change', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    try {
      const model = await loaded(box('a'));
      calls.geometry
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockRejectedValueOnce(new ApiError(503, { error: 'unavailable' }))
        .mockImplementation(savedGeometry);
      move(model, 'a', { x: 48, y: 16 });
      await vi.advanceTimersByTimeAsync(0);
      expect(calls.geometry).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(RETRY_MS[0]);
      expect(calls.geometry).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(RETRY_MS[1] - 1);
      expect(calls.geometry).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(1);
      expect(calls.geometry).toHaveBeenCalledTimes(3);
      expect(model.boxes.get('a')).toMatchObject({ x: 48, geomVersion: 1 });

      calls.doc.mockRejectedValue(new ApiError(413, { error: 'too_large' }));
      model.typed('a', para('far too much'), false);
      model.left('a', false);
      await vi.advanceTimersByTimeAsync(0);
      expect(calls.doc).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(RETRY_MS[4] * 2);
      expect(calls.doc).toHaveBeenCalledTimes(1);
      // Kept here as typed, and marked
      expect(model.boxes.get('a')?.doc).toEqual(para('far too much'));
      expect(saver.refusal('a')).toBe('too_large');
      expect(saver.status).toBe('unsaved');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('PageBoxes and the saver', () => {
  const offline = () => new TypeError('Failed to fetch');
  const fake = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });

  it('never sends live mid-drag geometry: a failed move goes again from where it was dropped, the drag once it is let go', async () => {
    fake();
    try {
      const model = await loaded(box('a'));
      calls.geometry.mockRejectedValueOnce(offline()).mockImplementation(savedGeometry);
      move(model, 'a', { x: 48, y: 16 });
      await vi.advanceTimersByTimeAsync(0);
      expect(calls.geometry).toHaveBeenCalledTimes(1);
      // Dragged on while that retry comes due
      const held = model.hold(['a']);
      model.place('a', { x: 400, y: 304 });
      await vi.advanceTimersByTimeAsync(RETRY_MS[0]);
      expect(calls.geometry.mock.calls[1]).toEqual(['a', { x: 48, y: 16, width: null, z: 0, geomVersion: 0 }]);
      expect(model.boxes.get('a')).toMatchObject({ x: 400, y: 304, geomVersion: 1 });
      await vi.advanceTimersByTimeAsync(5000);
      expect(calls.geometry).toHaveBeenCalledTimes(2);
      model.drop('move', held);
      await vi.advanceTimersByTimeAsync(0);
      expect(calls.geometry.mock.calls[2]).toEqual(['a', { x: 400, y: 304, width: null, z: 0, geomVersion: 1 }]);
      expect(calls.geometry).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a stale move answered during a drag leaves the box under the pointer, and shows the server’s copy once the drag ends where it began', async () => {
    const model = await loaded(box('a'));
    const out = deferred<Box>();
    calls.geometry.mockReturnValueOnce(out.promise);
    move(model, 'a', { x: 48, y: 16 });
    await vi.waitFor(() => expect(calls.geometry).toHaveBeenCalledTimes(1));
    const held = model.hold(['a']);
    // The same field changed elsewhere: the server's copy wins, but not from under the pointer
    out.reject(stale(box('a', { x: 304, geomVersion: 1 })));
    await settle();
    expect(model.boxes.get('a')).toMatchObject({ x: 48, y: 16 });
    model.drop('move', held);
    expect(model.boxes.get('a')).toMatchObject({ x: 304, geomVersion: 1 });
    await settle();
    expect(calls.geometry).toHaveBeenCalledTimes(1);
  });

  it('a create’s late answer doesn’t replace a newer copy heard for that box', async () => {
    const model = await loaded();
    const draft = model.draft({ x: 8, y: 8 });
    const out = deferred<Box>();
    calls.create.mockReturnValueOnce(out.promise);
    model.typed(draft.id, para('first'), false);
    await vi.waitFor(() => expect(calls.create).toHaveBeenCalledTimes(1));
    // Its own event, then another tab's edit, both heard before the answer
    hear(upsert(box(draft.id, { x: 8, y: 8, doc: para('first') })));
    hear(upsert(box(draft.id, { x: 8, y: 8, doc: para('first, then theirs'), docVersion: 1 })));
    out.resolve(box(draft.id, { x: 8, y: 8, doc: para('first') }));
    await settle();
    expect(model.boxes.get(draft.id)).toMatchObject({ doc: para('first, then theirs'), docVersion: 1 });
    expect(calls.create).toHaveBeenCalledTimes(1);
    expect(calls.doc).not.toHaveBeenCalled();
  });

  it('the page closing deletes a box left empty instead of saving it empty', async () => {
    const model = await loaded(box('a'), box('b'), box('c'));
    calls.remove.mockResolvedValue({ ok: true });
    calls.doc.mockImplementation(savedDoc);
    // Emptied and still being typed in when the page is switched by keyboard
    model.typed('a', { type: 'doc', content: [{ type: 'paragraph' }] }, true);
    // Emptied a while ago (saved so), and still focused
    model.typed('c', { type: 'doc', content: [{ type: 'paragraph' }] }, true);
    await saver.flush('c');
    expect(calls.doc).toHaveBeenCalledTimes(1);
    model.close('c');
    await vi.waitFor(() => expect(calls.remove.mock.calls.map((c) => c[0]).sort()).toEqual(['a', 'c']));
    await settle();
    expect(calls.doc).toHaveBeenCalledTimes(1);
    expect(saver.hasAnyPending()).toBe(false);
  });

  it('what the saver still holds for the page shows over the server’s copy when it loads (a reload)', async () => {
    for (const fn of [calls.create, calls.doc, calls.geometry, calls.remove]) fn.mockRejectedValue(offline());
    saver.queueDoc(box('a'), para('typed before the reload'));
    saver.createBox({ id: 'n', pageId: PAGE, x: 304, y: 40, width: null, z: 2, doc: para('made before the reload') });
    saver.queueGeometry(box('b'), { x: 64, y: 16, width: null, z: 0 });
    saver.removeBox(box('c'));
    await settle();
    const model = await loaded(box('a'), box('b'), box('c'));
    expect(model.boxes.get('a')).toMatchObject({ doc: para('typed before the reload'), docVersion: 0 });
    expect(model.boxes.get('b')).toMatchObject({ x: 64, doc: para('b') });
    expect(model.boxes.has('c')).toBe(false);
    expect(model.boxes.get('n')).toMatchObject({ x: 304, y: 40, z: 2, doc: para('made before the reload') });
    // A newer copy from elsewhere doesn't replace what waits here
    hear(upsert(box('a', { docVersion: 1, doc: para('theirs') })));
    expect(model.boxes.get('a')?.doc).toEqual(para('typed before the reload'));
  });

  it('Keep this copy clears the mark at once and on the server; a Keep elsewhere clears it here', async () => {
    const model = await loaded(box('c', { conflictOf: 'a' }), box('d', { conflictOf: 'a' }));
    calls.keep.mockImplementation(async (id: string) => box(id, { conflictOf: null }));
    model.keep('c');
    expect(model.boxes.get('c')?.conflictOf).toBeNull();
    await vi.waitFor(() => expect(calls.keep).toHaveBeenCalledWith('c'));
    // Its event carries no newer version: the mark stays gone
    hear(upsert(box('c', { conflictOf: null })));
    expect(model.boxes.get('c')?.conflictOf).toBeNull();
    // Kept in another tab
    hear(upsert(box('d', { conflictOf: null })));
    expect(model.boxes.get('d')?.conflictOf).toBeNull();
    await settle();
    expect(saver.hasAnyPending()).toBe(false);
  });

  it('a Keep the server refuses puts the mark back and says so', async () => {
    const { snackbar } = await import('../src/ui/snackbar.svelte.ts');
    snackbar.dismiss();
    const model = await loaded(box('c', { conflictOf: 'a' }));
    calls.keep.mockRejectedValue(new ApiError(409, { error: 'conflict' }));
    model.keep('c');
    expect(model.boxes.get('c')?.conflictOf).toBeNull();
    await vi.waitFor(() => expect(calls.keep).toHaveBeenCalledWith('c'));
    await settle();
    expect(model.boxes.get('c')?.conflictOf).toBe('a');
    expect(snackbar.message).toBe('Couldn’t keep this copy.');
    expect(saver.hasAnyPending()).toBe(false);
  });

  it('a page model let go is told nothing more', async () => {
    const model = await loaded(box('a'));
    model.close();
    hear(upsert(box('a', { x: 500, geomVersion: 1 })));
    expect(model.boxes.get('a')?.x).toBe(16);
  });
});

describe('a width set from the keyboard', () => {
  it('sets the width of each box, saves it, and steps in a row are one op to undo', async () => {
    const model = await loaded(box('a', { width: 200 }), box('b'));
    calls.geometry.mockImplementation(savedGeometry);
    model.measure = (id) => (id === 'b' ? 150 : null);
    model.widen(['a', 'b'], (w) => w + 8);
    expect(model.boxes.get('a')!.width).toBe(208);
    // A box without a set width starts from the width it shows at
    expect(model.boxes.get('b')!.width).toBe(158);
    model.widen(['a', 'b'], (w) => w + 8);
    expect(model.boxes.get('a')!.width).toBe(216);
    await vi.waitFor(() => expect(calls.geometry.mock.calls.some(([id, g]) => id === 'a' && g.width === 216)).toBe(true));
    model.undo();
    expect(model.boxes.get('a')!.width).toBe(200);
    expect(model.boxes.get('b')!.width).toBeNull();
  });
});
