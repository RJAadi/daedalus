import { openDb, migrate, type DatabaseSync } from '../src/db/db.ts';
import { LIVE_FROM } from '../src/repo/search.ts';
import type { DocJSON, ISO } from '@daedalus/shared';

/** A migrated in-memory database. */
export function createTestDb(): DatabaseSync {
  const db = openDb(':memory:');
  migrate(db);
  return db;
}

/** A fixed instant, `minutes` after 2026-12-18 10:00 UTC. */
export function at(minutes: number): ISO {
  return new Date(Date.UTC(2026, 11, 18, 10, minutes)).toISOString();
}

/** A document of one paragraph per string. */
export function textDoc(...paragraphs: string[]): DocJSON {
  return {
    type: 'doc',
    content: paragraphs.map((text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })),
  };
}

/** A document holding one code block. */
export function codeDoc(code: string, language = 'shell'): DocJSON {
  return { type: 'doc', content: [{ type: 'code_block', attrs: { language }, content: [{ type: 'text', text: code }] }] };
}

/** Index rows matching an FTS5 `match` expression, over live (non-trashed) pages only. */
export function findLive(db: DatabaseSync, match: string): Array<{ pageId: string; boxId: string | null }> {
  return db
    .prepare(`SELECT search.page_id AS pageId, search.box_id AS boxId FROM ${LIVE_FROM} WHERE search MATCH ? ORDER BY rank`)
    .all(match) as Array<{ pageId: string; boxId: string | null }>;
}

/** All index rows matching `match`, trashed pages included. */
export function findAny(db: DatabaseSync, match: string): Array<{ pageId: string; boxId: string | null }> {
  return db
    .prepare('SELECT page_id AS pageId, box_id AS boxId FROM search WHERE search MATCH ? ORDER BY rank')
    .all(match) as Array<{ pageId: string; boxId: string | null }>;
}
