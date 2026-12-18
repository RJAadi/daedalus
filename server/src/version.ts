/**
 * The app version (the root package.json `version`): /api/health, bootstrap and
 * backups report it.
 *
 * The server build (build.mjs) inlines it as __DAEDALUS_VERSION__, so the
 * bundle never reads package.json at run time. Running from source (tsx,
 * Vitest), it is read from the repo's package.json.
 */

import { readFileSync } from 'node:fs';

declare const __DAEDALUS_VERSION__: string | undefined;

function sourceVersion(): string {
  const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
    version: string;
  };
  return pkg.version;
}

export const APP_VERSION: string =
  typeof __DAEDALUS_VERSION__ === 'string' ? __DAEDALUS_VERSION__ : sourceVersion();
