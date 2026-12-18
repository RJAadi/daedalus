/**
 * The open `GET /api/events` streams, and the session check they must keep passing.
 *
 * buildApp creates one registry per app. The events route adds every stream it
 * opens. Whatever changes the secrets or the session length (passcode set,
 * change or remove, signout-all, a backup restore, `security.sessionDays`)
 * calls `revalidate()` afterwards, which ends every stream the current state
 * no longer allows. A stream with a session also ends when that session
 * expires, on a timer of the injected clock.
 */

import type { DatabaseSync } from '../db/db.ts';
import type { Clock } from '../config.ts';
import * as secretsRepo from '../repo/secrets.ts';
import * as settingsRepo from '../repo/settings.ts';
import { sessionExpiresAt } from '../security/session.ts';
import { validateSession } from './routes/auth.ts';

export interface EventStream {
  /** The session cookie the stream was opened with, as the session check verified it; null without a passcode. */
  readonly session: string | null;
  /** Stops the ping and the bus subscription, writes `finalFrame` if given, then ends the response. */
  end(finalFrame?: string): void;
}

export interface EventStreamRegistry {
  /**
   * Whether a stream opened with `session` may be open under the current
   * secrets and settings: the session still passes the session check
   * (signature, epoch, expiry), or, for a stream without one, no passcode is set.
   */
  allows(session: string | null): boolean;
  add(stream: EventStream): void;
  remove(stream: EventStream): void;
  /** Ends every stream that `allows` now refuses, writing nothing to it first. */
  revalidate(): void;
  /** Ends every stream with a final `shutdown` frame (the app is closing). */
  endAll(): void;
  /** The number of open streams. */
  readonly size: number;
}

export const SHUTDOWN_FRAME = 'event: shutdown\ndata: {}\n\n';

/** The longest delay a Node timer takes (about 24.8 days); a longer expiry is reached in steps. */
const MAX_TIMER_MS = 2 ** 31 - 1;

export function createEventStreamRegistry({ db, clock }: { db: DatabaseSync; clock: Clock }): EventStreamRegistry {
  /** Each open stream, with its expiry timer (null without a session). */
  const open = new Map<EventStream, unknown>();

  function allows(session: string | null): boolean {
    if (session === null) return secretsRepo.get(db, 'passcode_hash') === null;
    return validateSession(db, session, clock.now(), settingsRepo.get(db).security.sessionDays);
  }

  function disarm(stream: EventStream): void {
    const timer = open.get(stream);
    if (timer !== undefined && timer !== null) clock.clearTimeout(timer as ReturnType<typeof setTimeout>);
  }

  /** (Re)sets the timer for the end of the stream's session under the current sessionDays. */
  function arm(stream: EventStream): void {
    disarm(stream);
    const expiresAt =
      stream.session === null ? null : sessionExpiresAt(stream.session, settingsRepo.get(db).security.sessionDays);
    if (expiresAt === null) {
      open.set(stream, null);
      return;
    }
    const delay = Math.min(Math.max(expiresAt - clock.now(), 0), MAX_TIMER_MS);
    open.set(
      stream,
      clock.setTimeout(() => {
        // A timer that fires after its stream left must not put the stream back.
        if (!open.has(stream)) return;
        open.set(stream, null);
        check(stream);
      }, delay)
    );
  }

  /** Ends the stream if `allows` refuses it; otherwise re-arms its expiry timer. */
  function check(stream: EventStream): void {
    if (!open.has(stream)) return;
    if (allows(stream.session)) {
      arm(stream);
      return;
    }
    disarm(stream);
    open.delete(stream);
    stream.end();
  }

  return {
    allows,
    add: (stream) => arm(stream),
    remove(stream) {
      disarm(stream);
      open.delete(stream);
    },
    revalidate() {
      for (const stream of [...open.keys()]) check(stream);
    },
    endAll() {
      for (const stream of [...open.keys()]) {
        disarm(stream);
        open.delete(stream);
        stream.end(SHUTDOWN_FRAME);
      }
    },
    get size() {
      return open.size;
    },
  };
}
