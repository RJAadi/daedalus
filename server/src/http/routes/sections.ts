/**
 * Section routes
 */

import type { FastifyInstance } from 'fastify';
import type { RouteDeps } from '../app.ts';
import { SectionCreateSchema, SectionMoveSchema, SectionPatchSchema } from '../../../../shared/src/schemas.ts';
import * as sectionsRepo from '../../repo/sections.ts';
import * as trashRepo from '../../repo/trash.ts';
import { NotASiblingError, NotFoundError, VersionConflictError } from '../../repo/rows.ts';

export function register(app: FastifyInstance, deps: RouteDeps): void {
  const { db, bus, clock } = deps;

  app.post('/api/sections', async (request, reply) => {
    try {
      const input = SectionCreateSchema.parse(request.body);
      const section = sectionsRepo.create(db, input, new Date(clock.now()).toISOString());
      bus.emit({ type: 'upsert', entity: 'section', data: section });
      return section;
    } catch (error) {
      if (error instanceof NotFoundError) {
        return reply.status(404).send({ error: 'not_found' });
      }
      throw error;
    }
  });

  app.patch('/api/sections/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = request.body as any;

    // Extract and validate version
    const version = body?.version;
    if (typeof version !== 'number') {
      return reply.status(400).send({ error: 'invalid', issues: [{ message: 'version is required and must be a number' }] });
    }

    // Parse the rest of the fields (excluding version)
    const { version: _, ...fields } = body;
    const patch = SectionPatchSchema.parse(fields);

    try {
      const section = sectionsRepo.patch(db, id, patch, version, new Date(clock.now()).toISOString());
      bus.emit({ type: 'upsert', entity: 'section', data: section });
      return section;
    } catch (error) {
      if (error instanceof NotFoundError) {
        return reply.status(404).send({ error: 'not_found' });
      }
      if (error instanceof VersionConflictError) {
        return reply.status(409).send({ error: 'stale', current: error.current });
      }
      throw error;
    }
  });

  app.post('/api/sections/:id/move', async (request, reply) => {
    const { id } = request.params as { id: string };
    const { after } = SectionMoveSchema.parse(request.body);

    try {
      const section = sectionsRepo.move(db, id, after, new Date(clock.now()).toISOString());
      bus.emit({ type: 'upsert', entity: 'section', data: section });
      return section;
    } catch (error) {
      if (error instanceof NotFoundError) {
        return reply.status(404).send({ error: 'not_found' });
      }
      if (error instanceof NotASiblingError) {
        return reply.status(400).send({ error: 'invalid', issues: [{ path: ['after'], message: error.message }] });
      }
      throw error;
    }
  });

  app.delete('/api/sections/:id', async (request, reply) => {
    const { id } = request.params as { id: string };

    try {
      const items = trashRepo.softDelete(db, 'section', id, new Date(clock.now()).toISOString());

      // Emit upsert events for all trashed items (with deletedAt set)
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
}
