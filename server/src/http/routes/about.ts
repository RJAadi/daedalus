/**
 * About route (Settings → About): the version, where the data lives, how big
 * the database is.
 */

import { resolve } from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { AppDeps } from '../app.ts';

interface About {
  version: string;
  dataDir: string;
  dbSizeBytes: number;
  counts: {
    notebooks: number;
    pages: number;
  };
}

const count = (row: unknown) => (row as { n: number }).n;

export function register(app: FastifyInstance, deps: AppDeps): void {
  const { db, config } = deps;

  app.get('/api/about', async (): Promise<About> => {
    const pages = (db.prepare('PRAGMA page_count').get() as { page_count: number }).page_count;
    const pageSize = (db.prepare('PRAGMA page_size').get() as { page_size: number }).page_size;

    return {
      version: config.version,
      dataDir: resolve(config.dataDir),
      dbSizeBytes: pages * pageSize,
      counts: {
        notebooks: count(db.prepare('SELECT COUNT(*) AS n FROM notebook WHERE deleted_at IS NULL').get()),
        pages: count(db.prepare('SELECT COUNT(*) AS n FROM page WHERE deleted_at IS NULL').get()),
      },
    };
  });
}
