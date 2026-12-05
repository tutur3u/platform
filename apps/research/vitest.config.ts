import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// The Worker bundle serves `next/headers` from the Start bridge (vite.config.mts
// via startBridgePreset); tests resolve it the same way, so session reads in
// workspace packages see the bridge request scope.
const nextHeaders = fileURLToPath(
  new URL('../../packages/start-bridge/src/next/headers.ts', import.meta.url)
);

export default defineConfig({
  resolve: {
    alias: { 'next/headers': nextHeaders },
    conditions: ['bun', 'module', 'browser'],
  },
  ssr: { resolve: { conditions: ['bun', 'module'] } },
  test: {
    environment: 'node',
    include: ['src/**/*.test.{ts,tsx}'],
    maxWorkers: 1,
  },
});
