import { describe, it, expect } from 'vitest';
import { loadConfig, ConfigError } from '../src/config.ts';

const trust = (value: string | undefined) => loadConfig({ TRUST_PROXY: value }).trustProxy;

describe('TRUST_PROXY parsing', () => {
  it('unset, empty, false, off and 0 trust no proxy', () => {
    for (const value of [undefined, '', '   ', 'false', 'off', '0', 'FALSE', ' Off ']) {
      expect(trust(value), JSON.stringify(value)).toBe(false);
    }
  });

  it('true trusts every hop', () => {
    expect(trust('true')).toBe(true);
    expect(trust(' TRUE ')).toBe(true);
  });

  it('a positive whole number is a hop count', () => {
    expect(trust('1')).toEqual({ hops: 1 });
    expect(trust('2')).toEqual({ hops: 2 });
    expect(trust(' 3 ')).toEqual({ hops: 3 });
  });

  it('a comma-separated list of addresses, CIDR ranges and proxy-addr keywords', () => {
    expect(trust('10.0.0.0/8')).toEqual({ addresses: ['10.0.0.0/8'] });
    expect(trust('127.0.0.1, 10.0.0.0/8,fd00::/8 , ::1')).toEqual({
      addresses: ['127.0.0.1', '10.0.0.0/8', 'fd00::/8', '::1'],
    });
    expect(trust('loopback, LinkLocal, uniquelocal')).toEqual({ addresses: ['loopback', 'linklocal', 'uniquelocal'] });
  });

  it('anything else fails loadConfig with one line naming TRUST_PROXY', () => {
    const invalid = ['yes', 'on', '-1', '1.5', '10.0.0.300', '10.0.0.0/33', 'fe80::/129', 'localhost'];
    for (const value of invalid) {
      let message = '';
      try {
        loadConfig({ TRUST_PROXY: value });
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message, value).toMatch(/^Invalid TRUST_PROXY /);
      expect(message, value).toContain(JSON.stringify(value.trim()));
      expect(message, value).not.toContain('\n');
    }
  });
});
