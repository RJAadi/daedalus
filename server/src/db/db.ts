import type { DatabaseSync as DB } from 'node:sqlite';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');

export type { DB as DatabaseSync };

export const SCHEMA_VERSION = 1;

/** The database was written by a newer Daedalus. Its message is one line, meant for the log as it is. */
export class SchemaTooNewError extends Error {
  constructor(version: number) {
    super(
      `The database is at schema version ${version}; this version of Daedalus knows up to ${SCHEMA_VERSION}. ` +
        'Run the newer version again, or start this one with another DATA_DIR.'
    );
    this.name = 'SchemaTooNewError';
  }
}

export function openDb(file: string | ':memory:'): DB {
  const db = new DatabaseSync(file);

  // Enable WAL mode for better concurrency
  db.exec('PRAGMA journal_mode = WAL');

  // Enable foreign key constraints
  db.exec('PRAGMA foreign_keys = ON');

  // Set busy timeout to 5 seconds
  db.exec('PRAGMA busy_timeout = 5000');

  return db;
}

export function migrate(db: DB): number {
  // Ensure schema_migrations table exists
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL
    )
  `);

  // Check current version
  const currentVersionRow = db
    .prepare('SELECT MAX(version) as version FROM schema_migrations')
    .get() as { version: number | null };
  const currentVersion = currentVersionRow.version ?? 0;

  // A newer schema can't be read safely by older code, and there is no way back
  if (currentVersion > SCHEMA_VERSION) throw new SchemaTooNewError(currentVersion);

  // Apply migrations in order
  const migrations = [{ version: 1, name: '001_init.sql' }];

  for (const migration of migrations) {
    if (migration.version > currentVersion) {
      const migrationPath = getMigrationPath(migration.name);
      const sql = readFileSync(migrationPath, 'utf-8');

      // Execute migration within a transaction
      db.exec('BEGIN');
      try {
        db.exec(sql);
        db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
          migration.version,
          new Date().toISOString()
        );
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    }
  }

  return SCHEMA_VERSION;
}

/**
 * Runs `fn` atomically. Nests: each `tx` is a savepoint (the outermost one
 * opens the transaction), so a repository function that guards its own writes
 * can also run inside a caller's `tx`. SQLite resolves a repeated savepoint
 * name to the innermost one.
 */
export function tx<T>(db: DB, fn: () => T): T {
  db.exec('SAVEPOINT tx');
  try {
    const result = fn();
    db.exec('RELEASE tx');
    return result;
  } catch (error) {
    db.exec('ROLLBACK TO tx');
    db.exec('RELEASE tx');
    throw error;
  }
}

function getMigrationPath(filename: string): string {
  // Migrations sit next to this module (server/build.mjs copies them beside the bundle)
  const thisFile = fileURLToPath(import.meta.url);
  const thisDir = dirname(thisFile);
  return join(thisDir, 'migrations', filename);
}
