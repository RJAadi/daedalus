/**
 * Box routes: create, move/resize, document, keep a conflict copy, delete.
 * Boxes on a trashed page take writes like any other (the page can be restored).
 */

import type { FastifyInstance, FastifyReply } from 'fastify';
import type { RouteDeps } from '../app.ts';
import {
  BoxCreateSchema,
  BoxDocSchema,
  BoxGeometrySchema,
  DocError,
  DOC_MAX_BYTES,
  type Box,
  type DocJSON,
} from '@daedalus/shared';
import * as boxesRepo from '../../repo/boxes.ts';
import { IdInUseError, NotFoundError, VersionConflictError } from '../../repo/rows.ts';

/** True when a document is over the box limit, measured as stored (UTF-8 JSON). */
function docTooLarge(doc: unknown): boolean {
  return Buffer.byteLength(JSON.stringify(doc), 'utf8') > DOC_MAX_BYTES;
}

/** The reply for the errors any box write can throw; rethrows the rest. */
function writeError(reply: FastifyReply, error: unknown): FastifyReply {
  if (error instanceof NotFoundError) return reply.status(404).send({ error: 'not_found' });
  if (error instanceof VersionConflictError) return reply.status(409).send({ error: 'stale', current: error.current });
  if (error instanceof IdInUseError) return reply.status(409).send({ error: 'id_in_use' });
  if (error instanceof DocError) return reply.status(400).send({ error: 'invalid', message: error.message });
  throw error;
}

export function register(app: FastifyInstance, deps: RouteDeps): void {
  const { db, bus, clock } = deps;
  const now = () => new Date(clock.now()).toISOString();
  const emitUpsert = (box: Box) => bus.emit({ type: 'upsert', entity: 'box', data: box });

  // Idempotent on the client's id: a retry gets the stored box back
  app.post('/api/boxes', async (request, reply) => {
    const input = BoxCreateSchema.parse(request.body);
    if (docTooLarge(input.doc)) return reply.status(413).send({ error: 'too_large' });
    try {
      // The schema requires doc; its inferred type leaves it optional
      const box = boxesRepo.create(db, { ...input, doc: input.doc as DocJSON }, now());
      emitUpsert(box);
      return box;
    } catch (error) {
      return writeError(reply, error);
    }
  });

  app.patch('/api/boxes/:id/geometry', async (request, reply) => {
    const { id } = request.params as { id: string };
    const { geomVersion, x, y, width, z } = BoxGeometrySchema.parse(request.body);
    try {
      const box = boxesRepo.setGeometry(db, id, { x, y, width, z }, geomVersion, now());
      emitUpsert(box);
      return box;
    } catch (error) {
      return writeError(reply, error);
    }
  });

  app.put('/api/boxes/:id/doc', async (request, reply) => {
    const { id } = request.params as { id: string };
    const { doc, docVersion } = BoxDocSchema.parse(request.body);
    if (docTooLarge(doc)) return reply.status(413).send({ error: 'too_large' });
    try {
      const box = boxesRepo.setDoc(db, id, doc, docVersion, now());
      emitUpsert(box);
      return box;
    } catch (error) {
      return writeError(reply, error);
    }
  });

  // Keep a conflict copy: it stops being one
  app.post('/api/boxes/:id/keep', async (request, reply) => {
    const { id } = request.params as { id: string };
    try {
      const box = boxesRepo.keep(db, id, now());
      emitUpsert(box);
      return box;
    } catch (error) {
      return writeError(reply, error);
    }
  });

  app.delete('/api/boxes/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    try {
      boxesRepo.remove(db, id);
      bus.emit({ type: 'delete', entity: 'box', id });
      return { ok: true };
    } catch (error) {
      return writeError(reply, error);
    }
  });
}
