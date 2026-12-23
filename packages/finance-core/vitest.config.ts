import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: [{ find: '@', replacement: resolve(__dirname, './src') }],
  },
  test: {
    environment: 'node',
    exclude: ['**/dist/**', '**/node_modules/**'],
    // One check of the reinvesting maths takes about 6 seconds on a hosted
    // runner with coverage on.
    testTimeout: 30_000,
  },
});
