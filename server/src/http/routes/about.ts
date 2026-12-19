/**
 * About route (Settings → About): the version and the draw.io version, where
 * the data lives, how big the database and the assets folder are, and what is
 * in it (live items only: Trash isn't counted).
 */

import { readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { AppDeps } from '../app.ts';
import { DRAWIO_VERSION } from '../static.ts';

interface About {
  version: string;
  drawioVersion: string;
  dataDir: string;
  dbSizeBytes: number;
  assetsSizeBytes: number;
  counts: {
    notebooks: number;
    sections: number;
    pages: number;
    boxes: number;
    diagrams: number;
    images: number;
  };
}

const count = (row: unknown) => (row as { n: number }).n;

const LIVE_PAGES = 'SELECT id FROM page WHERE deleted_at IS NULL';

/** The diagrams or images a box on a live page uses (one used twice counts once; one only in Trash or orphaned doesn't). */
const used = (kind: 'diagram' | 'asset') =>
  `SELECT COUNT(DISTINCT r.ref_id) AS n FROM box_ref r JOIN box b ON b.id = r.box_id
   WHERE r.kind = '${kind}' AND b.page_id IN (${LIVE_PAGES})`;

/** The bytes of the files in the assets folder (one level: files are named by their sha256); 0 before the first image. */
function folderSize(dir: string): number {
  let total = 0;
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return 0;
  }
  for (const name of names) {
    try {
      const stat = statSync(join(dir, name));
      if (stat.isFile()) total += stat.size;
    } catch {
      // Removed meanwhile (the cleanup): not counted
    }
  }
  return total;
}

export function register(app: FastifyInstance, deps: AppDeps): void {
  const { db, config } = deps;
  const n = (sql: string) => count(db.prepare(sql).get());

  app.get('/api/about', async (): Promise<About> => {
    const pages = (db.prepare('PRAGMA page_count').get() as { page_count: number }).page_count;
    const pageSize = (db.prepare('PRAGMA page_size').get() as { page_size: number }).page_size;

    return {
      version: config.version,
      drawioVersion: DRAWIO_VERSION,
      dataDir: resolve(config.dataDir),
      dbSizeBytes: pages * pageSize,
      assetsSizeBytes: folderSize(join(config.dataDir, 'assets')),
      counts: {
        notebooks: n('SELECT COUNT(*) AS n FROM notebook WHERE deleted_at IS NULL'),
        sections: n('SELECT COUNT(*) AS n FROM section WHERE deleted_at IS NULL'),
        pages: n('SELECT COUNT(*) AS n FROM page WHERE deleted_at IS NULL'),
        boxes: n(`SELECT COUNT(*) AS n FROM box WHERE page_id IN (${LIVE_PAGES})`),
        diagrams: n(used('diagram')),
        images: n(used('asset')),
      },
    };
  });
}
