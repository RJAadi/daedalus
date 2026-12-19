/**
 * Which `Host` headers the server answers. A page on another site whose name
 * is made to resolve to this server (DNS rebinding) sends its own name as the
 * Host, so refusing unexpected names keeps it away from the API.
 */

import { isIP } from 'node:net';
import type { Config } from '../config.ts';

/** HOST values that listen on this machine only, as the exposed-without-passcode banner counts them. */
export function isLoopbackBind(host: string): boolean {
  return host === '127.0.0.1' || host === '::1' || host === 'localhost';
}

const LOOPBACK_NAMES = new Set(['localhost', '127.0.0.1', '[::1]']);

/** The host name of a Host header, lower case, IPv6 in brackets, port dropped; null when it isn't one. */
export function hostnameOf(header: string | undefined): string | null {
  if (!header || !/^[^\s/?#@\\]+$/.test(header)) return null;
  try {
    return new URL(`http://${header}`).hostname;
  } catch {
    return null;
  }
}

/** An IP address as a URL host name: IPv4, or IPv6 in brackets. No name is looked up for it, so no name can be rebound. */
function isIpLiteral(hostname: string): boolean {
  if (hostname.startsWith('[') && hostname.endsWith(']')) return isIP(hostname.slice(1, -1)) === 6;
  return isIP(hostname) === 4;
}

/**
 * The check for a Host header:
 * - Loopback bind: localhost, 127.0.0.1 and [::1], on any port.
 * - Other binds, with a passcode set: every Host. A rebinding page has no
 *   session (the cookie is SameSite=Strict), so the passcode keeps it out.
 * - Other binds, with none: the loopback names, an IP address (v4, or v6 in
 *   brackets) and the names in DAEDALUS_HOSTS (`config.hosts`), on any port.
 *
 * `hasPasscode` is asked on each request a name alone doesn't settle: the
 * passcode can be set and removed in Settings while the server runs.
 */
export function hostCheck(
  config: Pick<Config, 'host' | 'hosts'>,
  hasPasscode: () => boolean
): (header: string | undefined) => boolean {
  if (isLoopbackBind(config.host)) {
    return (header) => {
      const hostname = hostnameOf(header);
      return hostname !== null && LOOPBACK_NAMES.has(hostname);
    };
  }

  const names = new Set(config.hosts);
  return (header) => {
    const hostname = hostnameOf(header);
    if (hostname !== null && (LOOPBACK_NAMES.has(hostname) || isIpLiteral(hostname) || names.has(hostname))) return true;
    return hasPasscode();
  };
}

/** What a refused Host is told, after "This server does not answer to that host name.": how to be answered. */
export function hostRefusal(config: Pick<Config, 'host'>): string {
  const how = isLoopbackBind(config.host)
    ? 'Listening on a loopback address, it answers localhost, 127.0.0.1 and [::1] only.'
    : 'To use it under this name, list the name in DAEDALUS_HOSTS or set a passcode (DAEDALUS_PASSCODE, or Settings → Security).';
  return `This server does not answer to that host name. ${how}`;
}
