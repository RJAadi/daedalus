import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [svelte({ compilerOptions: { runes: true } })],
  root: __dirname,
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
          if (/[\\/]node_modules[\\/](@codemirror[\\/](state|view|language|commands)|@lezer[\\/](common|highlight)|style-mod|crelt|@marijn[\\/]find-cluster-break)[\\/]/.test(id)) {
            return 'codemirror';
          }
        },
      },
    },
  },
});
