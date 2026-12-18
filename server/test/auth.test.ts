import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { openDb, migrate } from '../src/db/db.ts';
import { buildApp } from '../src/http/app.ts';
import { EventBus } from '../src/events.ts';
import { createTestClock } from './helpers.ts';
import { loadConfig } from '../src/config.ts';
import { seed } from '../src/seed.ts';
import * as secretsRepo from '../src/repo/secrets.ts';
import * as settingsRepo from '../src/repo/settings.ts';
import { hashPasscode } from '../src/security/passcode.ts';
import { issueSession } from '../src/security/session.ts';
import type { DatabaseSync } from '../src/db/db.ts';
import type { FastifyInstance } from 'fastify';

describe('auth', () => {
  let db: DatabaseSync;
  let app: FastifyInstance;
  const clock = createTestClock();

  beforeEach(async () => {
    db = openDb(':memory:');
    migrate(db);

    const bus = new EventBus();
    const config = loadConfig({ PORT: '4790', HOST: '127.0.0.1', DATA_DIR: './data' });

    await seed(db, clock);
    app = buildApp({ db, bus, config, clock });
    await app.ready();
  });

  afterEach(async () => {
    if (app) await app.close();
    if (db) db.close();
  });

  it('› no passcode → api open', async () => {
    // No passcode hash in DB → API is open
    const response = await app.inject({
      method: 'GET',
      url: '/api/bootstrap',
    });

    expect(response.statusCode).toBe(200);
    const bootstrap = JSON.parse(response.payload);
    expect(bootstrap.auth.required).toBe(false);
    expect(bootstrap.auth.exposedWithoutPasscode).toBe(false); // host is 127.0.0.1

    // Other API routes work without session
    const settingsResponse = await app.inject({
      method: 'GET',
      url: '/api/settings',
    });
    expect(settingsResponse.statusCode).toBe(200);
  });

  it('› with passcode → 401 without cookie, 200 after login', async () => {
    // Set a passcode hash
    const hash = await hashPasscode('test1234');
    secretsRepo.set(db, 'passcode_hash', hash);

    // Bootstrap now requires auth
    const bootstrapResponse = await app.inject({
      method: 'GET',
      url: '/api/bootstrap',
    });
    expect(bootstrapResponse.statusCode).toBe(401);

    // Protected routes return 401
    const settingsResponse = await app.inject({
      method: 'GET',
      url: '/api/settings',
    });
    expect(settingsResponse.statusCode).toBe(401);

    // Login with correct passcode
    const loginResponse = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: { passcode: 'test1234' },
    });
    expect(loginResponse.statusCode).toBe(200);
    const loginData = JSON.parse(loginResponse.payload);
    expect(loginData.ok).toBe(true);

    // Extract session cookie
    const setCookie = loginResponse.headers['set-cookie'] as string;
    expect(setCookie).toBeDefined();
    expect(setCookie).toContain('daedalus_session=');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Strict');
    expect(setCookie).toContain('Path=/');
    expect(setCookie).toContain('Max-Age=');

    // Now can access protected routes with cookie
    const authenticatedResponse = await app.inject({
      method: 'GET',
      url: '/api/bootstrap',
      headers: {
        cookie: setCookie.split(';')[0], // Just the name=value part
      },
    });
    expect(authenticatedResponse.statusCode).toBe(200);
  });

  it('› wrong passcode 401 and back-off after 5', async () => {
    // Set a passcode hash
    const hash = await hashPasscode('correct');
    secretsRepo.set(db, 'passcode_hash', hash);

    // First 5 wrong attempts get 401
    for (let i = 0; i < 5; i++) {
      const response = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { 'content-type': 'application/json' },
        payload: { passcode: 'wrong' },
      });
      expect(response.statusCode).toBe(401);
    }

    // 6th attempt gets 429 (locked for 1s after 5 failures)
    const blockedResponse = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: { passcode: 'wrong' },
    });
    expect(blockedResponse.statusCode).toBe(429);

    // Advance clock past the 1s lock (but not resetting counter)
    clock.advance(1100);

    // Next attempt is verified (one per window), fails → 401 and 2s lock
    const nextResponse = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: { passcode: 'wrong' },
    });
    expect(nextResponse.statusCode).toBe(401);

    // Inside the 2s window, correct passcode also gets 429
    const correctDuringLock = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: { passcode: 'correct' },
    });
    expect(correctDuringLock.statusCode).toBe(429);

    // Advance past 2s lock
    clock.advance(2100);

    // Now correct passcode works and resets back-off
    const correctResponse = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: { passcode: 'correct' },
    });
    expect(correctResponse.statusCode).toBe(200);
  });

  it('› signout-all invalidates existing cookie', async () => {
    // Set a passcode hash
    const hash = await hashPasscode('test1234');
    secretsRepo.set(db, 'passcode_hash', hash);

    // Login
    const loginResponse = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: { passcode: 'test1234' },
    });
    const setCookie = loginResponse.headers['set-cookie'] as string;
    const cookie = setCookie.split(';')[0];

    // Verify session works
    const checkResponse = await app.inject({
      method: 'GET',
      url: '/api/bootstrap',
      headers: { cookie },
    });
    expect(checkResponse.statusCode).toBe(200);

    // Signout all
    const signoutResponse = await app.inject({
      method: 'POST',
      url: '/api/security/signout-all',
      headers: {
        cookie,
        'content-type': 'application/json',
      },
    });
    expect(signoutResponse.statusCode).toBe(200);

    // Old cookie should no longer work
    const invalidResponse = await app.inject({
      method: 'GET',
      url: '/api/bootstrap',
      headers: { cookie },
    });
    expect(invalidResponse.statusCode).toBe(401);

    // Can login again and get new cookie
    const newLoginResponse = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: { passcode: 'test1234' },
    });
    expect(newLoginResponse.statusCode).toBe(200);
  });

  it('› change passcode requires current', async () => {
    // Set a passcode hash
    const hash = await hashPasscode('current123');
    secretsRepo.set(db, 'passcode_hash', hash);

    // Login
    const loginResponse = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: { passcode: 'current123' },
    });
    const setCookie = loginResponse.headers['set-cookie'] as string;
    const cookie = setCookie.split(';')[0];

    // Try to change without current → 401
    const noCurrentResponse = await app.inject({
      method: 'PUT',
      url: '/api/security/passcode',
      headers: {
        cookie,
        'content-type': 'application/json',
      },
      payload: { next: 'new456' },
    });
    expect(noCurrentResponse.statusCode).toBe(401);

    // Try with wrong current → 401
    const wrongCurrentResponse = await app.inject({
      method: 'PUT',
      url: '/api/security/passcode',
      headers: {
        cookie,
        'content-type': 'application/json',
      },
      payload: { current: 'wrong', next: 'new456' },
    });
    expect(wrongCurrentResponse.statusCode).toBe(401);

    // Change with correct current → 200
    const changeResponse = await app.inject({
      method: 'PUT',
      url: '/api/security/passcode',
      headers: {
        cookie,
        'content-type': 'application/json',
      },
      payload: { current: 'current123', next: 'new456' },
    });
    expect(changeResponse.statusCode).toBe(200);
  });

  it('› remove passcode requires current', async () => {
    // Set a passcode hash
    const hash = await hashPasscode('current123');
    secretsRepo.set(db, 'passcode_hash', hash);

    // Login
    const loginResponse = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: { passcode: 'current123' },
    });
    const setCookie = loginResponse.headers['set-cookie'] as string;
    const cookie = setCookie.split(';')[0];

    // Try to remove without current → 401
    const noCurrentResponse = await app.inject({
      method: 'DELETE',
      url: '/api/security/passcode',
      headers: {
        cookie,
        'content-type': 'application/json',
      },
      payload: {},
    });
    expect(noCurrentResponse.statusCode).toBe(401);

    // Try with wrong current → 401
    const wrongCurrentResponse = await app.inject({
      method: 'DELETE',
      url: '/api/security/passcode',
      headers: {
        cookie,
        'content-type': 'application/json',
      },
      payload: { current: 'wrong' },
    });
    expect(wrongCurrentResponse.statusCode).toBe(401);

    // Remove with correct current → 200
    const removeResponse = await app.inject({
      method: 'DELETE',
      url: '/api/security/passcode',
      headers: {
        cookie,
        'content-type': 'application/json',
      },
      payload: { current: 'current123' },
    });
    expect(removeResponse.statusCode).toBe(200);

    // Verify passcode hash is removed
    const storedHash = secretsRepo.get(db, 'passcode_hash');
    expect(storedHash).toBeNull();

    // The same app is open again, without a cookie
    const openResponse = await app.inject({
      method: 'GET',
      url: '/api/bootstrap',
    });
    expect(openResponse.statusCode).toBe(200);
  });

  it('› PUT never removes the passcode: next null → 400', async () => {
    const hash = await hashPasscode('current123');
    secretsRepo.set(db, 'passcode_hash', hash);
    const loginResponse = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: { passcode: 'current123' },
    });
    const cookie = (loginResponse.headers['set-cookie'] as string).split(';')[0];

    const response = await app.inject({
      method: 'PUT',
      url: '/api/security/passcode',
      headers: { cookie, 'content-type': 'application/json' },
      payload: { current: 'current123', next: null },
    });
    expect(response.statusCode).toBe(400);
    expect(secretsRepo.get(db, 'passcode_hash')).toBe(hash);
  });

  it('› env passcode seeded once', async () => {
    // Close existing instances first
    await app.close();
    db.close();

    // Fresh DB with env passcode
    db = openDb(':memory:');
    migrate(db);

    const bus = new EventBus();
    const config = loadConfig({
      PORT: '4790',
      HOST: '127.0.0.1',
      DATA_DIR: './data',
      DAEDALUS_PASSCODE: 'env-secret',
    });

    // Seed should hash and store the env passcode
    await seed(db, clock, config.passcode);

    const hash = secretsRepo.get(db, 'passcode_hash');
    expect(hash).toBeTruthy();
    expect(hash).toContain('scrypt$');

    // Build app with passcode
    app = buildApp({ db, bus, config, clock });
    await app.ready();

    // Should require auth (hook reads passcode_hash per request, no restart needed)
    const bootstrapResponse = await app.inject({
      method: 'GET',
      url: '/api/bootstrap',
    });
    expect(bootstrapResponse.statusCode).toBe(401);

    // Can login with env passcode
    const loginResponse = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: { passcode: 'env-secret' },
    });
    expect(loginResponse.statusCode).toBe(200);

    // Seeding again, with the same or another env passcode, keeps the stored hash
    await seed(db, clock, config.passcode);
    expect(secretsRepo.get(db, 'passcode_hash')).toBe(hash);
    await seed(db, clock, 'another-secret');
    expect(secretsRepo.get(db, 'passcode_hash')).toBe(hash);
  });

  it('› mutation without Content-Type → 415', async () => {
    // Set up with passcode
    const hash = await hashPasscode('test1234');
    secretsRepo.set(db, 'passcode_hash', hash);
    // Login
    const loginResponse = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: { passcode: 'test1234' },
    });
    const setCookie = loginResponse.headers['set-cookie'] as string;
    const cookie = setCookie.split(';')[0];

    // inject() labels an object payload application/json, so these send no
    // body or a string body, and no Content-Type: the guard must reject both
    // before the handler runs.
    const epoch = secretsRepo.get(db, 'session_epoch');
    const bodyless = await app.inject({
      method: 'POST',
      url: '/api/security/signout-all',
      headers: { cookie },
    });
    expect(bodyless.statusCode).toBe(415);
    expect(secretsRepo.get(db, 'session_epoch')).toBe(epoch);

    const unlabelled = await app.inject({
      method: 'PATCH',
      url: '/api/settings',
      headers: { cookie },
      payload: JSON.stringify({ theme: { mode: 'dark' } }),
    });
    expect(unlabelled.statusCode).toBe(415);
    expect(settingsRepo.get(db).theme.mode).toBe('auto');
  });

  it('› POST with empty body and Content-Type: application/json works', async () => {
    // Set up with passcode
    const hash = await hashPasscode('test1234');
    secretsRepo.set(db, 'passcode_hash', hash);
    // Login
    const loginResponse = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: { passcode: 'test1234' },
    });
    const setCookie = loginResponse.headers['set-cookie'] as string;
    const cookie = setCookie.split(';')[0];

    // POST with empty body and Content-Type: application/json (like signout-all)
    const signoutResponse = await app.inject({
      method: 'POST',
      url: '/api/security/signout-all',
      headers: {
        cookie,
        'content-type': 'application/json',
      },
      payload: '', // Empty body
    });
    expect(signoutResponse.statusCode).toBe(200);
  });

  // C1: Auth bypass tests
  it('› percent-encoded /api prefix → 401', async () => {
    const hash = await hashPasscode('test1234');
    secretsRepo.set(db, 'passcode_hash', hash);
    // Try percent-encoded /api
    const response1 = await app.inject({
      method: 'GET',
      url: '/%61pi/bootstrap',
    });
    expect(response1.statusCode).toBe(401);

    const response2 = await app.inject({
      method: 'GET',
      url: '/%61%70%69/settings',
    });
    expect(response2.statusCode).toBe(401);
  });

  it('› absolute-form URL → 401', async () => {
    const hash = await hashPasscode('test1234');
    secretsRepo.set(db, 'passcode_hash', hash);
    // The host is one the Host check answers, so the session check is what refuses it
    const response = await app.inject({
      method: 'GET',
      url: 'http://localhost/api/bootstrap',
    });
    expect(response.statusCode).toBe(401);
  });

  it('› /api/health with query string works', async () => {
    const hash = await hashPasscode('test1234');
    secretsRepo.set(db, 'passcode_hash', hash);
    const response = await app.inject({
      method: 'GET',
      url: '/api/health?x=1',
    });
    expect(response.statusCode).toBe(200);
  });

  it('› back-off windows grow 1s → 2s → 4s → 8s → 16s → 30s cap', async () => {
    const hash = await hashPasscode('test');
    secretsRepo.set(db, 'passcode_hash', hash);
    // First 5 failures → 1s lock
    for (let i = 0; i < 5; i++) {
      const response = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { 'content-type': 'application/json' },
        payload: { passcode: 'wrong' },
      });
      expect(response.statusCode).toBe(401);
    }

    // 6th attempt inside 1s window → 429
    const during1s = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: { passcode: 'wrong' },
    });
    expect(during1s.statusCode).toBe(429);

    // Advance past 1s lock, next attempt verified → 401, 2s lock
    clock.advance(1100);
    const try6 = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: { passcode: 'wrong' },
    });
    expect(try6.statusCode).toBe(401);

    // Inside 2s window → 429
    const during2s = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: { passcode: 'wrong' },
    });
    expect(during2s.statusCode).toBe(429);

    // Advance past 2s lock, next attempt verified → 401, 4s lock
    clock.advance(2100);
    const try7 = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: { passcode: 'wrong' },
    });
    expect(try7.statusCode).toBe(401);

    // Inside 4s window → 429
    clock.advance(1000);
    const during4s = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: { passcode: 'wrong' },
    });
    expect(during4s.statusCode).toBe(429);

    // Advance past 4s lock, next attempt verified → 401, 8s lock
    clock.advance(3100);
    const try8 = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: { passcode: 'wrong' },
    });
    expect(try8.statusCode).toBe(401);

    // Inside 8s window (just before end) → 429
    clock.advance(7900);
    const during8s = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: { passcode: 'wrong' },
    });
    expect(during8s.statusCode).toBe(429);

    // Advance past 8s lock, next attempt verified → 401, 16s lock
    clock.advance(200);
    const try9 = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: { passcode: 'wrong' },
    });
    expect(try9.statusCode).toBe(401);

    // Inside 16s window (just before end) → 429
    clock.advance(15900);
    const during16s = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: { passcode: 'wrong' },
    });
    expect(during16s.statusCode).toBe(429);

    // Advance past 16s lock, next attempt verified → 401, 30s lock (capped)
    clock.advance(300);
    const try10 = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: { passcode: 'wrong' },
    });
    expect(try10.statusCode).toBe(401);

    // Inside 30s window (just before end) → 429
    clock.advance(29900);
    const during30s = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: { passcode: 'wrong' },
    });
    expect(during30s.statusCode).toBe(429);

    // Advance past 30s lock, next attempt verified → 401, still 30s lock (capped)
    clock.advance(300);
    const try11 = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: { passcode: 'wrong' },
    });
    expect(try11.statusCode).toBe(401);
  });

  it('› a 429 says when to try again: retryAfterMs in the body, Retry-After in whole seconds, rounded up', async () => {
    secretsRepo.set(db, 'passcode_hash', await hashPasscode('correct'));
    const login = (passcode: string) =>
      app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { 'content-type': 'application/json' },
        payload: { passcode },
      });

    for (let i = 0; i < 5; i++) {
      const wrong = await login('wrong');
      expect(wrong.statusCode).toBe(401);
      expect(wrong.headers['retry-after']).toBeUndefined();
    }

    // The fifth failure locks for 1 s
    let blocked = await login('wrong');
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json()).toEqual({ error: 'rate_limited', retryAfterMs: 1000 });
    expect(blocked.headers['retry-after']).toBe('1');

    clock.advance(400);
    blocked = await login('correct');
    expect(blocked.json()).toEqual({ error: 'rate_limited', retryAfterMs: 600 });
    expect(blocked.headers['retry-after']).toBe('1');

    // Past it, one try is checked; it fails and the next lock is 2 s
    clock.advance(700);
    expect((await login('wrong')).statusCode).toBe(401);
    clock.advance(300);
    blocked = await login('wrong');
    expect(blocked.json()).toEqual({ error: 'rate_limited', retryAfterMs: 1700 });
    expect(blocked.headers['retry-after']).toBe('2');
  });

  it('› a 429 from the cap on attempts in flight says 1 s, the first lock', async () => {
    secretsRepo.set(db, 'passcode_hash', await hashPasscode('correct'));
    const burst = await Promise.all(
      Array.from({ length: 8 }, () =>
        app.inject({
          method: 'POST',
          url: '/api/auth/login',
          headers: { 'content-type': 'application/json' },
          payload: { passcode: 'wrong' },
        })
      )
    );
    const capped = burst.filter((r) => r.statusCode === 429);
    expect(capped.length).toBeGreaterThanOrEqual(3);
    for (const r of capped) {
      expect(r.json()).toEqual({ error: 'rate_limited', retryAfterMs: 1000 });
      expect(r.headers['retry-after']).toBe('1');
    }
  });

  // C2: Back-off tests
  it('› correct passcode during lockout → 429', async () => {
    const hash = await hashPasscode('correct');
    secretsRepo.set(db, 'passcode_hash', hash);
    // 5 wrong attempts to trigger lockout
    for (let i = 0; i < 5; i++) {
      await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { 'content-type': 'application/json' },
        payload: { passcode: 'wrong' },
      });
    }

    // Now locked - even correct passcode should get 429
    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: { passcode: 'correct' },
    });
    expect(response.statusCode).toBe(429);
  });

  it('› after 5 failures, parallel burst → exactly one verified', async () => {
    const hash = await hashPasscode('correct');
    secretsRepo.set(db, 'passcode_hash', hash);
    // First 5 failures to establish lock
    for (let i = 0; i < 5; i++) {
      await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { 'content-type': 'application/json' },
        payload: { passcode: 'wrong' },
      });
    }

    // Advance past the 1s lock
    clock.advance(1100);

    // 20 parallel attempts after window expires
    const promises = Array.from({ length: 20 }, () =>
      app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { 'content-type': 'application/json' },
        payload: { passcode: 'wrong' },
      })
    );

    const responses = await Promise.all(promises);
    const got401 = responses.filter((r) => r.statusCode === 401).length;
    const got429 = responses.filter((r) => r.statusCode === 429).length;

    // Exactly ONE should get 401 (verified), rest get 429
    expect(got401).toBe(1);
    expect(got429).toBe(19);
  });

  it('› after 5 failures, parallel wrong + correct → correct gets 429', async () => {
    const hash = await hashPasscode('correct');
    secretsRepo.set(db, 'passcode_hash', hash);
    // First 5 failures
    for (let i = 0; i < 5; i++) {
      await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { 'content-type': 'application/json' },
        payload: { passcode: 'wrong' },
      });
    }

    // Advance past the 1s lock
    clock.advance(1100);

    // Send 1 wrong and 1 correct in parallel
    const [wrongResponse, correctResponse] = await Promise.all([
      app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { 'content-type': 'application/json' },
        payload: { passcode: 'wrong' },
      }),
      app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { 'content-type': 'application/json' },
        payload: { passcode: 'correct' },
      }),
    ]);

    // Wrong is admitted (401), correct gets 429
    const admitted = [wrongResponse, correctResponse].filter((r) => r.statusCode === 401 || r.statusCode === 200);
    const blocked = [wrongResponse, correctResponse].filter((r) => r.statusCode === 429);

    expect(admitted.length).toBe(1);
    expect(blocked.length).toBe(1);
    expect(wrongResponse.statusCode).toBe(401);
    expect(correctResponse.statusCode).toBe(429);
  });

  it('› burst over 3 windows → exactly 1 verified per window', async () => {
    const hash = await hashPasscode('test');
    secretsRepo.set(db, 'passcode_hash', hash);
    // First 5 failures
    for (let i = 0; i < 5; i++) {
      await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { 'content-type': 'application/json' },
        payload: { passcode: 'wrong' },
      });
    }

    // Window 1: advance past 1s lock, burst 10 attempts
    clock.advance(1100);
    let promises = Array.from({ length: 10 }, () =>
      app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { 'content-type': 'application/json' },
        payload: { passcode: 'wrong' },
      })
    );
    let responses = await Promise.all(promises);
    let got401 = responses.filter((r) => r.statusCode === 401).length;
    expect(got401).toBe(1); // Exactly 1 verified in window 1

    // Window 2: advance past 2s lock, burst 10 attempts
    clock.advance(2100);
    promises = Array.from({ length: 10 }, () =>
      app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { 'content-type': 'application/json' },
        payload: { passcode: 'wrong' },
      })
    );
    responses = await Promise.all(promises);
    got401 = responses.filter((r) => r.statusCode === 401).length;
    expect(got401).toBe(1); // Exactly 1 verified in window 2

    // Window 3: advance past 4s lock, burst 10 attempts
    clock.advance(4100);
    promises = Array.from({ length: 10 }, () =>
      app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { 'content-type': 'application/json' },
        payload: { passcode: 'wrong' },
      })
    );
    responses = await Promise.all(promises);
    got401 = responses.filter((r) => r.statusCode === 401).length;
    expect(got401).toBe(1); // Exactly 1 verified in window 3
  });

  it('› parallel burst → at most 5 reach verification', async () => {
    const hash = await hashPasscode('correct');
    secretsRepo.set(db, 'passcode_hash', hash);
    // 20 parallel wrong attempts
    const promises = Array.from({ length: 20 }, () =>
      app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { 'content-type': 'application/json' },
        payload: { passcode: 'wrong' },
      })
    );

    const responses = await Promise.all(promises);
    const got401 = responses.filter((r) => r.statusCode === 401).length;
    const got429 = responses.filter((r) => r.statusCode === 429).length;

    // At most 5 should get 401 (reached verification), rest get 429
    expect(got401).toBeLessThanOrEqual(5);
    expect(got429).toBeGreaterThanOrEqual(15);
  });

  it('› wrong attempts that finish after a success do not lock the user out', async () => {
    const hash = await hashPasscode('correct');
    secretsRepo.set(db, 'passcode_hash', hash);
    const login = (passcode: string) =>
      app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { 'content-type': 'application/json' },
        payload: { passcode },
      });

    // From fresh state: 1 correct + 4 wrong in parallel. Five verifications share
    // four crypto threads, so at least one wrong one finishes after the success.
    const burst = await Promise.all([login('correct'), ...Array.from({ length: 4 }, () => login('wrong'))]);
    expect(burst.map((r) => r.statusCode)).toEqual([200, 401, 401, 401, 401]);

    // The success reset the back-off; the late failures don't bring it back
    for (let minute = 1; minute <= 3; minute++) {
      clock.advance(60_000);
      expect((await login('correct')).statusCode, `+${minute} min`).toBe(200);
    }
  });

  it('› capped attempts do not postpone the 15-minute decay', async () => {
    const login = (passcode: string) =>
      app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { 'content-type': 'application/json' },
        payload: { passcode },
      });

    // With no passcode set, attempts reach verification but never count as
    // failures, so after five the cap answers 429 until the state decays
    for (let i = 0; i < 5; i++) expect((await login('any')).statusCode).toBe(401);
    for (const wait of [5, 5, 4]) {
      clock.advance(wait * 60_000);
      expect((await login('any')).statusCode).toBe(429);
    }

    // 15 min after the last verified attempt the state is gone, despite the 429s
    secretsRepo.set(db, 'passcode_hash', await hashPasscode('correct'));
    clock.advance(60_000 + 1_000);
    expect((await login('correct')).statusCode).toBe(200);
  });

  // I1: CSRF content-type tests
  it('› CSRF bypass with quoted param → 415', async () => {
    const hash = await hashPasscode('test1234');
    secretsRepo.set(db, 'passcode_hash', hash);
    const loginResponse = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: { passcode: 'test1234' },
    });
    const setCookie = loginResponse.headers['set-cookie'] as string;
    const cookie = setCookie.split(';')[0];

    // Try with quoted parameter
    const response = await app.inject({
      method: 'POST',
      url: '/api/security/signout-all',
      headers: {
        cookie,
        'content-type': 'text/plain; x="application/json"',
      },
    });
    expect(response.statusCode).toBe(415);
  });

  it('› application/json with charset passes', async () => {
    const hash = await hashPasscode('test1234');
    secretsRepo.set(db, 'passcode_hash', hash);
    const loginResponse = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: { passcode: 'test1234' },
    });
    const setCookie = loginResponse.headers['set-cookie'] as string;
    const cookie = setCookie.split(';')[0];

    const response = await app.inject({
      method: 'POST',
      url: '/api/security/signout-all',
      headers: {
        cookie,
        'content-type': 'application/json; charset=utf-8',
      },
    });
    expect(response.statusCode).toBe(200);
  });

  it('› a session is issued from the secret, the epoch and the time alone; its length is for the reader', () => {
    expect(issueSession.length).toBe(3);
    const at = Date.parse('2026-12-13T10:00:00Z');
    const [payload] = issueSession('secret', 2, at).split('.');
    expect(JSON.parse(Buffer.from(payload, 'base64url').toString())).toEqual({ iat: at / 1000, epoch: 2 });
  });

  // I2: Session expiry tests
  it('› expired session → 401', async () => {
    const hash = await hashPasscode('test1234');
    secretsRepo.set(db, 'passcode_hash', hash);
    const secret = secretsRepo.get(db, 'server_secret')!;
    // Create an expired session (issued 31 days ago)
    const oldTime = clock.now() - 31 * 86400 * 1000;
    const expiredSession = issueSession(secret, 0, oldTime);

    const response = await app.inject({
      method: 'GET',
      url: '/api/bootstrap',
      headers: {
        cookie: `daedalus_session=${expiredSession}`,
      },
    });
    expect(response.statusCode).toBe(401);
  });

  it('› future-iat session → 401', async () => {
    const hash = await hashPasscode('test1234');
    secretsRepo.set(db, 'passcode_hash', hash);
    const secret = secretsRepo.get(db, 'server_secret')!;
    // Create a session issued 1 hour in the future
    const futureTime = clock.now() + 3600 * 1000;
    const futureSession = issueSession(secret, 0, futureTime);

    const response = await app.inject({
      method: 'GET',
      url: '/api/bootstrap',
      headers: {
        cookie: `daedalus_session=${futureSession}`,
      },
    });
    expect(response.statusCode).toBe(401);
  });

  it('› malformed session cookie → 401', async () => {
    const hash = await hashPasscode('test1234');
    secretsRepo.set(db, 'passcode_hash', hash);
    const response = await app.inject({
      method: 'GET',
      url: '/api/bootstrap',
      headers: {
        cookie: 'daedalus_session=malformed',
      },
    });
    expect(response.statusCode).toBe(401);
  });

  // I3: Passcode change invalidation tests
  it('› another session invalid after passcode change', async () => {
    const hash = await hashPasscode('old123');
    secretsRepo.set(db, 'passcode_hash', hash);
    // Login with first session
    const login1 = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: { passcode: 'old123' },
    });
    const cookie1 = (login1.headers['set-cookie'] as string).split(';')[0];

    // Login with second session
    const login2 = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: { passcode: 'old123' },
    });
    const cookie2 = (login2.headers['set-cookie'] as string).split(';')[0];

    // Change passcode using session 1
    const changeResponse = await app.inject({
      method: 'PUT',
      url: '/api/security/passcode',
      headers: {
        cookie: cookie1,
        'content-type': 'application/json',
      },
      payload: { current: 'old123', next: 'new456' },
    });
    expect(changeResponse.statusCode).toBe(200);

    // Session 2 should now be invalid
    const test2 = await app.inject({
      method: 'GET',
      url: '/api/bootstrap',
      headers: { cookie: cookie2 },
    });
    expect(test2.statusCode).toBe(401);
  });

  it('› requester stays logged in after passcode change', async () => {
    const hash = await hashPasscode('old123');
    secretsRepo.set(db, 'passcode_hash', hash);
    const loginResponse = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: { passcode: 'old123' },
    });
    const oldCookie = (loginResponse.headers['set-cookie'] as string).split(';')[0];

    // Change passcode
    const changeResponse = await app.inject({
      method: 'PUT',
      url: '/api/security/passcode',
      headers: {
        cookie: oldCookie,
        'content-type': 'application/json',
      },
      payload: { current: 'old123', next: 'new456' },
    });
    expect(changeResponse.statusCode).toBe(200);

    // Should get a new cookie in response
    const newCookie = (changeResponse.headers['set-cookie'] as string).split(';')[0];
    expect(newCookie).toBeTruthy();
    expect(newCookie).not.toBe(oldCookie);

    // New cookie should work
    const testResponse = await app.inject({
      method: 'GET',
      url: '/api/bootstrap',
      headers: { cookie: newCookie },
    });
    expect(testResponse.statusCode).toBe(200);
  });

  it('› old cookie fails after remove and re-set', async () => {
    const hash = await hashPasscode('pass123');
    secretsRepo.set(db, 'passcode_hash', hash);
    const loginResponse = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: { passcode: 'pass123' },
    });
    const oldCookie = (loginResponse.headers['set-cookie'] as string).split(';')[0];

    // Remove passcode
    await app.inject({
      method: 'DELETE',
      url: '/api/security/passcode',
      headers: {
        cookie: oldCookie,
        'content-type': 'application/json',
      },
      payload: { current: 'pass123' },
    });

    // Set new passcode (without current since removed)
    await app.inject({
      method: 'PUT',
      url: '/api/security/passcode',
      headers: {
        'content-type': 'application/json',
      },
      payload: { next: 'pass123' },
    });

    // Old cookie should not work
    const testResponse = await app.inject({
      method: 'GET',
      url: '/api/bootstrap',
      headers: { cookie: oldCookie },
    });
    expect(testResponse.statusCode).toBe(401);
  });

  // I4: test gaps
  it('› tampered session payload → 401', async () => {
    const hash = await hashPasscode('test1234');
    secretsRepo.set(db, 'passcode_hash', hash);
    const secret = secretsRepo.get(db, 'server_secret')!;
    // Create a valid session
    const validSession = issueSession(secret, 0, clock.now());
    const [payloadB64, hmac] = validSession.split('.');

    // Tamper with the payload (decode, modify, re-encode)
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString());
    payload.iat = payload.iat + 1; // Tamper
    const tamperedPayloadB64 = Buffer.from(JSON.stringify(payload)).toString('base64url');

    // Keep the original HMAC (it won't match the tampered payload)
    const tamperedSession = `${tamperedPayloadB64}.${hmac}`;

    const response = await app.inject({
      method: 'GET',
      url: '/api/bootstrap',
      headers: {
        cookie: `daedalus_session=${tamperedSession}`,
      },
    });
    expect(response.statusCode).toBe(401);
  });

  it('› CSRF with charset in quotes → 415', async () => {
    const hash = await hashPasscode('test1234');
    secretsRepo.set(db, 'passcode_hash', hash);
    const loginResponse = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: { passcode: 'test1234' },
    });
    const setCookie = loginResponse.headers['set-cookie'] as string;
    const cookie = setCookie.split(';')[0];

    // Try with charset in quotes (second quoted-parameter variant)
    const response = await app.inject({
      method: 'POST',
      url: '/api/security/signout-all',
      headers: {
        cookie,
        'content-type': 'text/plain; charset="application/json"',
      },
    });
    expect(response.statusCode).toBe(415);
  });

  // I4: exposedWithoutPasscode test
  it('› exposedWithoutPasscode true for non-loopback host', async () => {
    await app.close();
    const bus = new EventBus();
    const config = loadConfig({ PORT: '4790', HOST: '0.0.0.0', DATA_DIR: './data' });
    await seed(db, clock);
    app = buildApp({ db, bus, config, clock });
    await app.ready();

    const response = await app.inject({
      method: 'GET',
      url: '/api/bootstrap',
    });
    expect(response.statusCode).toBe(200);
    const bootstrap = JSON.parse(response.payload);
    expect(bootstrap.auth.exposedWithoutPasscode).toBe(true);
  });

  // Ride-along: CSRF always applies
  it('› CSRF applies without passcode', async () => {
    // No passcode set, but CSRF should still apply
    // Use a body-less POST with no Content-Type (the guard must reject it)
    const epoch = secretsRepo.get(db, 'session_epoch');
    const response = await app.inject({
      method: 'POST',
      url: '/api/security/signout-all',
      // No headers, no body
    });
    expect(response.statusCode).toBe(415);
    expect(secretsRepo.get(db, 'session_epoch')).toBe(epoch);
  });

  // Ride-along: __proto__ protection
  it('› __proto__ in body → 400', async () => {
    const hash = await hashPasscode('test1234');
    secretsRepo.set(db, 'passcode_hash', hash);
    const loginResponse = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: { passcode: 'test1234' },
    });
    const setCookie = loginResponse.headers['set-cookie'] as string;
    const cookie = setCookie.split(';')[0];

    const response = await app.inject({
      method: 'PUT',
      url: '/api/security/passcode',
      headers: {
        cookie,
        'content-type': 'application/json',
      },
      payload: '{"__proto__":{"polluted":true},"next":"test"}',
    });
    expect(response.statusCode).toBe(400);
  });

  describe('› the session cookie', () => {
    const DAY = 86400 * 1000;

    /** The Set-Cookie header's attributes, by lower-case name (flags as true). */
    function attributes(setCookie: string): Record<string, string | true> {
      const [, ...parts] = setCookie.split(';').map((part) => part.trim());
      return Object.fromEntries(
        parts.map((part) => {
          const [name, ...value] = part.split('=');
          return [name.toLowerCase(), value.length ? value.join('=') : true];
        })
      );
    }

    async function signIn(target: FastifyInstance, headers: Record<string, string> = {}) {
      const res = await target.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { ...headers, 'content-type': 'application/json' },
        payload: { passcode: 'test1234' },
      });
      expect(res.statusCode).toBe(200);
      return res.headers['set-cookie'] as string;
    }

    it('› lives for the longest session (365 days), so a longer session length reaches existing sign-ins', async () => {
      secretsRepo.set(db, 'passcode_hash', await hashPasscode('test1234'));
      const setCookie = await signIn(app);
      // The browser keeps it for the maximum; the server's check (iat + sessionDays) decides
      expect(attributes(setCookie)['max-age']).toBe(String(365 * 86400));
      const cookie = setCookie.split(';')[0];
      const bootstrap = () => app.inject({ method: 'GET', url: '/api/bootstrap', headers: { cookie } });

      const patch = (sessionDays: number) =>
        app.inject({
          method: 'PATCH',
          url: '/api/settings',
          headers: { cookie, 'content-type': 'application/json' },
          payload: { security: { sessionDays } },
        });
      expect((await patch(60)).statusCode).toBe(200);

      // Past the 30 days it was signed in for: still signed in under 60
      clock.advance(31 * DAY);
      expect((await bootstrap()).statusCode).toBe(200);

      // Shortening still ends it
      expect((await patch(30)).statusCode).toBe(200);
      expect((await bootstrap()).statusCode).toBe(401);
    });

    it('› the passcode change cookie lives for the longest session too', async () => {
      secretsRepo.set(db, 'passcode_hash', await hashPasscode('test1234'));
      const cookie = (await signIn(app)).split(';')[0];
      const res = await app.inject({
        method: 'PUT',
        url: '/api/security/passcode',
        headers: { cookie, 'content-type': 'application/json' },
        payload: { current: 'test1234', next: 'test5678' },
      });
      expect(res.statusCode).toBe(200);
      expect(attributes(res.headers['set-cookie'] as string)['max-age']).toBe(String(365 * 86400));
    });

    it('› is Secure over https through a trusted proxy, and not over plain http', async () => {
      const proxied = buildApp({
        db,
        bus: new EventBus(),
        clock,
        config: loadConfig({ HOST: '127.0.0.1', DATA_DIR: './data', TRUST_PROXY: '1' }),
      });
      await proxied.ready();
      try {
        secretsRepo.set(db, 'passcode_hash', await hashPasscode('test1234'));

        const https = await signIn(proxied, { 'x-forwarded-proto': 'https' });
        expect(attributes(https).secure).toBe(true);

        const http = await signIn(proxied, { 'x-forwarded-proto': 'http' });
        expect(attributes(http).secure).toBeUndefined();
        expect(attributes(await signIn(proxied)).secure).toBeUndefined();

        // The passcode change cookie follows the same rule
        const change = await proxied.inject({
          method: 'PUT',
          url: '/api/security/passcode',
          headers: { cookie: https.split(';')[0], 'x-forwarded-proto': 'https', 'content-type': 'application/json' },
          payload: { current: 'test1234', next: 'test5678' },
        });
        expect(change.statusCode).toBe(200);
        expect(attributes(change.headers['set-cookie'] as string).secure).toBe(true);
      } finally {
        await proxied.close();
      }
    });

    it('› the cookie that clears it (sign out, passcode removed) has the attributes of the one that set it', async () => {
      const proxied = buildApp({
        db,
        bus: new EventBus(),
        clock,
        config: loadConfig({ HOST: '127.0.0.1', DATA_DIR: './data', TRUST_PROXY: '1' }),
      });
      await proxied.ready();
      try {
        secretsRepo.set(db, 'passcode_hash', await hashPasscode('test1234'));
        const shape = (setCookie: string) => {
          const { 'max-age': _maxAge, expires: _expires, ...rest } = attributes(setCookie);
          return rest;
        };

        for (const proto of ['https', 'http']) {
          const set = await signIn(proxied, { 'x-forwarded-proto': proto });
          const out = await proxied.inject({
            method: 'POST',
            url: '/api/auth/logout',
            headers: { cookie: set.split(';')[0], 'x-forwarded-proto': proto, 'content-type': 'application/json' },
            payload: {},
          });
          expect(out.statusCode, proto).toBe(200);
          const cleared = out.headers['set-cookie'] as string;
          expect(shape(cleared), proto).toEqual(shape(set));
          expect(new Date(String(attributes(cleared).expires)).getTime(), proto).toBe(0);
          expect(attributes(cleared)['max-age'] ?? '0', proto).toBe('0'); // never the set cookie's 365 days
        }

        // Removing the passcode clears the requester's cookie the same way
        const set = await signIn(proxied, { 'x-forwarded-proto': 'https' });
        const removed = await proxied.inject({
          method: 'DELETE',
          url: '/api/security/passcode',
          headers: { cookie: set.split(';')[0], 'x-forwarded-proto': 'https', 'content-type': 'application/json' },
          payload: { current: 'test1234' },
        });
        expect(removed.statusCode).toBe(200);
        expect(shape(removed.headers['set-cookie'] as string)).toEqual(shape(set));
      } finally {
        await proxied.close();
      }
    });

    it('› ignores X-Forwarded-Proto without TRUST_PROXY', async () => {
      secretsRepo.set(db, 'passcode_hash', await hashPasscode('test1234'));
      expect(attributes(await signIn(app, { 'x-forwarded-proto': 'https' })).secure).toBeUndefined();
    });
  });
});
