/**
 * Search route: page titles, text, code and diagram labels of live pages.
 */

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { RouteDeps } from '../app.ts';
import { searchNotes } from '../../repo/search.ts';

/** Longer queries are refused: no one types that much into a search box, and each token is a phrase to match. */
export const QUERY_MAX_LENGTH = 1000;

const SearchQuerySchema = z.object({
  q: z.string().max(QUERY_MAX_LENGTH).default(''),
  notebookId: z.string().min(1).optional(),
  sectionId: z.string().min(1).optional(),
});

export function register(app: FastifyInstance, deps: RouteDeps): void {
  const { db } = deps;

  // Whatever the query holds (quotes, dashes, NOT, a*b, brackets), it is text to find, never query syntax
  app.get('/api/search', async (request) => {
    const { q, notebookId, sectionId } = SearchQuerySchema.parse(request.query);
    return searchNotes(db, q, { notebookId, sectionId });
  });
}
