import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { makeApp, type MakeAppResult } from './helpers.ts';
import * as secretsRepo from '../src/repo/secrets.ts';
import { hashPasscode } from '../src/security/passcode.ts';
import type { Asset } from '@daedalus/shared';

const MB = 1024 * 1024;
// A 1×1 PNG
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64'
);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);
const GIF = Buffer.concat([Buffer.from('GIF89a'), Buffer.from([1, 0, 1, 0, 0, 0, 0, 0x3b])]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([4, 0, 0, 0]), Buffer.from('WEBPVP8 '), Buffer.alloc(8)]);

let ctx: MakeAppResult;

beforeEach(() => {
  ctx = makeApp();
});

afterEach(async () => {
  await ctx.close();
});

function upload(body: Buffer | string, headers: Record<string, string>) {
  return ctx.app.inject({
    method: 'POST',
    url: '/api/assets',
    headers: { 'x-daedalus-upload': '1', ...headers },
    payload: body,
  });
}

const assetFiles = () => {
  const dir = join(ctx.dataDir, 'assets');
  return existsSync(dir) ? readdirSync(dir) : [];
};
const assetRows = () => ctx.db.prepare('SELECT COUNT(*) AS n FROM asset').get() as { n: number };

describe('asset routes', () => {
  it('› PNG upload stored once by sha256 (second upload returns the same id)', async () => {
    const sha256 = createHash('sha256').update(PNG).digest('hex');
    const first = await upload(PNG, { 'content-type': 'image/png', 'x-filename': encodeURIComponent('shot.png') });
    expect(first.statusCode).toBe(200);
    const asset = first.json<Asset>();
    expect(asset).toMatchObject({ sha256, mime: 'image/png', size: PNG.byteLength, filename: 'shot.png' });
    expect(asset).not.toHaveProperty('owner');

    const again = await upload(PNG, { 'content-type': 'image/png', 'x-filename': encodeURIComponent('copy.png') });
    expect(again.statusCode).toBe(200);
    expect(again.json()).toEqual(asset);
    expect(assetFiles()).toEqual([sha256]);
    expect(assetRows()).toEqual({ n: 1 });
  });

  it('› text/html → 415', async () => {
    const html = '<!doctype html><script>alert(1)</script>';
    const refused = [
      await upload(html, { 'content-type': 'text/html' }),
      await upload(html, { 'content-type': 'application/json' }),
      await upload('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>', { 'content-type': 'image/svg+xml' }),
      // Labelled as an image, but the bytes are not one
      await upload(html, { 'content-type': 'image/png' }),
      await upload(Buffer.alloc(0), { 'content-type': 'image/png' }),
    ];
    // No Content-Type at all
    refused.push(
      await ctx.app.inject({ method: 'POST', url: '/api/assets', headers: { 'x-daedalus-upload': '1' }, payload: PNG })
    );
    for (const response of refused) {
      expect(response.statusCode).toBe(415);
      expect(response.json()).toEqual({ error: 'unsupported_type' });
    }
    expect(assetFiles()).toEqual([]);
    expect(assetRows()).toEqual({ n: 0 });
  });

  it('› the stored type comes from the bytes: PNG, JPEG, GIF and WebP', async () => {
    const cases: Array<[Buffer, Asset['mime']]> = [
      [PNG, 'image/png'],
      [JPEG, 'image/jpeg'],
      [GIF, 'image/gif'],
      [WEBP, 'image/webp'],
    ];
    for (const [bytes, mime] of cases) {
      const response = await upload(bytes, { 'content-type': mime });
      expect(response.statusCode).toBe(200);
      expect(response.json<Asset>().mime).toBe(mime);
    }
    // A JPEG sent as image/png is stored (and later served) as a JPEG
    const mislabelled = await upload(Buffer.concat([JPEG, Buffer.from([0])]), { 'content-type': 'image/png' });
    expect(mislabelled.statusCode).toBe(200);
    expect(mislabelled.json<Asset>().mime).toBe('image/jpeg');
  });

  it('› 26 MB → 413', async () => {
    const big = Buffer.concat([PNG, Buffer.alloc(26 * MB - PNG.byteLength)]);
    const response = await upload(big, { 'content-type': 'image/png' });
    expect(response.statusCode).toBe(413);
    expect(response.json()).toEqual({ error: 'too_large' });
    expect(assetFiles()).toEqual([]);
    expect(assetRows()).toEqual({ n: 0 });

    // 25 MB is the limit, not past it
    const limit = Buffer.concat([PNG, Buffer.alloc(25 * MB - PNG.byteLength)]);
    const accepted = await upload(limit, { 'content-type': 'image/png' });
    expect(accepted.statusCode).toBe(200);
    expect(accepted.json<Asset>().size).toBe(25 * MB);
  });

  it('› GET serves stored mime with nosniff and immutable caching', async () => {
    const asset = (await upload(GIF, { 'content-type': 'image/gif' })).json<Asset>();
    const response = await ctx.app.inject({ method: 'GET', url: `/api/assets/${asset.id}` });
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toBe('image/gif');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['cache-control']).toBe('private, max-age=31536000, immutable');
    expect(response.headers['content-length']).toBe(String(GIF.byteLength));
    expect(response.rawPayload).toEqual(GIF);

    const missing = await ctx.app.inject({ method: 'GET', url: '/api/assets/01JFZZZZZZZZZZZZZZZZZZZZZZ' });
    expect(missing.statusCode).toBe(404);
  });

  it('› X-Filename is URI-decoded; a missing one gets a name from the type; a malformed one → 400', async () => {
    const named = await upload(PNG, { 'content-type': 'image/png', 'x-filename': encodeURIComponent('Réseau diagram.png') });
    expect(named.json<Asset>().filename).toBe('Réseau diagram.png');

    const unnamed = await upload(JPEG, { 'content-type': 'image/jpeg' });
    expect(unnamed.json<Asset>().filename).toBe('image.jpg');

    const malformed = await upload(GIF, { 'content-type': 'image/gif', 'x-filename': '%E0%A4%A' });
    expect(malformed.statusCode).toBe(400);
    expect(malformed.json().error).toBe('invalid');
  });

  it('› an upload without the X-Daedalus-Upload header is refused', async () => {
    for (const headers of [{}, { 'x-daedalus-upload': '0' }]) {
      const response = await ctx.app.inject({
        method: 'POST',
        url: '/api/assets',
        headers: { 'content-type': 'image/png', ...headers },
        payload: PNG,
      });
      expect(response.statusCode).toBe(403);
      expect(response.json()).toEqual({ error: 'upload_header_required' });
    }
    expect(assetFiles()).toEqual([]);
  });

  it('› only POST /api/assets takes a non-JSON body', async () => {
    const headers = { 'content-type': 'image/png', 'x-daedalus-upload': '1' };
    for (const [method, url] of [
      ['POST', '/api/notebooks'],
      ['POST', '/api/boxes'],
      ['PUT', '/api/assets'],
      ['POST', '/api/assets/extra'],
    ] as const) {
      const response = await ctx.app.inject({ method, url, headers, payload: PNG });
      expect(response.statusCode).toBe(415);
      expect(response.json()).toEqual({ error: 'unsupported_media_type' });
    }
  });

  it('› with a passcode, uploads and downloads need a session', async () => {
    const asset = (await upload(PNG, { 'content-type': 'image/png' })).json<Asset>();
    secretsRepo.set(ctx.db, 'passcode_hash', await hashPasscode('test1234'));

    const post = await upload(PNG, { 'content-type': 'image/png' });
    expect(post.statusCode).toBe(401);
    const get = await ctx.app.inject({ method: 'GET', url: `/api/assets/${asset.id}` });
    expect(get.statusCode).toBe(401);
  });
});
