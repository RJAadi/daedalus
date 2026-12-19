import { describe, test, expect } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTestDb, at } from './helpers.ts';
import { openDb, migrate, tx, SchemaTooNewError, SCHEMA_VERSION } from '../src/db/db.ts';
import * as settings from '../src/repo/settings.ts';
import * as secrets from '../src/repo/secrets.ts';
import { DEFAULT_SETTINGS } from '@daedalus/shared';

describe('database', () => {
  test('migrate is idempotent', () => {
    const db = openDb(':memory:');
    const v1 = migrate(db);
    const v2 = migrate(db);
    expect(v1).toBe(SCHEMA_VERSION);
    expect(v2).toBe(v1);
  });

  test('a database from a newer version is refused, untouched, with a message that says so', () => {
    const newer = openDb(':memory:');
    migrate(newer);
    newer.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(SCHEMA_VERSION + 1, at(0));

    expect(() => migrate(newer)).toThrow(SchemaTooNewError);
    expect(() => migrate(newer)).toThrow(
      `The database is at schema version ${SCHEMA_VERSION + 1}; this version of Daedalus knows up to ${SCHEMA_VERSION}.`
    );
    const versions = newer.prepare('SELECT version FROM schema_migrations ORDER BY version').all();
    expect(versions.map((r) => r.version)).toEqual([...Array(SCHEMA_VERSION + 1)].map((_, i) => i + 1));
  });

  test('a database file opens in WAL mode with foreign keys on', () => {
    const dir = mkdtempSync(join(tmpdir(), 'daedalus-db-'));
    try {
      const db = openDb(join(dir, 'daedalus.db'));
      migrate(db);
      expect(db.prepare('PRAGMA journal_mode').get()).toEqual({ journal_mode: 'wal' });
      expect(db.prepare('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 1 });
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('the search table is FTS5 with diacritics folded', () => {
    const db = createTestDb();
    db.prepare("INSERT INTO search (title, text, code, labels, page_id, box_id) VALUES ('', 'Café crème', '', '', 'p', 'b')").run();
    expect(db.prepare("SELECT box_id FROM search WHERE search MATCH 'cafe'").all()).toEqual([{ box_id: 'b' }]);
  });

  test('tx rolls back on error and nests', () => {
    const db = createTestDb();
    expect(() =>
      tx(db, () => {
        secrets.set(db, 'a', '1');
        tx(db, () => secrets.set(db, 'b', '2'));
        throw new Error('boom');
      })
    ).toThrow('boom');
    expect(secrets.get(db, 'a')).toBeNull();
    expect(secrets.get(db, 'b')).toBeNull();

    tx(db, () => {
      secrets.set(db, 'a', '1');
      try {
        tx(db, () => {
          secrets.set(db, 'b', '2');
          throw new Error('inner');
        });
      } catch {
        // the inner write is undone, the outer one kept
      }
    });
    expect(secrets.get(db, 'a')).toBe('1');
    expect(secrets.get(db, 'b')).toBeNull();
  });
});

describe('settings and secrets', () => {
  test('settings.get merges defaults for missing keys', () => {
    const db = createTestDb();
    expect(settings.get(db)).toEqual(DEFAULT_SETTINGS);

    // A stored row from an older version: only some keys
    db.prepare("INSERT INTO setting (key, value) VALUES ('settings', ?)").run(JSON.stringify({ theme: { preset: 'teal' } }));
    const merged = settings.get(db);
    expect(merged.theme).toEqual({ ...DEFAULT_SETTINGS.theme, preset: 'teal' });
    expect(merged.trash.retentionDays).toBe(30);
  });

  test('settings.patch deep-merges over the current settings', () => {
    const db = createTestDb();
    settings.patch(db, { theme: { mode: 'dark' } });
    const after = settings.patch(db, { editor: { lineNumbers: true }, trash: { retentionDays: 7 } });
    expect(after.theme).toEqual({ ...DEFAULT_SETTINGS.theme, mode: 'dark' });
    expect(after.editor).toEqual({ ...DEFAULT_SETTINGS.editor, lineNumbers: true });
    expect(after.trash.retentionDays).toBe(7);
    expect(settings.get(db)).toEqual(after);
  });

  test('secrets get, set and remove', () => {
    const db = createTestDb();
    expect(secrets.get(db, 'passcode')).toBeNull();
    secrets.set(db, 'passcode', 'hash-1');
    secrets.set(db, 'passcode', 'hash-2');
    expect(secrets.get(db, 'passcode')).toBe('hash-2');
    secrets.remove(db, 'passcode');
    expect(secrets.get(db, 'passcode')).toBeNull();
  });
});
