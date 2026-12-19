import { afterEach, describe, expect, it, vi } from 'vitest';
import { UPLOAD_HEADER } from '@daedalus/shared';
import { api, ApiError, onSignedOut } from '../src/lib/api.ts';

function stubFetch(status = 200, body: unknown = { ok: true }) {
  const fetch = vi.fn(async () => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

type Call = [string, RequestInit | undefined];
const calls = (fetch: ReturnType<typeof stubFetch>) => fetch.mock.calls as unknown as Call[];

afterEach(() => {
  vi.unstubAllGlobals();
  onSignedOut(null);
});

describe('api mutations', () => {
  it('send a JSON {} body even when the route takes none', async () => {
    const fetch = stubFetch();
    await api.notebooks.remove('n1');
    await api.boxes.keep('b1');
    await api.trash.empty();
    await api.diagrams.dropDraft('d1');
    await api.security.signOutAll();
    for (const [, init] of calls(fetch)) {
      expect(init?.body).toBe('{}');
      expect(new Headers(init?.headers).get('content-type')).toBe('application/json');
      expect(new Headers(init?.headers).has(UPLOAD_HEADER)).toBe(false);
    }
    expect(calls(fetch).map(([url, init]) => `${init?.method} ${url}`)).toEqual([
      'DELETE /api/notebooks/n1',
      'POST /api/boxes/b1/keep',
      'POST /api/trash/empty',
      'DELETE /api/diagrams/d1/draft',
      'POST /api/security/signout-all',
    ]);
  });

  it('send the body each route takes, at its address', async () => {
    const fetch = stubFetch();
    const doc = { type: 'doc' as const, content: [] };
    await api.sections.create({ notebookId: 'n1', name: 'Identity', color: 'lavender' });
    await api.pages.patch('p 1', { version: 3, title: 'EKS to GCP federation' });
    await api.pages.move('p1', { sectionId: 's2', parentPageId: null, after: 'p0' });
    await api.notebooks.move('n2', { after: null });
    await api.sections.move('s2', { after: 's1' });
    await api.boxes.geometry('b1', { x: 16, y: 24, width: null, z: 2, geomVersion: 4 });
    await api.boxes.doc('b1', { doc, docVersion: 7 });
    await api.diagrams.save('d1', { xml: '<mxfile/>', svg: '<svg/>', version: 2 });
    await api.diagrams.saveDraft('d1', { xml: '<mxfile/>', baseVersion: 1 });
    await api.trash.restore('section', 's1');
    await api.settings.patch({ theme: { mode: 'dark' } });
    expect(calls(fetch).map(([url, init]) => `${init?.method} ${url} ${init?.body}`)).toEqual([
      'POST /api/sections {"notebookId":"n1","name":"Identity","color":"lavender"}',
      'PATCH /api/pages/p%201 {"version":3,"title":"EKS to GCP federation"}',
      'POST /api/pages/p1/move {"sectionId":"s2","parentPageId":null,"after":"p0"}',
      'POST /api/notebooks/n2/move {"after":null}',
      'POST /api/sections/s2/move {"after":"s1"}',
      'PATCH /api/boxes/b1/geometry {"x":16,"y":24,"width":null,"z":2,"geomVersion":4}',
      'PUT /api/boxes/b1/doc {"doc":{"type":"doc","content":[]},"docVersion":7}',
      'PUT /api/diagrams/d1 {"xml":"<mxfile/>","svg":"<svg/>","version":2}',
      'PUT /api/diagrams/d1/draft {"xml":"<mxfile/>","baseVersion":1}',
      'POST /api/trash/section/s1/restore {}',
      'PATCH /api/settings {"theme":{"mode":"dark"}}',
    ]);
  });

  it('send reads as GET with their query', async () => {
    const fetch = stubFetch(200, []);
    await api.bootstrap();
    await api.pages.content('p1');
    await api.search('--output text', { sectionId: 's 1' });
    expect(calls(fetch).map(([url, init]) => [url, init?.method ?? 'GET'])).toEqual([
      ['/api/bootstrap', 'GET'],
      ['/api/pages/p1/content', 'GET'],
      ['/api/search?q=--output+text&sectionId=s+1', 'GET'],
    ]);
  });

  it('send the two raw-body uploads with their own type and the upload header', async () => {
    const fetch = stubFetch();
    const png = new Blob([new Uint8Array([0x89, 0x50])], { type: 'image/png' });
    const zip = new Blob(['PK']);
    await api.assets.upload(png, 'Screen shot é.png');
    await api.backups.restore(zip);
    const [[assetUrl, asset], [restoreUrl, restore]] = calls(fetch);
    expect([assetUrl, asset?.method, restoreUrl, restore?.method]).toEqual(['/api/assets', 'POST', '/api/restore', 'POST']);
    const assetHeaders = new Headers(asset?.headers);
    expect(assetHeaders.get('content-type')).toBe('image/png');
    expect(assetHeaders.get(UPLOAD_HEADER)).toBe('1');
    expect(assetHeaders.get('x-filename')).toBe('Screen%20shot%20%C3%A9.png');
    expect(asset?.body).toBe(png);
    const restoreHeaders = new Headers(restore?.headers);
    expect(restoreHeaders.get('content-type')).toBe('application/zip');
    expect(restoreHeaders.get(UPLOAD_HEADER)).toBe('1');
    expect(restore?.body).toBe(zip);
  });

  it('give addresses for what the browser loads itself', () => {
    expect(api.diagrams.previewUrl('d1', '3-1734515000000')).toBe('/api/diagrams/d1/preview.svg?v=3-1734515000000');
    expect(api.assets.url('a1')).toBe('/api/assets/a1');
    expect(api.backups.downloadUrl('daedalus-20261218-030000.zip')).toBe('/api/backups/daedalus-20261218-030000.zip');
  });
});

describe('api errors', () => {
  it('a stale write rejects with ApiError { status, body }, the current row in the body', async () => {
    const current = { id: 'p1', title: 'Theirs', version: 5 };
    stubFetch(409, { error: 'stale', current });
    const err = await api.pages.patch('p1', { version: 4, title: 'Mine' }).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(409);
    expect(err.body).toEqual({ error: 'stale', current });
    expect(err.code).toBe('stale');
  });

  it('keep the issues of a 400 invalid and the code of a 413', async () => {
    stubFetch(400, { error: 'invalid', issues: [{ path: ['name'], message: 'Required' }] });
    await expect(api.notebooks.create({ name: '', color: 'blue' })).rejects.toMatchObject({
      status: 400,
      body: { error: 'invalid', issues: [{ path: ['name'], message: 'Required' }] },
    });
    stubFetch(413, { error: 'too_large' });
    await expect(api.boxes.doc('b1', { doc: { type: 'doc' }, docVersion: 1 })).rejects.toMatchObject({ status: 413, code: 'too_large' });
  });

  it('a body that is not an error body still rejects, as unknown', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>Bad gateway</html>', { status: 502 })));
    await expect(api.health()).rejects.toMatchObject({ status: 502, body: { error: 'unknown' } });
  });
});

describe('signed out', () => {
  it('a 401 unauthorized from any call tells the signed-out handler, and still rejects', async () => {
    const handler = vi.fn();
    onSignedOut(handler);
    stubFetch(401, { error: 'unauthorized' });
    await expect(api.bootstrap()).rejects.toMatchObject({ status: 401, code: 'unauthorized' });
    await expect(api.boxes.remove('b1')).rejects.toMatchObject({ status: 401, code: 'unauthorized' });
    expect(handler).toHaveBeenCalledTimes(2);
  });

  it('a wrong passcode is a 401 too, but not a sign-out', async () => {
    const handler = vi.fn();
    onSignedOut(handler);
    stubFetch(401, { error: 'invalid_passcode' });
    await expect(api.auth.login('nope')).rejects.toMatchObject({ code: 'invalid_passcode' });
    stubFetch(401, { error: 'invalid_current' });
    await expect(api.security.setPasscode({ current: 'x', next: 'yyyy' })).rejects.toMatchObject({ code: 'invalid_current' });
    expect(handler).not.toHaveBeenCalled();
  });

  it('keeps the wait a 429 gives', async () => {
    stubFetch(429, { error: 'rate_limited', retryAfterMs: 4000 });
    await expect(api.auth.login('nope')).rejects.toMatchObject({ status: 429, body: { error: 'rate_limited', retryAfterMs: 4000 } });
  });
});
