import type { DatabaseSync } from '../db/db.ts';

/**
 * Get a secret by key
 */
export function get(db: DatabaseSync, key: string): string | null {
  const row = db.prepare('SELECT value FROM secret WHERE key = ?').get(key) as { value: string } | undefined;
  return row ? row.value : null;
}

/**
 * Set (upsert) a secret
 */
export function set(db: DatabaseSync, key: string, value: string): void {
  db.prepare('INSERT INTO secret (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(
    key,
    value
  );
}

/**
 * Remove a secret by key
 */
export function remove(db: DatabaseSync, key: string): void {
  db.prepare('DELETE FROM secret WHERE key = ?').run(key);
}
