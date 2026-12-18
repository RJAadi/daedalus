import { defineWorkspace } from 'vitest/config';

export default defineWorkspace([
  {
    test: {
      name: 'shared',
      include: ['shared/test/**/*.test.ts'],
      environment: 'node',
    },
  },
  'server/vitest.config.ts',
  'web/vitest.config.ts',
]);
