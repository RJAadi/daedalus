import { describe, it, expect, vi } from 'vitest';
import { createTestDb, createTestClock } from './helpers.ts';
import { createEventStreamRegistry, SHUTDOWN_FRAME, type EventStream } from '../src/http/eventStreamRegistry.ts';
import * as secretsRepo from '../src/repo/secrets.ts';
import * as settingsRepo from '../src/repo/settings.ts';
import { hashPasscode } from '../src/security/passcode.ts';
import { issueSession } from '../src/security/session.ts';
import type { Clock } from '../src/config.ts';

const DAY = 86_400_000;

describe('eventStreamRegistry', () => {
  it('allows(null) is true when no passcode, false when passcode set', () => {
    const db = createTestDb();
    const clock = createTestClock();
    const registry = createEventStreamRegistry({ db, clock });

    expect(registry.allows(null)).toBe(true);

    // Set passcode
    secretsRepo.set(db, 'passcode_hash', 'some-hash');
    expect(registry.allows(null)).toBe(false);

    db.close();
  });

  it('allows(session) verifies the session', async () => {
    const db = createTestDb();
    const clock = createTestClock();
    const registry = createEventStreamRegistry({ db, clock });

    const hash = await hashPasscode('test');
    secretsRepo.set(db, 'passcode_hash', hash);
    secretsRepo.set(db, 'server_secret', 'secret');
    secretsRepo.set(db, 'session_epoch', '0');

    const validSession = issueSession('secret', 0, clock.now());
    expect(registry.allows(validSession)).toBe(true);

    const invalidSession = issueSession('wrong-secret', 0, clock.now());
    expect(registry.allows(invalidSession)).toBe(false);

    db.close();
  });

  it('revalidate ends streams that no longer pass allows', async () => {
    const db = createTestDb();
    const clock = createTestClock();
    const registry = createEventStreamRegistry({ db, clock });

    let ended = false;
    const stream = {
      session: null,
      end: () => {
        ended = true;
      },
    };

    registry.add(stream);
    expect(registry.size).toBe(1);

    // No passcode → stream allowed
    expect(registry.allows(null)).toBe(true);

    // Set passcode → stream no longer allowed
    const hash = await hashPasscode('test');
    secretsRepo.set(db, 'passcode_hash', hash);
    expect(registry.allows(null)).toBe(false);

    // Revalidate ends the stream
    registry.revalidate();
    expect(ended).toBe(true);
    expect(registry.size).toBe(0);

    db.close();
  });

  it('endAll sends shutdown frame and ends every stream', () => {
    const db = createTestDb();
    const clock = createTestClock();
    const registry = createEventStreamRegistry({ db, clock });

    const frames: string[] = [];
    const stream1 = {
      session: null,
      end: (frame?: string) => {
        if (frame) frames.push(frame);
      },
    };
    const stream2 = {
      session: null,
      end: (frame?: string) => {
        if (frame) frames.push(frame);
      },
    };

    registry.add(stream1);
    registry.add(stream2);
    expect(registry.size).toBe(2);

    registry.endAll();

    expect(frames).toHaveLength(2);
    expect(frames[0]).toBe(SHUTDOWN_FRAME);
    expect(frames[1]).toBe(SHUTDOWN_FRAME);
    expect(registry.size).toBe(0);

    db.close();
  });

  it('a session signed with the old server_secret fails once server_secret changes', () => {
    const db = createTestDb();
    const clock = createTestClock();
    secretsRepo.set(db, 'server_secret', 'secret-a');
    secretsRepo.set(db, 'session_epoch', '0');

    const registry = createEventStreamRegistry({ db, clock });
    const session = issueSession('secret-a', 0, clock.now());
    const stream: EventStream = { session, end: vi.fn() };

    registry.add(stream);
    registry.revalidate();
    expect(stream.end).not.toHaveBeenCalled();
    expect(registry.size).toBe(1);

    // Change secret (epoch unchanged)
    secretsRepo.set(db, 'server_secret', 'secret-b-different');
    registry.revalidate();

    expect(stream.end).toHaveBeenCalledOnce();
    expect(registry.size).toBe(0);

    db.close();
  });

  it.each([
    ['expired', 1],
    ['still valid, sessionDays doubled since', 2],
  ])('an expiry timer that fires after its stream was removed does nothing (session %s)', (_which, factor) => {
    const db = createTestDb();
    const clock = createTestClock();
    secretsRepo.set(db, 'server_secret', 'secret');
    secretsRepo.set(db, 'session_epoch', '0');

    // A clock whose clearTimeout doesn't stop the timer, as when its callback is already queued.
    const leaky: Clock = {
      now: () => clock.now(),
      setTimeout: (fn, ms) => clock.setTimeout(fn, ms),
      clearTimeout: () => {},
    };
    const registry = createEventStreamRegistry({ db, clock: leaky });
    const { sessionDays } = settingsRepo.get(db).security;
    const stream: EventStream = { session: issueSession('secret', 0, clock.now()), end: vi.fn() };

    registry.add(stream);
    registry.remove(stream);
    settingsRepo.patch(db, { security: { sessionDays: sessionDays * factor } });

    // The timer fires; the stream already left, so it is neither ended nor put back.
    clock.advance(sessionDays * DAY);

    expect(stream.end).not.toHaveBeenCalled();
    expect(registry.size).toBe(0);

    db.close();
  });
});
