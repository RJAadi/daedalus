/**
 * Page routes
 */

import type { FastifyInstance } from 'fastify';
import type { RouteDeps } from '../app.ts';
import { PageCreateSchema, PagePatchSchema, PageMoveSchema } from '../../../../shared/src/schemas.ts';
import * as pagesRepo from '../../repo/pages.ts';
import * as boxesRepo from '../../repo/boxes.ts';
import * as diagramsRepo from '../../repo/diagrams.ts';
import * as trashRepo from '../../repo/trash.ts';
import { NotFoundError, VersionConflictError, DepthError } from '../../repo/rows.ts';
import type { PageContent } from '@daedalus/shared';

export function register(app: FastifyInstance, deps: RouteDeps): void {
  const { db, bus, clock } = deps;

  app.post('/api/pages', async (request, reply) => {
    try {
      const input = PageCreateSchema.parse(request.body);
      const page = pagesRepo.create(db, input, new Date(clock.now()).toISOString());
      bus.emit({ type: 'upsert', entity: 'page', data: page });
      return page;
    } catch (error) {
      if (error instanceof NotFoundError) {
        return reply.status(404).send({ error: 'not_found' });
      }
      if (error instanceof DepthError) {
        return reply.status(400).send({ error: 'too_deep' });
      }
      throw error;
    }
  });

  app.patch('/api/pages/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = request.body as any;

    // Extract and validate version
    const version = body?.version;
    if (typeof version !== 'number') {
      return reply.status(400).send({ error: 'invalid', issues: [{ message: 'version is required and must be a number' }] });
    }

    // Parse the rest of the fields (excluding version)
    const { version: _, ...fields } = body;
    const patch = PagePatchSchema.parse(fields);

    try {
      const page = pagesRepo.patch(db, id, patch, version, new Date(clock.now()).toISOString());
      bus.emit({ type: 'upsert', entity: 'page', data: page });
      return page;
    } catch (error) {
      if (error instanceof NotFoundError) {
        return reply.status(404).send({ error: 'not_found' });
      }
      if (error instanceof VersionConflictError) {
        return reply.status(409).send({ error: 'version_conflict', current: error.current });
      }
      throw error;
    }
  });

  app.post('/api/pages/:id/move', async (request, reply) => {
    const { id } = request.params as { id: string };
    const move = PageMoveSchema.parse(request.body);

    try {
      const pages = pagesRepo.move(db, id, move, new Date(clock.now()).toISOString());

      // Emit upsert events for all changed pages
      for (const page of pages) {
        bus.emit({ type: 'upsert', entity: 'page', data: page });
      }

      return pages;
    } catch (error) {
      if (error instanceof NotFoundError) {
        return reply.status(404).send({ error: 'not_found' });
      }
      if (error instanceof DepthError) {
        return reply.status(400).send({ error: 'too_deep' });
      }
      throw error;
    }
  });

  app.get('/api/pages/:id/content', async (request, reply) => {
    const { id } = request.params as { id: string };

    try {
      const page = pagesRepo.get(db, id);
      const boxes = boxesRepo.listByPage(db, id);
      const diagrams = diagramsRepo.listByPage(db, id);

      const content: PageContent = {
        page,
        boxes,
        diagrams,
      };

      return content;
    } catch (error) {
      if (error instanceof NotFoundError) {
        return reply.status(404).send({ error: 'not_found' });
      }
      throw error;
    }
  });

  app.delete('/api/pages/:id', async (request, reply) => {
    const { id } = request.params as { id: string };

    try {
      const items = trashRepo.softDelete(db, 'page', id, new Date(clock.now()).toISOString());

      // Emit upsert events for all trashed pages (with deletedAt set)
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
