import { defineConfig } from 'vitest/config';

// Oracle files only (`*.oracle.ts`); the Node test suites run through the
// explicit file list in Meet validation, and root project discovery reads
// vitest.config.ts, which includes nothing.
export default defineConfig({
  test: {
    include: ['src/**/*.oracle.ts'],
    setupFiles: ['./vitest.oracle.setup.ts'],
  },
});
