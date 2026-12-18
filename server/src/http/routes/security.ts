/**
 * Security routes: passcode management, signout-all
 */

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { RouteDeps } from '../app.ts';
import { tx } from '../../db/db.ts';
import * as secretsRepo from '../../repo/secrets.ts';
import { hashPasscode, verifyPasscode } from '../../security/passcode.ts';
import { issueSession, getSessionCookieOptions, SESSION_COOKIE_NAME } from '../../security/session.ts';

/** PUT sets or changes the passcode; `current` is required once one is set. */
const SetPasscodeBody = z.object({
  current: z.string().optional(),
  next: z.string().min(4).max(128),
});

/** DELETE removes the passcode; `current` is checked before anything changes. */
const RemovePasscodeBody = z.object({
  current: z.string().optional(),
});

export function register(app: FastifyInstance, deps: RouteDeps): void {
  const { db, clock, eventStreams } = deps;

  /**
   * Signs out every session: runs `change` (a passcode write, if any) and
   * bumps session_epoch in one transaction, then ends every event stream the
   * new secrets no longer allow. Returns the new epoch. It throws, changing
   * nothing, rather than store an epoch past Number.MAX_SAFE_INTEGER, where
   * the + 1 would be lost.
   */
  function bumpSessionEpoch(change?: () => void): number {
    const epoch = tx(db, () => {
      change?.();
      const next = parseInt(secretsRepo.get(db, 'session_epoch') || '0', 10) + 1;
      if (!Number.isSafeInteger(next)) {
        throw new Error('session_epoch is at Number.MAX_SAFE_INTEGER; refusing to bump it');
      }
      secretsRepo.set(db, 'session_epoch', next.toString());
      return next;
    });
    eventStreams.revalidate();
    return epoch;
  }

  /** Null when `current` matches the stored passcode or none is set; else the 401 body. */
  async function refuseCurrent(current: string | undefined): Promise<{ error: string } | null> {
    const existingHash = secretsRepo.get(db, 'passcode_hash');
    if (!existingHash) return null;
    if (!current) return { error: 'current_required' };
    return (await verifyPasscode(current, existingHash)) ? null : { error: 'invalid_current' };
  }

  app.put('/api/security/passcode', async (request, reply) => {
    const { current, next } = SetPasscodeBody.parse(request.body);

    const refused = await refuseCurrent(current);
    if (refused) return reply.status(401).send(refused);

    const newHash = await hashPasscode(next);
    const newEpoch = bumpSessionEpoch(() => secretsRepo.set(db, 'passcode_hash', newHash));

    // Issue a new session for the requester
    const secret = secretsRepo.get(db, 'server_secret');
    if (!secret) {
      return reply.status(500).send({ error: 'internal_error' });
    }

    const sessionValue = issueSession(secret, newEpoch, clock.now());
    reply.setCookie(SESSION_COOKIE_NAME, sessionValue, getSessionCookieOptions(request.protocol === 'https'));
    return { ok: true };
  });

  app.delete('/api/security/passcode', async (request, reply) => {
    const { current } = RemovePasscodeBody.parse(request.body);

    if (!secretsRepo.get(db, 'passcode_hash')) {
      return reply.status(404).send({ error: 'not_found' });
    }

    const refused = await refuseCurrent(current);
    if (refused) return reply.status(401).send(refused);

    bumpSessionEpoch(() => secretsRepo.remove(db, 'passcode_hash'));

    // Clear the requester's cookie, with the attributes it was set with
    reply.clearCookie(SESSION_COOKIE_NAME, getSessionCookieOptions(request.protocol === 'https'));
    return { ok: true };
  });

  app.post('/api/security/signout-all', async () => {
    bumpSessionEpoch();
    return { ok: true };
  });
}
