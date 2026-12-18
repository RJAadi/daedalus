import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ulid } from 'ulid';
import type { DatabaseSync } from '../db/db.ts';
import type { Asset, Id, ISO } from '@daedalus/shared';
import { insertRow, NotFoundError, rowToObject, type Row } from './rows.ts';

const TABLE = 'asset';

/** Where the bytes of an asset live: `$DATA_DIR/assets/<sha256>`. */
export function path(dataDir: string, sha256: string): string {
  return join(dataDir, 'assets', sha256);
}

/**
 * Store an uploaded image. Deduped by content: bytes already stored return the
 * existing asset (with its first filename). The file is written before the row.
 */
export function put(
  db: DatabaseSync,
  dataDir: string,
  bytes: Uint8Array,
  mime: Asset['mime'],
  filename: string,
  now: ISO
): Asset {
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const existing = db.prepare("SELECT * FROM asset WHERE owner = 'local' AND sha256 = ?").get(sha256) as Row | undefined;
  if (existing) return rowToObject<Asset>(TABLE, existing);

  const file = path(dataDir, sha256);
  if (!existsSync(file)) {
    mkdirSync(join(dataDir, 'assets'), { recursive: true });
    const partial = `${file}.${ulid()}.part`;
    writeFileSync(partial, bytes);
    renameSync(partial, file);
  }
  const id = ulid();
  insertRow(db, TABLE, { id, sha256, mime, size: bytes.byteLength, filename, createdAt: now });
  return get(db, id);
}

export function get(db: DatabaseSync, id: Id): Asset {
  const row = db.prepare('SELECT * FROM asset WHERE id = ?').get(id) as Row | undefined;
  if (!row) throw new NotFoundError('Asset', id);
  return rowToObject<Asset>(TABLE, row);
}
