import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { ulid } from 'ulid';
import { makeApp, at, findLive, textDoc, type MakeAppResult } from './helpers.ts';
import * as notebooks from '../src/repo/notebooks.ts';
import * as sections from '../src/repo/sections.ts';
import * as pages from '../src/repo/pages.ts';
import { labelsFromXml } from '../src/diagrams/labels.ts';
import { exportZip, restoreZip, backupDirFor } from '../src/backup/backup.ts';
import { join } from 'node:path';
import type { Box, DiagramFull, DiagramMeta, DocJSON, ServerEvent } from '@daedalus/shared';

const MB = 1024 * 1024;
const JSON_HEADERS = { 'content-type': 'application/json' };
const PLAIN_DRAWIO = readFileSync(new URL('./fixtures/plain.drawio', import.meta.url), 'utf8');
const COMPRESSED_DRAWIO = readFileSync(new URL('./fixtures/compressed.drawio', import.meta.url), 'utf8');
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>';
const SVG_V2 = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20"/></svg>';
// Global Constraints: the preview is served with exactly this policy
const PREVIEW_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; sandbox";

let ctx: MakeAppResult;
let pageId: string;
let events: ServerEvent[];

beforeEach(() => {
  ctx = makeApp();
  const nb = notebooks.create(ctx.db, { name: 'Work', color: 'blue' }, at(0));
  const s = sections.create(ctx.db, { notebookId: nb.id, name: 'Infra', color: 'teal' }, at(0));
  pageId = pages.create(ctx.db, { sectionId: s.id, title: 'Runbook' }, at(0)).id;
  events = [];
  ctx.bus.subscribe((event) => events.push(event));
});

afterEach(async () => {
  await ctx.close();
});

function createDiagram(body: { id: string; xml: string; svg: string }) {
  return ctx.app.inject({ method: 'POST', url: '/api/diagrams', payload: body });
}

function getDiagram(id: string) {
  return ctx.app.inject({ method: 'GET', url: `/api/diagrams/${id}` });
}

function saveDiagram(id: string, body: { xml: string; svg: string; version: number }) {
  return ctx.app.inject({ method: 'PUT', url: `/api/diagrams/${id}`, payload: body });
}

function putDraft(id: string, xml: string, baseVersion: number = 1) {
  return putDraftBody(id, { xml, baseVersion });
}

function putDraftBody(id: string, body: Record<string, unknown>) {
  return ctx.app.inject({ method: 'PUT', url: `/api/diagrams/${id}/draft`, payload: body });
}

function deleteDraft(id: string) {
  return ctx.app.inject({ method: 'DELETE', url: `/api/diagrams/${id}/draft`, headers: JSON_HEADERS });
}

function preview(id: string, headers: Record<string, string> = {}) {
  return ctx.app.inject({ method: 'GET', url: `/api/diagrams/${id}/preview.svg`, headers });
}

const diagramDoc = (...diagramIds: string[]): DocJSON => ({
  type: 'doc',
  content: diagramIds.map((diagramId) => ({ type: 'diagram', attrs: { diagramId } })),
});

async function boxWith(doc: DocJSON): Promise<Box> {
  const response = await ctx.app.inject({
    method: 'POST',
    url: '/api/boxes',
    payload: { id: ulid(), pageId, x: 0, y: 0, width: null, z: 0, doc },
  });
  expect(response.statusCode).toBe(200);
  return response.json<Box>();
}

describe('diagram routes', () => {
  it('› create, save with version, stale save → 409', async () => {
    const id = ulid();
    const created = await createDiagram({ id, xml: PLAIN_DRAWIO, svg: SVG });
    expect(created.statusCode).toBe(200);
    const meta = created.json<DiagramMeta>();
    expect(meta).toEqual({ id, version: 1, hasDraft: false, createdAt: meta.createdAt, updatedAt: meta.createdAt });
    expect(events).toEqual([{ type: 'upsert', entity: 'diagram', data: meta }]);

    const full = await getDiagram(id);
    expect(full.statusCode).toBe(200);
    expect(full.json<DiagramFull>()).toEqual({ ...meta, xml: PLAIN_DRAWIO, draftXml: null, draftBaseVersion: null });

    ctx.clock.advance(60_000);
    const saved = await saveDiagram(id, { xml: COMPRESSED_DRAWIO, svg: SVG_V2, version: 1 });
    expect(saved.statusCode).toBe(200);
    const v2 = saved.json<DiagramMeta>();
    expect(v2).toMatchObject({ id, version: 2, hasDraft: false, createdAt: meta.createdAt });
    expect(v2.updatedAt).not.toBe(meta.updatedAt);
    expect(events.at(-1)).toEqual({ type: 'upsert', entity: 'diagram', data: v2 });

    // Another tab still holds version 1: 409 with the current metadata, nothing written
    events.length = 0;
    const stale = await saveDiagram(id, { xml: '<mxfile stale="1"/>', svg: SVG, version: 1 });
    expect(stale.statusCode).toBe(409);
    expect(stale.json()).toEqual({ error: 'stale', current: v2 });
    expect((await getDiagram(id)).json<DiagramFull>().xml).toBe(COMPRESSED_DRAWIO);
    expect(events).toEqual([]);

    // Create is idempotent on id: a retry gets the stored metadata
    const retry = await createDiagram({ id, xml: '<mxfile other="1"/>', svg: SVG });
    expect(retry.statusCode).toBe(200);
    expect(retry.json()).toEqual(v2);
    expect((await getDiagram(id)).json<DiagramFull>().xml).toBe(COMPRESSED_DRAWIO);
  });

  it('› unknown diagram ids → 404', async () => {
    const id = ulid();
    expect((await getDiagram(id)).statusCode).toBe(404);
    expect((await saveDiagram(id, { xml: '<mxfile/>', svg: SVG, version: 1 })).statusCode).toBe(404);
    expect((await putDraft(id, '<mxfile/>')).statusCode).toBe(404);
    expect((await deleteDraft(id)).statusCode).toBe(404);
    expect((await preview(id)).statusCode).toBe(404);
    expect(events).toEqual([]);
  });

  it('› draft put/get/delete; save clears draft', async () => {
    const id = ulid();
    await createDiagram({ id, xml: PLAIN_DRAWIO, svg: SVG });
    events.length = 0;

    const put = await putDraft(id, '<mxfile draft="1"/>');
    expect(put.statusCode).toBe(200);
    expect(put.json()).toMatchObject({ id, version: 1, hasDraft: true });
    expect(events).toEqual([{ type: 'upsert', entity: 'diagram', data: put.json() }]);
    expect((await getDiagram(id)).json<DiagramFull>()).toMatchObject({
      xml: PLAIN_DRAWIO,
      draftXml: '<mxfile draft="1"/>',
      draftBaseVersion: 1,
      hasDraft: true,
      version: 1,
    });

    const cleared = await deleteDraft(id);
    expect(cleared.statusCode).toBe(200);
    expect(cleared.json()).toMatchObject({ id, version: 1, hasDraft: false });
    expect((await getDiagram(id)).json<DiagramFull>()).toMatchObject({ draftXml: null, draftBaseVersion: null, hasDraft: false });

    await putDraft(id, '<mxfile draft="2"/>');
    const saved = await saveDiagram(id, { xml: '<mxfile saved="1"/>', svg: SVG_V2, version: 1 });
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toMatchObject({ version: 2, hasDraft: false });
    expect((await getDiagram(id)).json<DiagramFull>()).toMatchObject({
      xml: '<mxfile saved="1"/>',
      draftXml: null,
      draftBaseVersion: null,
      hasDraft: false,
    });
  });

  it('› a draft keeps the version it was based on, even after a newer save', async () => {
    const id = ulid();
    await createDiagram({ id, xml: PLAIN_DRAWIO, svg: SVG });
    await saveDiagram(id, { xml: '<mxfile saved="1"/>', svg: SVG_V2, version: 1 });

    // An editor opened at version 1 writes its draft after version 2 landed
    const put = await putDraft(id, '<mxfile draft="old"/>', 1);
    expect(put.statusCode).toBe(200);
    expect(put.json()).toMatchObject({ version: 2, hasDraft: true });
    expect((await getDiagram(id)).json<DiagramFull>()).toMatchObject({
      xml: '<mxfile saved="1"/>',
      version: 2,
      draftXml: '<mxfile draft="old"/>',
      draftBaseVersion: 1,
    });

    // The latest draft's base replaces the earlier one
    await putDraft(id, '<mxfile draft="new"/>', 2);
    expect((await getDiagram(id)).json<DiagramFull>()).toMatchObject({ draftXml: '<mxfile draft="new"/>', draftBaseVersion: 2 });
  });

  it('› a draft base version that is missing, not a positive integer, or above the current version → 400; nothing written', async () => {
    const id = ulid();
    await createDiagram({ id, xml: PLAIN_DRAWIO, svg: SVG });
    await putDraft(id, '<mxfile draft="kept"/>', 1);
    events.length = 0;

    const xml = '<mxfile draft="bad"/>';
    for (const body of [{ xml }, ...[0, -1, 1.5, '1', null, 2].map((baseVersion) => ({ xml, baseVersion }))]) {
      const response = await putDraftBody(id, body);
      expect(response.statusCode, JSON.stringify(body)).toBe(400);
      expect(response.json(), JSON.stringify(body)).toMatchObject({ error: 'invalid' });
    }
    expect((await putDraft(id, xml, 2)).json()).toEqual({
      error: 'invalid',
      issues: [{ path: ['baseVersion'], message: 'baseVersion is above the current version (1)' }],
    });
    expect((await getDiagram(id)).json<DiagramFull>()).toMatchObject({ draftXml: '<mxfile draft="kept"/>', draftBaseVersion: 1 });
    expect(events).toEqual([]);
  });

  it('› preview.svg has the Global Constraints CSP, nosniff, image/svg+xml and an ETag of the version and save time', async () => {
    const id = ulid();
    const meta = (await createDiagram({ id, xml: PLAIN_DRAWIO, svg: SVG })).json<DiagramMeta>();
    const etag1 = `"1-${Date.parse(meta.updatedAt)}"`;

    const first = await preview(id);
    expect(first.statusCode).toBe(200);
    expect(first.headers['content-type']).toBe('image/svg+xml');
    expect(first.headers['content-security-policy']).toBe(PREVIEW_CSP);
    expect(first.headers['x-content-type-options']).toBe('nosniff');
    // Revalidated on every load, never cached for good (a restore can change it)
    expect(first.headers['cache-control']).toBe('private, no-cache');
    expect(first.headers['etag']).toBe(etag1);
    expect(first.body).toBe(SVG);

    // Unchanged → 304 without a body
    const notModified = await preview(id, { 'if-none-match': etag1 });
    expect(notModified.statusCode).toBe(304);
    expect(notModified.body).toBe('');
    expect(notModified.headers['etag']).toBe(etag1);

    ctx.clock.advance(1000);
    const v2 = (await saveDiagram(id, { xml: PLAIN_DRAWIO, svg: SVG_V2, version: 1 })).json<DiagramMeta>();
    const second = await preview(id, { 'if-none-match': etag1 });
    expect(second.statusCode).toBe(200);
    expect(second.headers['etag']).toBe(`"2-${Date.parse(v2.updatedAt)}"`);
    expect(second.headers['content-security-policy']).toBe(PREVIEW_CSP);
    expect(second.body).toBe(SVG_V2);
  });

  it('› a restore changes the ETag of a diagram whose version number is unchanged', async () => {
    const id = ulid();
    await createDiagram({ id, xml: PLAIN_DRAWIO, svg: SVG });
    const backup = exportZip(ctx.db, ctx.dataDir, ctx.clock.now());
    ctx.clock.advance(60_000);
    await saveDiagram(id, { xml: PLAIN_DRAWIO, svg: SVG_V2, version: 1 });
    // A browser has version 2 with SVG_V2 cached
    const cached = await preview(id);
    expect(cached.body).toBe(SVG_V2);
    const cachedTag = cached.headers['etag'] as string;

    // Back to version 1, then saved again: version 2 once more, with another picture
    ctx.clock.advance(60_000);
    restoreZip(ctx.db, ctx.dataDir, join(backupDirFor(ctx.dataDir), backup), ctx.clock.now());
    ctx.clock.advance(60_000);
    const svgV3 = '<svg xmlns="http://www.w3.org/2000/svg" width="30" height="30"/>';
    const saved = (await saveDiagram(id, { xml: PLAIN_DRAWIO, svg: svgV3, version: 1 })).json<DiagramMeta>();
    expect(saved.version).toBe(2);

    const revalidated = await preview(id, { 'if-none-match': cachedTag });
    expect(revalidated.statusCode).toBe(200);
    expect(revalidated.headers['etag']).not.toBe(cachedTag);
    expect(revalidated.body).toBe(svgV3);
  });

  it('› saving a diagram reindexes boxes that reference it (search finds a new label)', async () => {
    const id = ulid();
    await createDiagram({ id, xml: PLAIN_DRAWIO, svg: SVG });
    const box = await boxWith({ type: 'doc', content: [...textDoc('Architecture').content!, ...diagramDoc(id).content!] });
    expect(findLive(ctx.db, 'balancer')).toEqual([{ pageId, boxId: box.id }]);
    expect(findLive(ctx.db, 'ingress')).toEqual([]);

    const relabelled = PLAIN_DRAWIO.replace('Load balancer', 'Ingress gateway');
    const saved = await saveDiagram(id, { xml: relabelled, svg: SVG_V2, version: 1 });
    expect(saved.statusCode).toBe(200);
    expect(findLive(ctx.db, 'ingress')).toEqual([{ pageId, boxId: box.id }]);
    expect(findLive(ctx.db, 'balancer')).toEqual([]);
    // The box's own text stays in its row
    expect(findLive(ctx.db, 'architecture AND gateway')).toEqual([{ pageId, boxId: box.id }]);
  });

  it('› a box saved before its diagram exists is indexed when the diagram is created', async () => {
    const id = ulid();
    const box = await boxWith(diagramDoc(id));
    expect(findLive(ctx.db, 'aiplatform')).toEqual([]);
    await createDiagram({ id, xml: PLAIN_DRAWIO, svg: SVG });
    expect(findLive(ctx.db, 'aiplatform')).toEqual([{ pageId, boxId: box.id }]);
  });

  it('› box doc saves use the labels cached on the diagram row', async () => {
    const id = ulid();
    await createDiagram({ id, xml: PLAIN_DRAWIO, svg: SVG });
    const row = () => ctx.db.prepare('SELECT labels FROM diagram WHERE id = ?').get(id) as { labels: string };
    expect(row().labels).toBe(labelsFromXml(PLAIN_DRAWIO).join('\n'));

    // Take the labels out of the stored XML behind the repository's back: a box
    // save that still finds them read the cache, not the XML
    ctx.db.prepare("UPDATE diagram SET xml = '<mxfile/>' WHERE id = ?").run(id);
    const box = await boxWith(textDoc('first'));
    const saved = await ctx.app.inject({
      method: 'PUT',
      url: `/api/boxes/${box.id}/doc`,
      payload: { doc: diagramDoc(id), docVersion: 1 },
    });
    expect(saved.statusCode).toBe(200);
    expect(findLive(ctx.db, 'balancer')).toEqual([{ pageId, boxId: box.id }]);

    // A save recomputes the cache from the new XML
    await saveDiagram(id, { xml: COMPRESSED_DRAWIO, svg: SVG, version: 1 });
    expect(row().labels).toBe(labelsFromXml(COMPRESSED_DRAWIO).join('\n'));
  });

  it('› XML or SVG over 10 MB → 413; 10 MB each with escaping fits', async () => {
    const id = ulid();
    const over = '<mxfile>' + 'a'.repeat(10 * MB) + '</mxfile>';
    for (const body of [
      { id, xml: over, svg: SVG },
      { id, xml: PLAIN_DRAWIO, svg: `<svg>${'a'.repeat(10 * MB)}</svg>` },
    ]) {
      const response = await createDiagram(body);
      expect(response.statusCode).toBe(413);
      expect(response.json()).toEqual({ error: 'too_large' });
    }
    expect((await getDiagram(id)).statusCode).toBe(404);

    // Just under 10 MB each, quote-heavy so the JSON body is well past 20 MB
    const cell = '<mxCell id="c" value="v" style="s" parent="1"/>\n';
    const xml = `<mxfile>${cell.repeat(Math.floor((10 * MB - 20) / cell.length))}</mxfile>`;
    const svg = `<svg>${cell.repeat(Math.floor((10 * MB - 20) / cell.length))}</svg>`;
    expect(Buffer.byteLength(JSON.stringify({ id, xml, svg }))).toBeGreaterThan(21 * MB);
    const created = await createDiagram({ id, xml, svg });
    expect(created.statusCode).toBe(200);

    const saveOver = await saveDiagram(id, { xml: over, svg: SVG, version: 1 });
    expect(saveOver.statusCode).toBe(413);
    expect(saveOver.json()).toEqual({ error: 'too_large' });
    const draftOver = await putDraft(id, over);
    expect(draftOver.statusCode).toBe(413);
    expect(draftOver.json()).toEqual({ error: 'too_large' });
    expect((await getDiagram(id)).json<DiagramFull>()).toMatchObject({ version: 1, draftXml: null });

    const draft = await putDraft(id, xml);
    expect(draft.statusCode).toBe(200);
  });

  it('› page content lists the diagrams its boxes reference', async () => {
    const id = ulid();
    await createDiagram({ id, xml: PLAIN_DRAWIO, svg: SVG });
    await boxWith(diagramDoc(id));
    const response = await ctx.app.inject({ method: 'GET', url: `/api/pages/${pageId}/content` });
    expect(response.json().diagrams).toEqual([(await getDiagram(id)).json<DiagramFull>()].map(({ xml: _x, draftXml: _d, draftBaseVersion: _b, ...m }) => m));
  });
});
