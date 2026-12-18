#!/usr/bin/env node
import { build } from 'esbuild';
import { cpSync, mkdirSync, readFileSync } from 'node:fs';

// The app version, inlined so the bundle doesn't read package.json at run time (server/src/version.ts).
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

// The draw.io version, inlined so the bundle doesn't read scripts/drawio.json at run time
const { version: drawioVersion } = JSON.parse(readFileSync(new URL('../scripts/drawio.json', import.meta.url), 'utf8'));

await build({
  entryPoints: ['server/src/main.ts'],
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  outfile: 'server/dist/main.js',
  define: {
    __DAEDALUS_VERSION__: JSON.stringify(version),
    __DRAWIO_VERSION__: JSON.stringify(drawioVersion),
  },
  plugins: [
    {
      name: 'externalize-deps',
      setup(build) {
        // Mark all bare imports as external EXCEPT @daedalus/* packages
        build.onResolve({ filter: /^[^.\/]/ }, (args) => {
          // Bundle @daedalus/* workspace packages
          if (args.path.startsWith('@daedalus/')) {
            return undefined; // Let esbuild resolve and bundle it
          }
          // Externalize everything else (npm packages and node: builtins)
          return { path: args.path, external: true };
        });
      },
    },
  ],
});

// Copy migrations next to the bundle so they're found via import.meta.url
// When bundled, dirname(import.meta.url) = server/dist/, so copy to server/dist/migrations/
mkdirSync('server/dist/migrations', { recursive: true });
cpSync('server/src/db/migrations', 'server/dist/migrations', { recursive: true });

// Copy seed files next to the bundle for the same reason
mkdirSync('server/dist/seed', { recursive: true });
cpSync('server/src/seed/welcome-diagram.xml', 'server/dist/seed/welcome-diagram.xml');
cpSync('server/src/seed/welcome-diagram.svg', 'server/dist/seed/welcome-diagram.svg');
