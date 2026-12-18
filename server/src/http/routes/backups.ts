/**
 * Backup routes (Settings → Backup & restore).
 *
 * A name in a URL must be exactly a backup name (`daedalus-YYYYMMDD-HHMMSS.zip`),
 * else 400 invalid_name, before any file is touched.
 *
 * `POST /api/restore` takes the zip as its raw body, with UPLOAD_HEADER (the
 * CSRF guard in app.ts checks it). The body streams to a file under
 * $DATA_DIR/tmp, at most BACKUP_MAX_BYTES, so an upload is never held in
 * memory; restoreZip then reads one entry at a time from that file. A restore
 * replaces everything but the secrets, ends every event stream that no longer
 * passes the session check (the restored settings may shorten sessions), then
 * emits `reset` so every client re-bootstraps.
 */

import { createReadStream, createWriteStream, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { errorCodes, type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { ulid } from 'ulid';
import { BACKUP_MAX_BYTES } from '@daedalus/shared';
import type { RouteDeps } from '../app.ts';
import {
  BackupError,
  backupDirFor,
  deleteBackup,
  existingBackup,
  exportZip,
  listBackups,
  restoreZip,
  tmpDirFor,
} from '../../backup/backup.ts';

/** The types a browser or a script labels a zip with. */
const ZIP_TYPES = ['application/zip', 'application/x-zip-compressed', 'application/octet-stream'];

const essence = (contentType: string | undefined) => contentType?.split(';')[0].trim().toLowerCase() ?? '';

/**
 * Streams `payload` into a new file in `dir` and resolves with its path.
 * Rejects with Fastify's body-too-large error once more than `limit` bytes
 * arrive (or are declared); the partial file is removed. The rest of an
 * oversized body is left unread: Fastify closes the connection after the 413.
 */
export function receiveUpload(payload: Readable, declaredLength: number, dir: string, limit: number): Promise<string> {
  return new Promise((resolve, reject) => {
    if (declaredLength > limit) {
      reject(new errorCodes.FST_ERR_CTP_BODY_TOO_LARGE());
      return;
    }
    mkdirSync(dir, { recursive: true });
    const path = join(dir, `upload-${ulid()}.zip`);
    const out = createWriteStream(path, { flags: 'wx', mode: 0o600 });
    let received = 0;
    let failed = false;

    const detach = () => {
      payload.off('data', onData);
      payload.off('end', onEnd);
      payload.off('error', fail);
    };
    function fail(error: unknown) {
      if (failed) return;
      failed = true;
      detach();
      out.destroy();
      rmSync(path, { force: true });
      reject(error);
    }
    function onData(chunk: Buffer) {
      received += chunk.length;
      if (received > limit) return fail(new errorCodes.FST_ERR_CTP_BODY_TOO_LARGE());
      if (!out.write(chunk)) {
        payload.pause();
        out.once('drain', () => payload.resume());
      }
    }
    function onEnd() {
      detach();
      out.end();
    }

    out.on('error', fail);
    out.on('close', () => {
      if (!failed) resolve(path);
    });
    payload.on('data', onData);
    payload.on('end', onEnd);
    payload.on('error', fail);
  });
}

/** Refuses a restore that isn't labelled as a zip, or declares more than the limit, before its body is read. */
async function requireZip(request: FastifyRequest, reply: FastifyReply) {
  if (!ZIP_TYPES.includes(essence(request.headers['content-type']))) {
    return reply.status(415).send({ error: 'unsupported_type' });
  }
  if (Number(request.headers['content-length']) > BACKUP_MAX_BYTES) {
    return reply.status(413).header('connection', 'close').send({ error: 'too_large' });
  }
}

export function register(app: FastifyInstance, deps: RouteDeps): void {
  const { db, bus, clock, config, eventStreams } = deps;
  const { dataDir } = config;
  const dir = backupDirFor(dataDir);

  app.get('/api/backups', async () => listBackups(dir));

  /** Back up now. */
  app.post('/api/backups', async () => {
    const name = exportZip(db, dataDir, clock.now());
    return listBackups(dir).find((b) => b.name === name);
  });

  app.get('/api/backups/:name', async (request, reply) => {
    const { name } = request.params as { name: string };
    const path = existingBackup(dir, name);
    return reply
      .header('Content-Disposition', `attachment; filename="${name}"`)
      .header('Cache-Control', 'no-store')
      .header('X-Content-Type-Options', 'nosniff')
      .type('application/zip')
      .send(createReadStream(path));
  });

  app.delete('/api/backups/:name', async (request) => {
    const { name } = request.params as { name: string };
    deleteBackup(dir, name);
    return { ok: true };
  });

  // The zip parser exists in this scope only: no other route takes a zip.
  app.register(async (scope) => {
    scope.addContentTypeParser(ZIP_TYPES, async (request: FastifyRequest, payload: Readable) => ({
      path: await receiveUpload(payload, Number(request.headers['content-length']), tmpDirFor(dataDir), BACKUP_MAX_BYTES),
    }));

    scope.post('/api/restore', { onRequest: requireZip }, async (request) => {
      const upload = (request.body as { path?: string } | undefined)?.path;
      if (!upload) throw new BackupError('invalid_backup', 'The upload is empty');
      try {
        const { safetyBackup } = restoreZip(db, dataDir, upload, clock.now());
        // Before `reset`, so a stream the restored settings end receives nothing more
        eventStreams.revalidate();
        bus.emit({ type: 'reset' });
        return { ok: true, safetyBackup };
      } finally {
        rmSync(upload, { force: true });
      }
    });
  });
}
