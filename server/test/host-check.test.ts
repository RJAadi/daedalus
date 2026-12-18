import { describe, it, expect } from 'vitest';
import { hostCheck, isLoopbackBind } from '../src/http/hostCheck.ts';

describe('hostCheck', () => {
  it('loopback bind accepts localhost, 127.0.0.1 and [::1]', () => {
    const check = hostCheck({ host: '127.0.0.1' });
    expect(check).not.toBeNull();
    expect(check!('localhost')).toBe(true);
    expect(check!('localhost:4790')).toBe(true);
    expect(check!('127.0.0.1')).toBe(true);
    expect(check!('127.0.0.1:4790')).toBe(true);
    expect(check!('[::1]')).toBe(true);
    expect(check!('[::1]:4790')).toBe(true);
  });

  it('loopback bind rejects other hostnames', () => {
    const check = hostCheck({ host: '127.0.0.1' });
    expect(check!('example.com')).toBe(false);
    expect(check!('192.168.1.1')).toBe(false);
    expect(check!('tasks.local')).toBe(false);
  });

  it('non-loopback bind returns null (no check)', () => {
    expect(hostCheck({ host: '0.0.0.0' })).toBeNull();
    expect(hostCheck({ host: '192.168.1.1' })).toBeNull();
  });

  it('malformed Host is rejected', () => {
    const check = hostCheck({ host: '127.0.0.1' });
    expect(check!('')).toBe(false);
    expect(check!(undefined)).toBe(false);
    expect(check!('not a host/')).toBe(false);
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
