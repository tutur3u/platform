import { defineConfig } from 'vitest/config';

// Unit tests run the ledger over node:sqlite and the handler over
// node:crypto; the runtime test bundles the Worker and runs it in workerd
// through Miniflare. Neither starts the Vite plugin.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'scripts/**/*.test.mjs'],
    pool: 'threads',
    maxWorkers: 2,
    testTimeout: 60_000,
  },
});
