import { defineConfig, type Plugin } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { thirdPartyLicences } from './thirdPartyLicences.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * @vscode/vscode-languagedetection is a webpack bundle made for Node: it loads its CPU backend, the one chunk it
 * has (979.js), with `require("./" + chunk)`, which a browser bundle can't follow. Naming that chunk lets Rollup
 * (the build, in the detection worker) and esbuild (the dev server's dependency bundle) take it in. The Node-only
 * modules it names (fs, http and the like) are on paths the browser never takes; they resolve to an empty module.
 */
const DETECTION_ENTRY = /[\\/]@vscode[\\/]vscode-languagedetection[\\/]dist[\\/]lib[\\/]index\.js$/;
const CHUNK_REQUIRE = 'require("./"+r.u(e))';
const NODE_ONLY = new Set(['crypto', 'encoding', 'fs', 'http', 'https', 'path', 'punycode', 'stream', 'url', 'util', 'zlib']);
const EMPTY = '\0daedalus-node-only';

function patchDetection(code: string): string {
  if (!code.includes(CHUNK_REQUIRE)) throw new Error('@vscode/vscode-languagedetection: its chunk loader has changed; check the patch in web/vite.config.ts');
  return code.replace(CHUNK_REQUIRE, 'require("./979.js")');
}

function languageDetection(): Plugin {
  return {
    name: 'daedalus:language-detection',
    enforce: 'pre',
    resolveId(source, importer) {
      if (importer && DETECTION_ENTRY.test(importer) && NODE_ONLY.has(source)) return EMPTY;
      return null;
    },
    load: (id) => (id === EMPTY ? 'export default {};' : null),
    transform: (code, id) => (DETECTION_ENTRY.test(id) ? { code: patchDetection(code), map: null } : null),
  };
}

/**
 * THIRD-PARTY-LICENSES.txt beside index.html: every bundled npm package's licence, the workers' included. What
 * @vscode/vscode-languagedetection carries without its licence comes from LICENSES/: guesslang's (its model), and those
 * of the libraries its prebuilt dist/lib/index.js bundles without keeping their notices. Each is the upstream file at
 * the version bundled, except: long.js's LICENSE is the plain Apache License 2.0 text, with no copyright line;
 * seedrandom has no LICENSE file, so its notice is the header of seedrandom.js; tr46's 0.0.3 tag has no LICENSE, so
 * the text is the default branch's; the webpack runtime doesn't record its 5.x version, so the text is webpack's main.
 */
const licence = (file: string) => resolve(__dirname, '../LICENSES', file);
const licences = thirdPartyLicences({
  '@vscode/vscode-languagedetection': [
    { title: 'guesslang (the model in model/, https://github.com/yoeo/guesslang): LICENSE', file: licence('guesslang.txt') },
    {
      title: 'node-fetch 2.6.7, MIT, bundled in dist/lib/index.js (https://github.com/node-fetch/node-fetch): LICENSE.md at v2.6.7',
      file: licence('node-fetch.txt'),
    },
    {
      title: 'long.js 4.0.0, Apache-2.0, bundled in dist/lib/index.js (https://github.com/dcodeIO/long.js): LICENSE at 4.0.0, the Apache License 2.0 text',
      file: licence('Apache-2.0.txt'),
    },
    {
      title: 'seedrandom 3.0.5, MIT, bundled in dist/lib/index.js (https://github.com/davidbau/seedrandom): the header of seedrandom.js at 3.0.5 (the repo has no LICENSE file)',
      file: licence('seedrandom.txt'),
    },
    {
      title: 'whatwg-url 5.0.0, MIT, bundled in dist/lib/index.js (https://github.com/jsdom/whatwg-url): LICENSE.txt at v5.0.0',
      file: licence('whatwg-url.txt'),
    },
    {
      title: "tr46 0.0.3, MIT, bundled in dist/lib/index.js (https://github.com/jsdom/tr46): the 0.0.3 tag has no LICENSE and its package.json there declares MIT; this is the default branch's LICENSE.md",
      file: licence('tr46.txt'),
    },
    {
      title: 'webidl-conversions 3.0.1, BSD-2-Clause, bundled in dist/lib/index.js (https://github.com/jsdom/webidl-conversions): LICENSE.md at v3.0.1',
      file: licence('webidl-conversions.txt'),
    },
    {
      title: "webpack 5's runtime, MIT, wrapping dist/lib/index.js and 979.js (https://github.com/webpack/webpack): LICENSE on main, as the bundle doesn't record its 5.x version",
      file: licence('webpack.txt'),
    },
  ],
});

export default defineConfig({
  plugins: [svelte({ compilerOptions: { runes: true } }), languageDetection(), licences.main],
  root: __dirname,
  worker: {
    format: 'es',
    plugins: () => [languageDetection(), licences.worker()],
  },
  optimizeDeps: {
    // Only the detection worker imports it, and Vite's scan doesn't follow workers: found on first use,
    // it would be bundled then and the page reloaded, losing that detection
    include: ['@vscode/vscode-languagedetection'],
    esbuildOptions: {
      plugins: [
        {
          name: 'daedalus:language-detection',
          setup(build) {
            build.onLoad({ filter: DETECTION_ENTRY }, async (args) => ({ contents: patchDetection(await readFile(args.path, 'utf8')), loader: 'js' }));
          },
        },
      ],
    },
  },
  server: {
    // The API and the bundled draw.io editor come from the server (`npm run dev` starts it on port 4790)
    proxy: {
      '/drawio': {
        target: 'http://127.0.0.1:4790',
        changeOrigin: true,
      },
      '/api': {
        target: 'http://127.0.0.1:4790',
        changeOrigin: true,
        // The API going away mid-response (a restart) ends the browser's side too, as a direct
        // connection would: the event stream then errors and the tab reconnects and re-bootstraps
        configure: (proxy) => {
          proxy.on('proxyRes', (proxyRes, _req, res) => {
            proxyRes.on('close', () => {
              if (!res.writableEnded) res.destroy();
            });
          });
        },
      },
    },
  },
  build: {
    outDir: resolve(__dirname, '../server/public'),
    emptyOutDir: true,
    rollupOptions: {
      output: {
        // The text and code editors' libraries in chunks of their own: cached apart from the app's code, which changes
        // more often. Only CodeMirror's core goes in its chunk; each language stays a chunk loaded when a block needs it.
        manualChunks(id) {
          if (/[\\/]node_modules[\\/](prosemirror-[^\\/]+|orderedmap|rope-sequence|w3c-keyname)[\\/]/.test(id)) return 'prosemirror';
          if (/[\\/]node_modules[\\/](@codemirror[\\/](state|view|language|commands|search)|@lezer[\\/](common|highlight)|style-mod|crelt|@marijn[\\/]find-cluster-break)[\\/]/.test(id)) {
            return 'codemirror';
          }
        },
      },
    },
  },
});
