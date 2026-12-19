import { describe, it, expect, afterEach } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { hostCheck, isLoopbackBind } from '../src/http/hostCheck.ts';
import { seed } from '../src/seed.ts';
import { makeApp } from './helpers.ts';

const LOOPBACK_NAMES = ['localhost', 'localhost:4790', 'LOCALHOST:4791', '127.0.0.1', '127.0.0.1:4790', '[::1]', '[::1]:4790'];
const IP_LITERALS = ['192.168.1.10', '192.168.1.10:4790', '10.0.0.5', '172.17.0.1:4790', '[fe80::1]', '[2001:db8::1]:4790', '[::ffff:192.168.1.1]'];
const NAMES = ['rebind.example', 'rebind.example:4790', 'notes.lan', '192.168.1.10.nip.io', 'localhost.example', '127.0.0.1.example'];
const MALFORMED = ['', undefined, 'not a host/', 'user@notes.lan', 'notes.lan/x'];

describe('hostCheck', () => {
  describe('on a loopback bind', () => {
    it('answers localhost, 127.0.0.1 and [::1] on any port', () => {
      const check = hostCheck({ host: '127.0.0.1', hosts: [] }, () => false);
      for (const host of LOOPBACK_NAMES) expect(check(host), host).toBe(true);
    });

    it('refuses every other name and IP address, with or without a passcode, whatever DAEDALUS_HOSTS lists', () => {
      for (const passcode of [false, true]) {
        const check = hostCheck({ host: '127.0.0.1', hosts: ['notes.lan'] }, () => passcode);
        for (const host of [...IP_LITERALS, ...NAMES, ...MALFORMED]) expect(check(host), `${host} (passcode ${passcode})`).toBe(false);
      }
    });
  });

  describe('on any other bind, with no passcode', () => {
    it('answers the loopback names and any IP address, v4 or bracketed v6, with or without a port', () => {
      for (const bind of ['0.0.0.0', '::', '192.168.1.1']) {
        const check = hostCheck({ host: bind, hosts: [] }, () => false);
        for (const host of [...LOOPBACK_NAMES, ...IP_LITERALS]) expect(check(host), `${host} on ${bind}`).toBe(true);
      }
    });

    it('refuses other names (a rebinding page sends its own) and malformed Hosts', () => {
      const check = hostCheck({ host: '0.0.0.0', hosts: [] }, () => false);
      for (const host of [...NAMES, ...MALFORMED]) expect(check(host), host).toBe(false);
    });

    it('answers the names DAEDALUS_HOSTS lists, case-insensitively and on any port, and no others', () => {
      const check = hostCheck({ host: '0.0.0.0', hosts: ['notes.lan', 'notes.example.com'] }, () => false);
      for (const host of ['notes.lan', 'NOTES.lan:8080', 'notes.example.com', 'notes.example.com:443']) expect(check(host), host).toBe(true);
      for (const host of ['other.lan', 'notes.lan.rebind.example', 'example.com', 'rebind.example']) expect(check(host), host).toBe(false);
    });
  });

  describe('on any other bind, with a passcode', () => {
    it('answers every Host', () => {
      const check = hostCheck({ host: '0.0.0.0', hosts: [] }, () => true);
      for (const host of [...LOOPBACK_NAMES, ...IP_LITERALS, ...NAMES, ...MALFORMED]) expect(check(host), host).toBe(true);
    });
  });

  it('asks whether a passcode is set on each request: setting one widens the check, removing it narrows it again', () => {
    let passcode = false;
    let asked = 0;
    const check = hostCheck({ host: '0.0.0.0', hosts: [] }, () => (asked++, passcode));
    expect(check('rebind.example')).toBe(false);
    passcode = true;
    expect(check('rebind.example')).toBe(true);
    passcode = false;
    expect(check('rebind.example')).toBe(false);
    expect(asked).toBe(3);
    // A name answered anyway doesn't need to ask
    expect(check('localhost:4790')).toBe(true);
    expect(check('192.168.1.10')).toBe(true);
    expect(asked).toBe(3);
  });
});

describe('isLoopbackBind', () => {
  it('recognizes loopback addresses', () => {
    expect(isLoopbackBind('127.0.0.1')).toBe(true);
    expect(isLoopbackBind('::1')).toBe(true);
    expect(isLoopbackBind('localhost')).toBe(true);
  });

  it('rejects non-loopback addresses', () => {
    expect(isLoopbackBind('0.0.0.0')).toBe(false);
    expect(isLoopbackBind('192.168.1.1')).toBe(false);
    expect(isLoopbackBind('::')).toBe(false);
  });
});

describe('the Host check in the app', () => {
  let app: FastifyInstance;
  let close: () => Promise<void>;

  afterEach(async () => {
    await close?.();
  });

  async function start(config: { host: string; hosts?: string[] }) {
    const made = makeApp({ config: { hosts: [], ...config } });
    ({ app, close } = made);
    await seed(made.db, made.clock);
  }

  const get = (url: string, host: string, cookie?: string) =>
    app.inject({ method: 'GET', url, headers: { host, ...(cookie ? { cookie } : {}) } });

  it('a container-style bind with no passcode answers loopback names and IP addresses, and refuses other names with 403', async () => {
    await start({ host: '0.0.0.0' });
    for (const host of ['localhost:4791', '127.0.0.1:4790', '[::1]:4790', '192.168.1.10:4790', '[fe80::1]']) {
      expect((await get('/api/health', host)).statusCode, host).toBe(200);
    }
    for (const host of ['rebind.example', 'rebind.example:4791', 'notes.lan']) {
      expect((await get('/api/health', host)).statusCode, host).toBe(403);
      expect((await get('/', host)).statusCode, host).toBe(403);
      expect((await get('/drawio/index.html', host)).statusCode, host).toBe(403);
    }
  });

  it('the 403: invalid_host as JSON under /api, plain text elsewhere, each naming DAEDALUS_HOSTS and DAEDALUS_PASSCODE', async () => {
    await start({ host: '0.0.0.0' });
    const api = await get('/api/bootstrap', 'rebind.example');
    expect(api.statusCode).toBe(403);
    expect(api.headers['content-type']).toMatch(/^application\/json/);
    const body = api.json<{ error: string; message: string }>();
    expect(body.error).toBe('invalid_host');
    expect(body.message).toMatch(/^This server does not answer to that host name\. /);
    expect(body.message).toContain('DAEDALUS_HOSTS');
    expect(body.message).toContain('DAEDALUS_PASSCODE');

    // A navigation (the page, a deep link) gets the same words, readable in the browser
    for (const url of ['/', '/notebooks/x', '/drawio/index.html']) {
      const page = await get(url, 'rebind.example');
      expect(page.statusCode, url).toBe(403);
      expect(page.headers['content-type'], url).toBe('text/plain; charset=utf-8');
      expect(page.headers['x-content-type-options'], url).toBe('nosniff');
      expect(page.body.trim(), url).toBe(body.message);
    }
  });

  it('a name in DAEDALUS_HOSTS is answered, any case and port', async () => {
    await start({ host: '0.0.0.0', hosts: ['notes.lan'] });
    expect((await get('/api/health', 'notes.lan')).statusCode).toBe(200);
    expect((await get('/api/health', 'Notes.LAN:4790')).statusCode).toBe(200);
    expect((await get('/api/health', 'other.lan')).statusCode).toBe(403);
  });

  it('a passcode set in Settings → Security, while the server runs, widens the check; removing it narrows it again', async () => {
    await start({ host: '0.0.0.0' });
    expect((await get('/api/health', 'rebind.example')).statusCode).toBe(403);

    const set = await app.inject({ method: 'PUT', url: '/api/security/passcode', headers: { host: 'localhost:4791' }, payload: { next: 'throwaway' } });
    expect(set.statusCode).toBe(200);
    const cookie = String(set.headers['set-cookie']).split(';')[0];

    // Any name is answered now; without a session, the passcode is what keeps the API closed
    expect((await get('/api/health', 'rebind.example')).statusCode).toBe(200);
    expect((await get('/api/bootstrap', 'rebind.example')).statusCode).toBe(401);
    expect((await get('/api/bootstrap', 'notes.lan', cookie)).statusCode).toBe(200);

    const removed = await app.inject({
      method: 'DELETE',
      url: '/api/security/passcode',
      headers: { host: 'localhost:4791', cookie },
      payload: { current: 'throwaway' },
    });
    expect(removed.statusCode).toBe(200);
    expect((await get('/api/health', 'rebind.example')).statusCode).toBe(403);
    expect((await get('/api/health', '192.168.1.10')).statusCode).toBe(200);
  });

  it('a loopback bind answers loopback names only, and its 403 says so', async () => {
    await start({ host: '127.0.0.1', hosts: ['notes.lan'] });
    expect((await get('/api/health', 'localhost:4790')).statusCode).toBe(200);
    for (const host of ['192.168.1.10', 'notes.lan', 'rebind.example']) {
      expect((await get('/api/health', host)).statusCode, host).toBe(403);
    }
    const body = (await get('/api/health', 'rebind.example')).json<{ error: string; message: string }>();
    expect(body.error).toBe('invalid_host');
    expect(body.message).toMatch(/^This server does not answer to that host name\. /);
    expect(body.message).toContain('localhost, 127.0.0.1 and [::1]');
    expect(body.message).not.toContain('DAEDALUS_HOSTS');
  });
});
