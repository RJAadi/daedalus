import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { ulid } from 'ulid';
import { makeApp, at, textDoc, codeDoc, findLive, type MakeAppResult } from './helpers.ts';
import * as notebooks from '../src/repo/notebooks.ts';
import * as sections from '../src/repo/sections.ts';
import * as pages from '../src/repo/pages.ts';
import type { Box, DocJSON, PageContent, ServerEvent } from '@daedalus/shared';

const MB = 1024 * 1024;
const JSON_HEADERS = { 'content-type': 'application/json' };

let ctx: MakeAppResult;
let sectionId: string;
let pageId: string;
let events: ServerEvent[];

beforeEach(() => {
  ctx = makeApp();
  const nb = notebooks.create(ctx.db, { name: 'Work', color: 'blue' }, at(0));
  sectionId = sections.create(ctx.db, { notebookId: nb.id, name: 'Infra', color: 'teal' }, at(0)).id;
  pageId = pages.create(ctx.db, { sectionId, title: 'Runbook' }, at(0)).id;
  events = [];
  ctx.bus.subscribe((event) => events.push(event));
});

afterEach(async () => {
  await ctx.close();
});

function boxBody(extra: Record<string, unknown> = {}) {
  return { id: ulid(), pageId, x: 16, y: 24, width: null, z: 0, doc: textDoc('hello'), ...extra };
}

function postBox(body: Record<string, unknown>) {
  return ctx.app.inject({ method: 'POST', url: '/api/boxes', payload: body });
}

async function createBox(extra: Record<string, unknown> = {}): Promise<Box> {
  const response = await postBox(boxBody(extra));
  expect(response.statusCode).toBe(200);
  return response.json<Box>();
}

function patchGeometry(id: string, body: Record<string, unknown>) {
  return ctx.app.inject({ method: 'PATCH', url: `/api/boxes/${id}/geometry`, payload: body });
}

function putDoc(id: string, doc: unknown, docVersion: number) {
  return ctx.app.inject({ method: 'PUT', url: `/api/boxes/${id}/doc`, payload: { doc, docVersion } });
}

function keep(id: string) {
  return ctx.app.inject({ method: 'POST', url: `/api/boxes/${id}/keep`, headers: JSON_HEADERS });
}

function deleteBox(id: string) {
  return ctx.app.inject({ method: 'DELETE', url: `/api/boxes/${id}`, headers: JSON_HEADERS });
}

async function content(id = pageId): Promise<PageContent> {
  const response = await ctx.app.inject({ method: 'GET', url: `/api/pages/${id}/content` });
  expect(response.statusCode).toBe(200);
  return response.json<PageContent>();
}

describe('box routes', () => {
  it('› POST twice with the same id returns the same box', async () => {
    const body = boxBody({ doc: textDoc('first') });
    const first = await postBox(body);
    expect(first.statusCode).toBe(200);
    const box = first.json<Box>();
    expect(box).toMatchObject({ id: body.id, pageId, x: 16, y: 24, width: null, z: 0, geomVersion: 1, docVersion: 1 });
    expect(box.doc).toEqual(textDoc('first'));
    expect(box.conflictOf).toBeNull();

    // A retry (the first response was lost) gets the stored box, not a second one
    const again = await postBox({ ...body, x: 400, doc: textDoc('second') });
    expect(again.statusCode).toBe(200);
    expect(again.json()).toEqual(box);
    expect((await content()).boxes).toEqual([box]);
    expect(findLive(ctx.db, 'second')).toEqual([]);
  });

  it('› POST with an id in use on another page → 409 id_in_use', async () => {
    const box = await createBox();
    const otherPage = pages.create(ctx.db, { sectionId, title: 'Other' }, at(1)).id;

    const response = await postBox(boxBody({ id: box.id, pageId: otherPage }));
    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({ error: 'id_in_use' });
    expect((await content(otherPage)).boxes).toEqual([]);
    expect((await content()).boxes).toEqual([box]);
  });

  it('› POST on a page that does not exist → 404', async () => {
    const response = await postBox(boxBody({ pageId: ulid() }));
    expect(response.statusCode).toBe(404);
    expect(response.json().error).toBe('not_found');
  });

  it('› geometry and doc 409s are independent', async () => {
    const box = await createBox();

    const moved = await patchGeometry(box.id, { x: 200, y: 40, width: 320, z: 2, geomVersion: 1 });
    expect(moved.statusCode).toBe(200);
    expect(moved.json()).toMatchObject({ x: 200, y: 40, width: 320, z: 2, geomVersion: 2, docVersion: 1 });

    // The move doesn't make a doc write carrying docVersion 1 stale
    const edited = await putDoc(box.id, textDoc('edited'), 1);
    expect(edited.statusCode).toBe(200);
    expect(edited.json()).toMatchObject({ x: 200, geomVersion: 2, docVersion: 2, doc: textDoc('edited') });

    // Stale writes of each kind: 409 with the current box, nothing written
    const staleMove = await patchGeometry(box.id, { x: 0, y: 0, width: null, z: 0, geomVersion: 1 });
    expect(staleMove.statusCode).toBe(409);
    expect(staleMove.json().error).toBe('stale');
    expect(staleMove.json().current).toMatchObject({ id: box.id, x: 200, geomVersion: 2, docVersion: 2 });

    const staleEdit = await putDoc(box.id, textDoc('stale'), 1);
    expect(staleEdit.statusCode).toBe(409);
    expect(staleEdit.json().error).toBe('stale');
    expect(staleEdit.json().current).toMatchObject({ id: box.id, geomVersion: 2, docVersion: 2, doc: textDoc('edited') });

    // The doc 409 left geometry alone: geomVersion 2 still moves the box
    const movedAgain = await patchGeometry(box.id, { x: 208, y: 40, width: 320, z: 2, geomVersion: 2 });
    expect(movedAgain.statusCode).toBe(200);
    expect(movedAgain.json()).toMatchObject({ x: 208, geomVersion: 3, docVersion: 2, doc: textDoc('edited') });
  });

  it('› geometry outside 0…100000 → 400', async () => {
    const box = await createBox();
    const response = await patchGeometry(box.id, { x: 100001, y: 0, width: null, z: 0, geomVersion: 1 });
    expect(response.statusCode).toBe(400);
    expect(response.json().error).toBe('invalid');
  });

  it('› width under 120 or over 100000 → 400 on create and move; nothing written', async () => {
    const box = await createBox({ width: 320 });
    events.length = 0;
    for (const width of [1, 119, 119.5, 100001, 1e300]) {
      const create = await postBox(boxBody({ width }));
      expect(create.statusCode).toBe(400);
      expect(create.json().error).toBe('invalid');

      const move = await patchGeometry(box.id, { x: 0, y: 0, width, z: 0, geomVersion: 1 });
      expect(move.statusCode).toBe(400);
      expect(move.json().error).toBe('invalid');
    }
    expect((await content()).boxes).toEqual([box]);
    expect(events).toEqual([]);

    // The bounds themselves are set widths; null stays automatic
    for (const [width, geomVersion] of [[120, 1], [100000, 2], [null, 3]] as const) {
      const move = await patchGeometry(box.id, { x: 0, y: 0, width, z: 0, geomVersion });
      expect(move.statusCode).toBe(200);
      expect(move.json<Box>().width).toBe(width);
    }
    expect((await postBox(boxBody({ width: 120 }))).statusCode).toBe(200);
  });

  it('› doc over 5 MB returns 413', async () => {
    const box = await createBox();
    // JSON just over 5 MB, so the request itself is under the 6 MB body limit
    const big = codeDoc('x'.repeat(5 * MB));
    expect(Buffer.byteLength(JSON.stringify(big))).toBeGreaterThan(5 * MB);

    const edit = await putDoc(box.id, big, 1);
    expect(edit.statusCode).toBe(413);
    expect(edit.json()).toEqual({ error: 'too_large' });
    expect((await content()).boxes).toEqual([box]);

    const create = await postBox(boxBody({ doc: big }));
    expect(create.statusCode).toBe(413);
    expect(create.json()).toEqual({ error: 'too_large' });
    expect((await content()).boxes).toEqual([box]);
  });

  it('› a request over the body limit also answers too_large', async () => {
    const box = await createBox();
    const response = await putDoc(box.id, codeDoc('x'.repeat(7 * MB)), 1);
    expect(response.statusCode).toBe(413);
    expect(response.json()).toEqual({ error: 'too_large' });
    expect((await content()).boxes).toEqual([box]);
  });

  it('› a 20,000-line log in a code block saves', async () => {
    const box = await createBox();
    const log = Array.from({ length: 20000 }, (_, i) => `2026-12-18T10:00:00Z INFO worker[${i}] request done in ${i % 97} ms`).join('\n');
    const response = await putDoc(box.id, codeDoc(log, 'plain'), 1);
    expect(response.statusCode).toBe(200);
    const saved = response.json<Box>();
    expect((saved.doc.content![0] as { content: Array<{ text: string }> }).content[0].text).toBe(log);
  });

  it("› writes to a trashed page's boxes succeed", async () => {
    const box = await createBox({ doc: textDoc('before') });
    const trashed = await ctx.app.inject({ method: 'DELETE', url: `/api/pages/${pageId}`, headers: JSON_HEADERS });
    expect(trashed.statusCode).toBe(200);

    const created = await postBox(boxBody({ doc: textDoc('typed after the delete') }));
    expect(created.statusCode).toBe(200);
    const moved = await patchGeometry(box.id, { x: 64, y: 64, width: null, z: 1, geomVersion: 1 });
    expect(moved.statusCode).toBe(200);
    const edited = await putDoc(box.id, textDoc('edited in Trash'), 1);
    expect(edited.statusCode).toBe(200);
    const kept = await keep(created.json<Box>().id);
    expect(kept.statusCode).toBe(200);

    // The page is in Trash, its content still loads, with the edits
    const page = await content();
    expect(page.page.deletedAt).not.toBeNull();
    expect(page.boxes.map((b) => b.id).sort()).toEqual([box.id, created.json<Box>().id].sort());
    expect(page.boxes.find((b) => b.id === box.id)).toMatchObject({ x: 64, doc: textDoc('edited in Trash') });

    const removed = await deleteBox(created.json<Box>().id);
    expect(removed.statusCode).toBe(200);
    expect((await content()).boxes.map((b) => b.id)).toEqual([box.id]);
  });

  it('› invalid doc (unknown node) → 400', async () => {
    const box = await createBox();
    const bad = { type: 'doc', content: [{ type: 'marquee', content: [{ type: 'text', text: 'hi' }] }] };

    const edit = await putDoc(box.id, bad, 1);
    expect(edit.statusCode).toBe(400);
    expect(edit.json().error).toBe('invalid');

    const create = await postBox(boxBody({ doc: bad }));
    expect(create.statusCode).toBe(400);
    expect(create.json().error).toBe('invalid');

    // Not a doc at all fails the body schema the same way
    const notDoc = await putDoc(box.id, { type: 'paragraph' }, 1);
    expect(notDoc.statusCode).toBe(400);
    expect(notDoc.json().error).toBe('invalid');

    expect((await content()).boxes).toEqual([box]);
  });

  it('› POST with conflictOf stores it and /keep clears it', async () => {
    const original = await createBox({ doc: textDoc('server text') });
    const copy = await createBox({ x: 400, doc: textDoc('local text'), conflictOf: original.id });
    expect(copy.conflictOf).toBe(original.id);
    expect((await content()).boxes.find((b) => b.id === copy.id)?.conflictOf).toBe(original.id);

    ctx.clock.advance(60_000);
    const kept = await keep(copy.id);
    expect(kept.statusCode).toBe(200);
    expect(kept.json()).toMatchObject({ id: copy.id, conflictOf: null, geomVersion: 1, docVersion: 1 });
    expect(kept.json<Box>().updatedAt).not.toBe(copy.updatedAt);
    expect(events).toContainEqual({ type: 'upsert', entity: 'box', data: kept.json() });
    expect((await content()).boxes.find((b) => b.id === copy.id)?.conflictOf).toBeNull();

    const missing = await keep(ulid());
    expect(missing.statusCode).toBe(404);
  });

  it('› writes emit box upserts with the stored box', async () => {
    const box = await createBox();
    const moved = await patchGeometry(box.id, { x: 32, y: 32, width: null, z: 0, geomVersion: 1 });
    const edited = await putDoc(box.id, textDoc('edited'), 1);
    expect(events).toEqual([
      { type: 'upsert', entity: 'box', data: box },
      { type: 'upsert', entity: 'box', data: moved.json() },
      { type: 'upsert', entity: 'box', data: edited.json() },
    ]);

    // Refused writes emit nothing
    events.length = 0;
    await putDoc(box.id, textDoc('stale'), 1);
    await patchGeometry(box.id, { x: 0, y: 0, width: null, z: 0, geomVersion: 1 });
    expect(events).toEqual([]);
  });

  it('› DELETE emits delete', async () => {
    const box = await createBox({ doc: textDoc('soon gone') });
    const kept = await createBox();
    events.length = 0;

    const response = await deleteBox(box.id);
    expect(response.statusCode).toBe(200);
    expect(events).toEqual([{ type: 'delete', entity: 'box', id: box.id }]);
    expect((await content()).boxes).toEqual([kept]);
    expect(findLive(ctx.db, 'gone')).toEqual([]);

    const again = await deleteBox(box.id);
    expect(again.statusCode).toBe(404);
    expect(events).toHaveLength(1);
  });

  it('› unknown box ids → 404 for geometry, doc, keep and delete', async () => {
    const id = ulid();
    expect((await patchGeometry(id, { x: 0, y: 0, width: null, z: 0, geomVersion: 1 })).statusCode).toBe(404);
    expect((await putDoc(id, textDoc('x'), 1)).statusCode).toBe(404);
    expect((await keep(id)).statusCode).toBe(404);
    expect((await deleteBox(id)).statusCode).toBe(404);
    expect(events).toEqual([]);
  });

  it('› box text is searchable after a doc save', async () => {
    const box = await createBox();
    const doc: DocJSON = codeDoc('kubectl rollout restart deploy/api');
    await putDoc(box.id, doc, 1);
    expect(findLive(ctx.db, 'rollout')).toEqual([{ pageId, boxId: box.id }]);
  });
});
