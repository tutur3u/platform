import { defineConfig } from 'vitest/config';

// Unit tests must not start the Cloudflare Vite development plugin.
export default defineConfig({
  test: { include: ['src/**/*.test.ts'], pool: 'threads', maxWorkers: 2 },
});
