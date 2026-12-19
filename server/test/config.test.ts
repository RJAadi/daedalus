import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { ConfigError, loadConfig } from '../src/config.ts';

const json = (path: string) => JSON.parse(readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8'));

describe('config', () => {
  it('PORT defaults to 4790', () => {
    expect(loadConfig({}).port).toBe(4790);
  });

  it('HOST defaults to 127.0.0.1', () => {
    expect(loadConfig({}).host).toBe('127.0.0.1');
  });

  it('DATA_DIR defaults to ./data', () => {
    expect(loadConfig({}).dataDir).toBe('./data');
  });

  it('passcode from DAEDALUS_PASSCODE', () => {
    expect(loadConfig({ DAEDALUS_PASSCODE: 'secret123' }).passcode).toBe('secret123');
    expect(loadConfig({}).passcode).toBeNull();
  });

  it('invalid PORT fails with ConfigError', () => {
    expect(() => loadConfig({ PORT: 'abc' })).toThrow(ConfigError);
    expect(() => loadConfig({ PORT: '0' })).toThrow(ConfigError);
    expect(() => loadConfig({ PORT: '65536' })).toThrow(ConfigError);
  });
});

describe('TRUST_PROXY', () => {
  const trustProxy = (value: string | undefined) => loadConfig({ TRUST_PROXY: value }).trustProxy;

  it('unset, empty, false, off, or 0 is false', () => {
    expect(trustProxy(undefined)).toBe(false);
    expect(trustProxy('')).toBe(false);
    expect(trustProxy('false')).toBe(false);
    expect(trustProxy('off')).toBe(false);
    expect(trustProxy('0')).toBe(false);
  });

  it('true is true', () => {
    expect(trustProxy('true')).toBe(true);
  });

  it('a hop count is { hops }', () => {
    expect(trustProxy('1')).toEqual({ hops: 1 });
    expect(trustProxy('3')).toEqual({ hops: 3 });
  });

  it('a comma-separated list of addresses', () => {
    expect(trustProxy('127.0.0.1,10.0.0.0/8')).toEqual({
      addresses: ['127.0.0.1', '10.0.0.0/8'],
    });
    expect(trustProxy('loopback,linklocal')).toEqual({
      addresses: ['loopback', 'linklocal'],
    });
  });

  it('invalid value throws ConfigError', () => {
    expect(() => loadConfig({ TRUST_PROXY: 'invalid' })).toThrow(ConfigError);
    expect(() => loadConfig({ TRUST_PROXY: '256.0.0.1' })).toThrow(ConfigError);
  });
});

describe('DAEDALUS_HOSTS', () => {
  const hosts = (value: string | undefined) => loadConfig({ DAEDALUS_HOSTS: value }).hosts;

  it('unset or empty is no names', () => {
    expect(hosts(undefined)).toEqual([]);
    expect(hosts('')).toEqual([]);
    expect(hosts(' , ')).toEqual([]);
  });

  it('a comma-separated list of names, lower case, ports dropped, spaces and empty entries ignored', () => {
    expect(hosts('notes.lan')).toEqual(['notes.lan']);
    expect(hosts(' Notes.LAN , notes.example.com:8443 ,')).toEqual(['notes.lan', 'notes.example.com']);
    expect(hosts('nas,192.168.1.10,[::1]:4790')).toEqual(['nas', '192.168.1.10', '[::1]']);
  });

  it('an entry that is not a host name stops the server at start, naming DAEDALUS_HOSTS', () => {
    for (const value of ['http://notes.lan', 'notes lan', 'notes.lan/x', 'user@notes.lan', '*.lan', 'notes.lan,*']) {
      expect(() => hosts(value), value).toThrow(ConfigError);
      expect(() => hosts(value), value).toThrow(/^Invalid DAEDALUS_HOSTS /);
    }
  });
});

describe('the version', () => {
  it('is 1.0.0-alpha, in the root package.json, every workspace and the lockfile, and the config reports it', () => {
    expect(loadConfig({}).version).toBe('1.0.0-alpha');
    const lock = json('package-lock.json');
    expect(lock.version).toBe('1.0.0-alpha');
    for (const [path, dir] of [['package.json', ''], ['shared/package.json', 'shared'], ['server/package.json', 'server'], ['web/package.json', 'web']]) {
      expect(json(path).version, path).toBe('1.0.0-alpha');
      expect(lock.packages[dir].version, `package-lock.json packages["${dir}"]`).toBe('1.0.0-alpha');
    }
  });
});
