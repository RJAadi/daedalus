/**
 * Signed out: a 401 anywhere, or the event stream dropping when the server
 * says this browser isn't signed in, goes to Login once, and Login says why.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { session, SIGNED_OUT, SIGNED_OUT_HERE, UNSAVED_DROPPED } from '../src/lib/session.svelte.ts';
import { api } from '../src/lib/api.ts';

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)));
  return { promise, resolve, reject };
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

beforeEach(() => session.begin());
afterEach(() => {
  vi.unstubAllGlobals();
  session.unsaved = () => false;
  session.begin();
});

describe('signed out', () => {
  it('goes to Login once however many calls are refused, with the first reason', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(401, { error: 'unauthorized' })));
    const calls = [api.bootstrap(), api.pages.content('p'), api.settings.patch({}), api.notebooks.remove('n')];
    await Promise.allSettled(calls);
    expect(session.signedOut).toBe(true);
    expect(session.note).toBe(SIGNED_OUT);
    session.end('Something else');
    expect(session.note).toBe(SIGNED_OUT);
  });

  it('a wrong passcode is an answer, not a sign-out', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(401, { error: 'invalid_passcode' })));
    await expect(api.auth.login('nope')).rejects.toMatchObject({ status: 401, body: { error: 'invalid_passcode' } });
    expect(session.signedOut).toBe(false);
  });

  it('says changes were waiting when the app says so', async () => {
    session.unsaved = () => true;
    vi.stubGlobal('fetch', vi.fn(async () => json(401, { error: 'unauthorized' })));
    await api.bootstrap().catch(() => {});
    expect(session.note).toBe(UNSAVED_DROPPED);
  });

  it('puts a sign-out that comes during a restore down to it', async () => {
    const reply = deferred<Response>();
    vi.stubGlobal('fetch', vi.fn(() => reply.promise));
    const restoring = session.because('Backup restored. Sign in again.', () => api.backups.restore(new Blob(['zip'])));
    session.end();
    reply.resolve(json(200, { ok: true, safetyBackup: 's' }));
    await restoring;
    expect(session.note).toBe('Backup restored. Sign in again.');
  });

  it('Sign out clears the cookie on the server, then shows Login', async () => {
    const fetch = vi.fn(async () => json(200, { ok: true }));
    vi.stubGlobal('fetch', fetch);
    await session.signOut();
    expect(fetch).toHaveBeenCalledWith('/api/auth/logout', expect.objectContaining({ method: 'POST' }));
    expect(session.signedOut).toBe(true);
    expect(session.note).toBe(SIGNED_OUT_HERE);
  });

  it('after the stream drops, asks the server: signed out → Login; signed in, no passcode or unreachable → nothing', async () => {
    const status = vi.fn();
    vi.stubGlobal('fetch', status);

    status.mockResolvedValueOnce(json(200, { required: true, authenticated: true }));
    await session.check();
    status.mockResolvedValueOnce(json(200, { required: false, authenticated: false }));
    await session.check();
    status.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await session.check();
    expect(session.signedOut).toBe(false);

    status.mockResolvedValueOnce(json(200, { required: true, authenticated: false }));
    await session.check();
    expect(session.signedOut).toBe(true);
    expect(status.mock.calls.every(([url]) => url === '/api/auth/status')).toBe(true);
  });

  it('a passcode change made here: the stream it drops is checked once the new session is in', async () => {
    const reply = deferred<Response>();
    const status = vi.fn(async () => json(200, { required: true, authenticated: true }));
    vi.stubGlobal('fetch', vi.fn((url: string) => (url === '/api/auth/status' ? status() : reply.promise)));
    const changing = session.renewing(() => api.security.setPasscode({ next: 'new-one' }));
    // The server ended the stream before the answer (and its cookie) came back: no asking yet
    await session.check();
    expect(status).not.toHaveBeenCalled();
    reply.resolve(json(200, { ok: true }));
    await changing;
    await vi.waitFor(() => expect(status).toHaveBeenCalledTimes(1));
    expect(session.signedOut).toBe(false);
  });
});
