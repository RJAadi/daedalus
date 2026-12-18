import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Box } from '@daedalus/shared';

const calls = vi.hoisted(() => ({
  create: vi.fn(),
  geometry: vi.fn(),
  doc: vi.fn(),
  remove: vi.fn(),
  content: vi.fn(),
}));

vi.mock('../src/lib/api.ts', async (original) => {
  const real = await original<typeof import('../src/lib/api.ts')>();
  return {
    ...real,
    api: {
      ...real.api,
      pages: { ...real.api.pages, content: calls.content },
      boxes: { ...real.api.boxes, create: calls.create, geometry: calls.geometry, doc: calls.doc, remove: calls.remove },
    },
  };
});

const { ApiError } = await import('../src/lib/api.ts');
const { PageBoxes } = await import('../src/page/boxes.svelte.ts');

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

async function loaded(...boxes: Box[]) {
  calls.content.mockResolvedValue({ page: {}, boxes, diagrams: [] });
  const model = new PageBoxes(PAGE);
  await model.load();
  return model;
}

/** Let every pending write settle. */
const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  for (const fn of Object.values(calls)) fn.mockReset();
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
    expect(model.unsaved.size).toBe(0);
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
    model.apply({ type: 'delete', entity: 'box', id: 'a' });
    model.apply({ type: 'delete', entity: 'box', id: 'b' });
    await settle();
    expect([...model.boxes.keys()].sort()).toEqual(['a', 'b']);
    // A later delete from elsewhere does remove one
    model.apply({ type: 'delete', entity: 'box', id: 'a' });
    expect([...model.boxes.keys()]).toEqual(['b']);
  });

  it('events from elsewhere: a newer geometry moves a box, a newer document replaces its text, an older copy changes nothing', async () => {
    const model = await loaded(box('a', { geomVersion: 2, docVersion: 2 }));
    model.apply({ type: 'upsert', entity: 'box', data: box('a', { x: 500, geomVersion: 3, docVersion: 2 }) });
    expect(model.boxes.get('a')?.x).toBe(500);
    const newer = { type: 'doc' as const, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'theirs' }] }] };
    model.apply({ type: 'upsert', entity: 'box', data: box('a', { x: 500, geomVersion: 3, docVersion: 3, doc: newer }) });
    expect(model.boxes.get('a')?.doc).toEqual(newer);
    model.apply({ type: 'upsert', entity: 'box', data: box('a', { x: 1, geomVersion: 1, docVersion: 1 }) });
    expect(model.boxes.get('a')).toMatchObject({ x: 500, doc: newer });
    // Another page's box isn't this page's
    model.apply({ type: 'upsert', entity: 'box', data: box('z', { pageId: 'other' }) });
    expect(model.boxes.has('z')).toBe(false);
  });
});
