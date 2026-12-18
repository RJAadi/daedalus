/**
 * Asset routes: image upload (raw body) and download.
 */

import { createReadStream, statSync } from 'node:fs';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { RouteDeps } from '../app.ts';
import { ASSET_MIMES, IMAGE_MAX_BYTES, type Asset } from '@daedalus/shared';
import * as assetsRepo from '../../repo/assets.ts';
import { NotFoundError } from '../../repo/rows.ts';

type Mime = Asset['mime'];

const EXTENSIONS: Record<Mime, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
};

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const startsWith = (bytes: Uint8Array, prefix: ArrayLike<number>, offset = 0) =>
  bytes.length >= offset + prefix.length && Array.prototype.every.call(prefix, (b: number, i: number) => bytes[offset + i] === b);

const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

/** The image type the bytes are, by their magic number; null for anything else (SVG included). */
export function sniffImage(bytes: Uint8Array): Mime | null {
  if (startsWith(bytes, PNG_SIGNATURE)) return 'image/png';
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(bytes, ascii('GIF87a')) || startsWith(bytes, ascii('GIF89a'))) return 'image/gif';
  if (startsWith(bytes, ascii('RIFF')) && startsWith(bytes, ascii('WEBP'), 8)) return 'image/webp';
  return null;
}

/** True when a Content-Type header names one of the image types uploads may be. */
function declaresImage(contentType: string | undefined): boolean {
  const essence = contentType?.split(';')[0].trim().toLowerCase() ?? '';
  return (ASSET_MIMES as readonly string[]).includes(essence);
}

/**
 * The stored filename from `X-Filename` (URI-encoded): control characters and
 * any path dropped, at most 255 characters. Without one, `image.<ext>`. Null
 * when the header doesn't decode.
 */
function filenameFrom(header: string | string[] | undefined, mime: Mime): string | null {
  const raw = Array.isArray(header) ? header[0] : header;
  let name = '';
  if (raw) {
    try {
      name = decodeURIComponent(raw);
    } catch {
      return null;
    }
  }
  name = (name.replace(/[\u0000-\u001f\u007f]/g, '').split(/[\\/]/).pop() ?? '').trim();
  name = Array.from(name).slice(0, 255).join('');
  return name || `image.${EXTENSIONS[mime]}`;
}

/** Refuses an upload that isn't labelled as an allowed image before its body is read. */
async function requireImageType(request: FastifyRequest, reply: FastifyReply) {
  if (!declaresImage(request.headers['content-type'])) {
    return reply.status(415).send({ error: 'unsupported_type' });
  }
}

export function register(app: FastifyInstance, deps: RouteDeps): void {
  const { db, clock, config } = deps;

  // The raw-body parser exists in this scope only: no other route takes image bytes.
  // The CSRF guard in app.ts lets this route's non-JSON body through when it
  // carries the upload header.
  app.register(async (scope) => {
    scope.addContentTypeParser([...ASSET_MIMES], { parseAs: 'buffer', bodyLimit: IMAGE_MAX_BYTES }, (_request, body, done) =>
      done(null, body)
    );

    scope.post('/api/assets', { bodyLimit: IMAGE_MAX_BYTES, onRequest: requireImageType }, async (request, reply) => {
      const bytes = request.body;
      // Trust the bytes, not the label: the stored type is the sniffed one
      const mime = Buffer.isBuffer(bytes) ? sniffImage(bytes) : null;
      if (!mime) return reply.status(415).send({ error: 'unsupported_type' });

      const filename = filenameFrom(request.headers['x-filename'], mime);
      if (filename === null) {
        return reply.status(400).send({ error: 'invalid', message: 'X-Filename must be URI-encoded' });
      }

      return assetsRepo.put(db, config.dataDir, bytes as Buffer, mime, filename, new Date(clock.now()).toISOString());
    });
  });

  // An asset never changes (its id is tied to its bytes), so it may be cached for good
  app.get('/api/assets/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    let asset: Asset;
    let size: number;
    try {
      asset = assetsRepo.get(db, id);
      size = statSync(assetsRepo.path(config.dataDir, asset.sha256)).size;
    } catch (error) {
      if (error instanceof NotFoundError || (error as NodeJS.ErrnoException).code === 'ENOENT') {
        return reply.status(404).send({ error: 'not_found' });
      }
      throw error;
    }
    return reply
      .type(asset.mime)
      .header('X-Content-Type-Options', 'nosniff')
      .header('Cache-Control', 'private, max-age=31536000, immutable')
      .header('Content-Length', size)
      .send(createReadStream(assetsRepo.path(config.dataDir, asset.sha256)));
  });
}
