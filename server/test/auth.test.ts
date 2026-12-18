import { describe, it, expect } from 'vitest';
import { makeApp } from './helpers.ts';
import * as secretsRepo from '../src/repo/secrets.ts';
import { hashPasscode } from '../src/security/passcode.ts';

describe('auth routes', () => {
  it('GET /api/auth/status returns required:false when no passcode', async () => {
    const { app, close } = makeApp();

    const response = await app.inject({
      method: 'GET',
      url: '/api/auth/status',
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ required: false, authenticated: false });

    await close();
  });

  it('GET /api/auth/status returns required:true when passcode is set', async () => {
    const { app, db, close } = makeApp();
    const hash = await hashPasscode('test1234');
    secretsRepo.set(db, 'passcode_hash', hash);

    const response = await app.inject({
      method: 'GET',
      url: '/api/auth/status',
    });

    expect(response.statusCode).toBe(200);
    const json = response.json();
    expect(json.required).toBe(true);
    expect(json.authenticated).toBe(false);

    await close();
  });

  it('POST /api/auth/login succeeds with correct passcode', async () => {
    const { app, db, close } = makeApp();
    const hash = await hashPasscode('test1234');
    secretsRepo.set(db, 'passcode_hash', hash);
    secretsRepo.set(db, 'server_secret', 'test-secret');
    secretsRepo.set(db, 'session_epoch', '0');

    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: { passcode: 'test1234' },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true });
    expect(response.headers['set-cookie']).toBeDefined();
    expect(response.headers['set-cookie']).toContain('daedalus_session=');

    await close();
  });

  it('POST /api/auth/login fails with wrong passcode', async () => {
    const { app, db, close } = makeApp();
    const hash = await hashPasscode('test1234');
    secretsRepo.set(db, 'passcode_hash', hash);

    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: { passcode: 'wrong' },
    });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({ error: 'invalid_passcode' });

    await close();
  });

  it('POST /api/auth/logout clears the cookie', async () => {
    const { app, close } = makeApp();

    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { 'content-type': 'application/json' },
      payload: {},
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true });
    // Cookie clearing is indicated by Max-Age=0 or Expires in the past
    const cookie = response.headers['set-cookie'];
    expect(cookie).toBeDefined();

    await close();
  });

  it('protected routes require auth when passcode is set', async () => {
    const { app, db, close } = makeApp();
    const hash = await hashPasscode('test1234');
    secretsRepo.set(db, 'passcode_hash', hash);

    const response = await app.inject({
      method: 'GET',
      url: '/api/bootstrap',
    });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({ error: 'unauthorized' });

    await close();
  });

  it('DELETE /api/security/passcode with wrong current returns 401 and passcode unchanged', async () => {
    const { app, db, close } = makeApp();
    const hash = await hashPasscode('test1234');
    secretsRepo.set(db, 'passcode_hash', hash);
    secretsRepo.set(db, 'server_secret', 'test-secret');
    secretsRepo.set(db, 'session_epoch', '0');

    // Login first to get a session
    const loginResponse = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: { passcode: 'test1234' },
    });
    expect(loginResponse.statusCode).toBe(200);
    const cookie = loginResponse.headers['set-cookie'];

    const response = await app.inject({
      method: 'DELETE',
      url: '/api/security/passcode',
      headers: { 'content-type': 'application/json', cookie },
      payload: { current: 'wrong' },
    });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({ error: 'invalid_current' });

    // Passcode should still be set
    const stillExists = secretsRepo.get(db, 'passcode_hash');
    expect(stillExists).toBe(hash);

    await close();
  });

  it('DELETE /api/security/passcode with correct current removes passcode', async () => {
    const { app, db, close } = makeApp();
    const hash = await hashPasscode('test1234');
    secretsRepo.set(db, 'passcode_hash', hash);
    secretsRepo.set(db, 'server_secret', 'test-secret');
    secretsRepo.set(db, 'session_epoch', '0');

    // Login first to get a session
    const loginResponse = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: { passcode: 'test1234' },
    });
    expect(loginResponse.statusCode).toBe(200);
    const cookie = loginResponse.headers['set-cookie'];

    const response = await app.inject({
      method: 'DELETE',
      url: '/api/security/passcode',
      headers: { 'content-type': 'application/json', cookie },
      payload: { current: 'test1234' },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true });

    // Passcode should be removed
    const stillExists = secretsRepo.get(db, 'passcode_hash');
    expect(stillExists).toBeNull();

    await close();
  });
});
