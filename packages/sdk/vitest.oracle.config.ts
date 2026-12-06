import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/cli/resources-disk-override.oracle.test.ts'],
    testTimeout: 30_000,
  },
});
