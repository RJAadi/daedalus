/**
 * Diagram routes: create, read, save, the editor's draft, and the SVG preview.
 */

import type { FastifyInstance, FastifyReply } from 'fastify';
import type { RouteDeps } from '../app.ts';
import {
  DiagramCreateSchema,
  DiagramDraftSchema,
  DiagramSaveSchema,
  DIAGRAM_MAX_BYTES,
  type DiagramMeta,
} from '@daedalus/shared';
import * as diagramsRepo from '../../repo/diagrams.ts';
import { BaseVersionError, NotFoundError, VersionConflictError } from '../../repo/rows.ts';

/**
 * The preview is draw.io's SVG export, shown only through <img>. If it is ever
 * opened on its own, this policy keeps any script or outside fetch in it dead.
 */
export const PREVIEW_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; sandbox";

/**
 * Request limits for bodies carrying diagram text. JSON escaping at most doubles
 * a string that XML allows (quotes, backslashes, tab, CR and LF; XML forbids the
 * other control characters), so XML and SVG at their limits always fit, and the
 * per-string check below answers too_large rather than the request limit.
 */
const SAVE_BODY_LIMIT = 2 * (2 * DIAGRAM_MAX_BYTES) + 1024 * 1024;
const DRAFT_BODY_LIMIT = 2 * DIAGRAM_MAX_BYTES + 1024 * 1024;

const tooLarge = (...texts: string[]) => texts.some((t) => Buffer.byteLength(t, 'utf8') > DIAGRAM_MAX_BYTES);

/** True when an If-None-Match header lists `etag` (or `*`). */
function matches(ifNoneMatch: string | undefined, etag: string): boolean {
  if (!ifNoneMatch) return false;
  return ifNoneMatch.split(',').some((tag) => {
    const t = tag.trim();
    return t === '*' || t === etag || t === `W/${etag}`;
  });
}

/** The preview's ETag: `"<version>-<updatedAt in epoch ms>"`. */
function previewEtag({ version, updatedAt }: { version: number; updatedAt: string }): string {
  return `"${version}-${Date.parse(updatedAt)}"`;
}

function writeError(reply: FastifyReply, error: unknown): FastifyReply {
  if (error instanceof NotFoundError) return reply.status(404).send({ error: 'not_found' });
  if (error instanceof VersionConflictError) return reply.status(409).send({ error: 'stale', current: error.current });
  if (error instanceof BaseVersionError) {
    return reply.status(400).send({ error: 'invalid', issues: [{ path: ['baseVersion'], message: error.message }] });
  }
  throw error;
}

export function register(app: FastifyInstance, deps: RouteDeps): void {
  const { db, bus, clock } = deps;
  const now = () => new Date(clock.now()).toISOString();
  const emitUpsert = (meta: DiagramMeta) => bus.emit({ type: 'upsert', entity: 'diagram', data: meta });

  // Idempotent on the client's id: a retry gets the stored metadata back
  app.post('/api/diagrams', { bodyLimit: SAVE_BODY_LIMIT }, async (request, reply) => {
    const input = DiagramCreateSchema.parse(request.body);
    if (tooLarge(input.xml, input.svg)) return reply.status(413).send({ error: 'too_large' });
    const meta = diagramsRepo.create(db, input, now());
    emitUpsert(meta);
    return meta;
  });

  app.get('/api/diagrams/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    try {
      return diagramsRepo.get(db, id);
    } catch (error) {
      return writeError(reply, error);
    }
  });

  app.put('/api/diagrams/:id', { bodyLimit: SAVE_BODY_LIMIT }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const { xml, svg, version } = DiagramSaveSchema.parse(request.body);
    if (tooLarge(xml, svg)) return reply.status(413).send({ error: 'too_large' });
    try {
      const meta = diagramsRepo.save(db, id, xml, svg, version, now());
      emitUpsert(meta);
      return meta;
    } catch (error) {
      return writeError(reply, error);
    }
  });

  // The open editor's autosave and the version it opened; the saved diagram and its version stay as they are
  app.put('/api/diagrams/:id/draft', { bodyLimit: DRAFT_BODY_LIMIT }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const { xml, baseVersion } = DiagramDraftSchema.parse(request.body);
    if (tooLarge(xml)) return reply.status(413).send({ error: 'too_large' });
    try {
      const meta = diagramsRepo.setDraft(db, id, xml, baseVersion);
      emitUpsert(meta);
      return meta;
    } catch (error) {
      return writeError(reply, error);
    }
  });

  app.delete('/api/diagrams/:id/draft', async (request, reply) => {
    const { id } = request.params as { id: string };
    try {
      const meta = diagramsRepo.clearDraft(db, id);
      emitUpsert(meta);
      return meta;
    } catch (error) {
      return writeError(reply, error);
    }
  });

  // Every load revalidates (no-cache) against an ETag of the version and the
  // save time: after a backup restore the same id and version can name another
  // picture, saved at another time, so the version alone could answer 304 with
  // a stale preview.
  app.get('/api/diagrams/:id/preview.svg', async (request, reply) => {
    const { id } = request.params as { id: string };
    let preview: ReturnType<typeof diagramsRepo.preview>;
    try {
      preview = diagramsRepo.preview(db, id);
    } catch (error) {
      return writeError(reply, error);
    }
    const etag = previewEtag(preview);
    reply
      .header('Content-Security-Policy', PREVIEW_CSP)
      .header('X-Content-Type-Options', 'nosniff')
      .header('Cache-Control', 'private, no-cache')
      .header('ETag', etag);
    if (matches(request.headers['if-none-match'], etag)) return reply.status(304).send();
    return reply.type('image/svg+xml').send(preview.svg);
  });
}
