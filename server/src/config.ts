/**
 * Server configuration loaded from environment variables
 */

import { isIP } from 'node:net';
import { APP_VERSION } from './version.ts';
import { hostnameOf } from './http/hostCheck.ts';

/**
 * Time as the server reads it. Timer handles are opaque, so a test clock can
 * hand out its own and run its timers when it advances.
 */
export interface Clock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

/**
 * Which proxies' X-Forwarded-* headers to believe (TRUST_PROXY):
 * - `false`: none; the client is the TCP peer;
 * - `true`: every hop; the client is the left-most X-Forwarded-For entry;
 * - `{ hops }`: that many hops, counted from the TCP peer;
 * - `{ addresses }`: the proxies at these addresses, CIDR ranges or the
 *   proxy-addr names `loopback`, `linklocal` and `uniquelocal`.
 */
export type TrustProxy = boolean | { hops: number } | { addresses: string[] };

export interface Config {
  port: number;
  host: string;
  dataDir: string;
  passcode: string | null;
  tz: string | null;
  trustProxy: TrustProxy;
  /**
   * DAEDALUS_HOSTS: more host names the server answers, lower case, without
   * ports (hostCheck.ts). Only a server listening beyond the loopback address
   * with no passcode set looks at them.
   */
  hosts: string[];
  /** The app version (version.ts): the build inlines it, so it holds without npm too. */
  version: string;
}

/** A setting the server can't start with. Its message is one line, meant for the log as it is. */
export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

const TRUST_OFF = new Set(['', 'false', 'off', '0']);
const ADDRESS_KEYWORDS = new Set(['loopback', 'linklocal', 'uniquelocal']);

/**
 * An address, a CIDR range (prefix 1 to 32, or 1 to 128 for IPv6) or a
 * keyword: what proxy-addr compiles without throwing.
 */
function isTrustedAddress(entry: string): boolean {
  if (ADDRESS_KEYWORDS.has(entry)) return true;
  const slash = entry.lastIndexOf('/');
  const address = slash === -1 ? entry : entry.slice(0, slash);
  const version = address.includes('%') ? 0 : isIP(address);
  if (version === 0) return false;
  if (slash === -1) return true;
  const prefix = entry.slice(slash + 1);
  return /^\d{1,3}$/.test(prefix) && Number(prefix) >= 1 && Number(prefix) <= (version === 4 ? 32 : 128);
}

function parseTrustProxy(raw: string | undefined): TrustProxy {
  const value = (raw ?? '').trim();
  const lower = value.toLowerCase();
  if (TRUST_OFF.has(lower)) return false;
  if (lower === 'true') return true;
  if (/^\d+$/.test(value) && Number.isSafeInteger(Number(value))) {
    const hops = Number(value);
    return hops === 0 ? false : { hops };
  }

  const addresses = value.split(',').map((entry) => {
    const trimmed = entry.trim();
    return ADDRESS_KEYWORDS.has(trimmed.toLowerCase()) ? trimmed.toLowerCase() : trimmed;
  });
  if (addresses.every(isTrustedAddress)) return { addresses };

  throw new ConfigError(
    `Invalid TRUST_PROXY ${JSON.stringify(value)}: use false, true, a hop count such as 1, ` +
      'or a comma-separated list of IP addresses, CIDR ranges, loopback, linklocal or uniquelocal.'
  );
}

/** DAEDALUS_HOSTS: comma-separated host names, each with or without a port; empty entries are skipped. */
function parseHosts(raw: string | undefined): string[] {
  const names: string[] = [];
  for (const entry of (raw ?? '').split(',')) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    const hostname = trimmed.includes('*') ? null : hostnameOf(trimmed);
    if (hostname === null) {
      throw new ConfigError(
        `Invalid DAEDALUS_HOSTS entry ${JSON.stringify(trimmed)}: use comma-separated host names, such as notes.lan or ` +
          'notes.example.com, each with or without a port (no scheme, path or wildcard).'
      );
    }
    if (!names.includes(hostname)) names.push(hostname);
  }
  return names;
}

export function loadConfig(env: Record<string, string | undefined>): Config {
  const portStr = env.PORT || '4790';
  const port = parseInt(portStr, 10);

  if (isNaN(port) || port < 1 || port > 65535) {
    throw new ConfigError(`Invalid PORT: ${portStr}. Must be a number between 1 and 65535.`);
  }

  return {
    port,
    host: env.HOST || '127.0.0.1',
    dataDir: env.DATA_DIR || './data',
    passcode: env.DAEDALUS_PASSCODE || null,
    tz: env.TZ || null,
    trustProxy: parseTrustProxy(env.TRUST_PROXY),
    hosts: parseHosts(env.DAEDALUS_HOSTS),
    version: APP_VERSION,
  };
}

/** The system clock. */
export const systemClock: Clock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/**
 * The TZ the server runs in: TZ from the config (which may be the env, Compose
 * or ENV in a Dockerfile), else the host's zone (Intl.DateTimeFormat reads TZ
 * and the system settings). The backup time and the cleanup run happen at
 * fixed clock times in that zone.
 */
export function serverTimeZone(tz: string | null): string {
  if (tz) return tz;
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}
