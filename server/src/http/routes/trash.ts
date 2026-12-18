/**
 * Trash routes
 */

import type { FastifyInstance } from 'fastify';
import type { RouteDeps } from '../app.ts';
import { TrashKindSchema } from '../../../../shared/src/schemas.ts';
import * as trashRepo from '../../repo/trash.ts';
import { NotFoundError } from '../../repo/rows.ts';

export function register(app: FastifyInstance, deps: RouteDeps): void {
  const { db, bus, clock } = deps;

  app.get('/api/trash', async () => {
    return trashRepo.list(db);
  });

  app.post('/api/trash/:kind/:id/restore', async (request, reply) => {
    const { kind, id } = request.params as { kind: string; id: string };

    // Validate kind
    const result = TrashKindSchema.safeParse(kind);
    if (!result.success) {
      return reply.status(400).send({ error: 'invalid', issues: result.error.issues });
    }

    try {
      const items = trashRepo.restore(db, result.data, id, new Date(clock.now()).toISOString());

      // Emit upsert events for all restored items (with deletedAt cleared)
      // Also emit for any "Restored" containers that were created
      for (const notebook of items.notebooks) {
        bus.emit({ type: 'upsert', entity: 'notebook', data: notebook });
      }
      for (const section of items.sections) {
        bus.emit({ type: 'upsert', entity: 'section', data: section });
      }
      for (const page of items.pages) {
        bus.emit({ type: 'upsert', entity: 'page', data: page });
      }

      return { ok: true };
    } catch (error) {
      if (error instanceof NotFoundError) {
        return reply.status(404).send({ error: 'not_found' });
      }
      throw error;
    }
  });

  app.delete('/api/trash/:kind/:id', async (request, reply) => {
    const { kind, id } = request.params as { kind: string; id: string };

    // Validate kind
    const result = TrashKindSchema.safeParse(kind);
    if (!result.success) {
      return reply.status(400).send({ error: 'invalid', issues: result.error.issues });
    }

    try {
      const purged = trashRepo.purge(db, result.data, id);

      // Emit delete events for all purged items
      for (const notebookId of purged.notebooks) {
        bus.emit({ type: 'delete', entity: 'notebook', id: notebookId });
      }
      for (const sectionId of purged.sections) {
        bus.emit({ type: 'delete', entity: 'section', id: sectionId });
      }
      for (const pageId of purged.pages) {
        bus.emit({ type: 'delete', entity: 'page', id: pageId });
      }
      for (const boxId of purged.boxes) {
        bus.emit({ type: 'delete', entity: 'box', id: boxId });
      }

      return { ok: true };
    } catch (error) {
      if (error instanceof NotFoundError) {
        return reply.status(404).send({ error: 'not_found' });
      }
      throw error;
    }
  });

  app.post('/api/trash/empty', async () => {
    const purged = trashRepo.purgeOlderThan(db, new Date('9999-12-31').toISOString());

    // Emit delete events for all purged items
    for (const notebookId of purged.notebooks) {
      bus.emit({ type: 'delete', entity: 'notebook', id: notebookId });
    }
    for (const sectionId of purged.sections) {
      bus.emit({ type: 'delete', entity: 'section', id: sectionId });
    }
    for (const pageId of purged.pages) {
      bus.emit({ type: 'delete', entity: 'page', id: pageId });
    }
    for (const boxId of purged.boxes) {
      bus.emit({ type: 'delete', entity: 'box', id: boxId });
    }

    return { ok: true };
  });
}
