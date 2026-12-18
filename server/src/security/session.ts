/**
 * Session cookie management
 * Cookie format: base64url({iat,epoch}).hmac
 */

import { createHmac, timingSafeEqual } from 'node:crypto';
import { SESSION_DAYS } from '../../../shared/src/schemas.ts';

const SESSION_COOKIE_NAME = 'daedalus_session';

/**
 * Issue a session cookie value
 * @param secret - HMAC secret (server_secret)
 * @param epoch - Session epoch (bumped on signout-all)
 * @param currentTime - Current time in ms (from clock); readSession decides how long it lasts
 * @returns Cookie value: base64url({iat,epoch}).hmac
 */
export function issueSession(secret: string, epoch: number, currentTime: number): string {
  const iat = Math.floor(currentTime / 1000);
  const payload = JSON.stringify({ iat, epoch });
  const payloadB64 = Buffer.from(payload).toString('base64url');

  const hmac = createHmac('sha256', secret).update(payloadB64).digest('base64url');

  return `${payloadB64}.${hmac}`;
}

/**
 * Read and validate a session cookie
 * @param cookie - Cookie value to validate
 * @param secret - HMAC secret (server_secret)
 * @param currentEpoch - Current session epoch
 * @param currentTime - Current time in ms (from clock)
 * @param sessionDays - Session duration in days
 * @returns true if valid, false otherwise
 */
export function readSession(
  cookie: string | undefined,
  secret: string,
  currentEpoch: number,
  currentTime: number,
  sessionDays: number
): boolean {
  if (!cookie) return false;

  const parts = cookie.split('.');
  if (parts.length !== 2) return false;

  const [payloadB64, providedHmac] = parts;

  // Verify HMAC
  const expectedHmac = createHmac('sha256', secret).update(payloadB64).digest('base64url');

  const expectedHmacBuf = Buffer.from(expectedHmac);
  const providedHmacBuf = Buffer.from(providedHmac);

  // Guard length mismatch for timing-safe compare
  if (expectedHmacBuf.length !== providedHmacBuf.length) {
    return false;
  }

  if (!timingSafeEqual(expectedHmacBuf, providedHmacBuf)) {
    return false;
  }

  // Parse payload
  try {
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString());
    const { iat, epoch } = payload;

    if (typeof iat !== 'number' || typeof epoch !== 'number') {
      return false;
    }

    // Check epoch matches
    if (epoch !== currentEpoch) {
      return false;
    }

    const iatMs = iat * 1000;

    // Reject expired sessions
    if (expiresAt(iat, sessionDays) <= currentTime) {
      return false;
    }

    // Reject future-dated sessions (more than 5 min in future)
    if (iatMs > currentTime + 5 * 60 * 1000) {
      return false;
    }

    return true;
  } catch {
    return false;
  }
}

/** When a session issued at `iat` (seconds) expires, in ms: valid while the time is before it. */
function expiresAt(iat: number, sessionDays: number): number {
  return iat * 1000 + sessionDays * 86400 * 1000;
}

/**
 * When a cookie that readSession accepted expires (epoch ms), under
 * `sessionDays`. Null if its payload can't be read. It verifies nothing:
 * call it only on a cookie that has passed readSession.
 */
export function sessionExpiresAt(cookie: string, sessionDays: number): number | null {
  try {
    const { iat } = JSON.parse(Buffer.from(cookie.split('.')[0], 'base64url').toString());
    return typeof iat === 'number' ? expiresAt(iat, sessionDays) : null;
  } catch {
    return null;
  }
}

/**
 * Options for setting the session cookie. Its Max-Age is the longest a session
 * can last, so the browser keeps it through any later change of the session
 * length and the server's check (iat + the current sessionDays) alone decides
 * when it ends. `secure` adds Secure: pass whether the request came over
 * HTTPS (request.protocol, which honours TRUST_PROXY), so plain http on
 * localhost or a LAN still signs in.
 */
export function getSessionCookieOptions(secure: boolean) {
  return {
    httpOnly: true,
    sameSite: 'strict' as const,
    path: '/',
    secure,
    maxAge: SESSION_DAYS.max * 86400, // seconds
  };
}

export { SESSION_COOKIE_NAME };
