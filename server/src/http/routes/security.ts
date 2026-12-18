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

const PasscodeBody = z.object({
  current: z.string().optional(),
  next: z.string().min(4).max(128).nullable(),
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

  app.put('/api/security/passcode', async (request, reply) => {
    const { current, next } = PasscodeBody.parse(request.body);

    const existingHash = secretsRepo.get(db, 'passcode_hash');

    // If a passcode exists, current is required
    if (existingHash && !current) {
      return reply.status(401).send({ error: 'current_required' });
    }

    // Verify current passcode if one exists
    if (existingHash && current) {
      const valid = await verifyPasscode(current, existingHash);
      if (!valid) {
        return reply.status(401).send({ error: 'invalid_current' });
      }
    }

    // Set or remove passcode
    if (next === null) {
      // Remove passcode
      bumpSessionEpoch(() => secretsRepo.remove(db, 'passcode_hash'));

      // Clear the requester's cookie, with the attributes it was set with
      reply.clearCookie(SESSION_COOKIE_NAME, getSessionCookieOptions(request.protocol === 'https'));
    } else {
      // Set new passcode
      const newHash = await hashPasscode(next);
      const newEpoch = bumpSessionEpoch(() => secretsRepo.set(db, 'passcode_hash', newHash));

      // Issue a new session for the requester
      const secret = secretsRepo.get(db, 'server_secret');
      if (!secret) {
        return reply.status(500).send({ error: 'internal_error' });
      }

      const sessionValue = issueSession(secret, newEpoch, clock.now());
      reply.setCookie(SESSION_COOKIE_NAME, sessionValue, getSessionCookieOptions(request.protocol === 'https'));
    }

    return { ok: true };
  });

  app.delete('/api/security/passcode', async (request, reply) => {
    const body = z.object({ current: z.string() }).parse(request.body);

    const existingHash = secretsRepo.get(db, 'passcode_hash');
    if (!existingHash) {
      return reply.status(404).send({ error: 'not_found' });
    }

    // Verify current passcode
    const valid = await verifyPasscode(body.current, existingHash);
    if (!valid) {
      return reply.status(401).send({ error: 'invalid_current' });
    }

    // Remove passcode
    bumpSessionEpoch(() => secretsRepo.remove(db, 'passcode_hash'));
    reply.clearCookie(SESSION_COOKIE_NAME, getSessionCookieOptions(request.protocol === 'https'));
    return { ok: true };
  });

  app.post('/api/security/signout-all', async () => {
    bumpSessionEpoch();
    return { ok: true };
  });
}
