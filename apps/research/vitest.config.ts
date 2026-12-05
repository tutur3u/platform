import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { conditions: ['bun', 'module', 'browser'] },
  ssr: { resolve: { conditions: ['bun', 'module'] } },
  test: {
    environment: 'node',
    include: ['src/**/*.test.{ts,tsx}'],
    maxWorkers: 1,
  },
});
