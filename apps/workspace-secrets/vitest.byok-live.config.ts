import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/ai-provider/*.live.ts'],
    maxWorkers: 1,
    testTimeout: 35_000,
  },
});
