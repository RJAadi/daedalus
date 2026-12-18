import { defineConfig } from 'vitest/config';
import type { Plugin } from 'vite';

function nodeProtocolPlugin(): Plugin {
  return {
    name: 'node-protocol',
    enforce: 'pre',
    resolveId(id) {
      if (id.startsWith('node:')) {
        // Mark as truly external - don't transform at all
        return { id, external: true };
      }
      return null;
    },
  };
}

export default defineConfig({
  plugins: [nodeProtocolPlugin()],
  resolve: {
    extensions: ['.ts', '.js', '.mjs'],
  },
  ssr: {
    external: [/^node:/],
  },
  test: {
    name: 'server',
    include: ['test/**/*.test.ts'],
    setupFiles: ['test/setup.ts'],
    environment: 'node',
    pool: 'forks',
  },
});
