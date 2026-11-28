import { defineConfig } from 'vitest/config';

// Unit tests use in-memory R2/Durable Object doubles; they must not start the
// Vite Worker development plugin.
export default defineConfig({
  test: { include: ['src/**/*.test.ts'], pool: 'threads', maxWorkers: 2 },
});
