import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  test: {
    // node:test files; the `test` script runs them with node --test.
    exclude: [
      ...configDefaults.exclude,
      'cloudflare/native-signed-ssr-fixture.test.mjs',
      'src/start-bridge/finance-mounts.test.mjs',
    ],
    server: {
      deps: {
        // Inline server helpers so vi.mock('server-only') also applies in
        // repository project/shard runs, where workspace imports are external.
        inline: [
          'next-intl',
          // Workspace symlinks resolve to source paths in CI, not package IDs.
          /[/\\]packages[/\\]inventory-core[/\\]/,
          /server-only/,
        ],
      },
    },
    // These are server-only route tests. Keep their heavy module imports from
    // competing with each other during repository-wide Turbo test runs.
    environment: 'node',
    maxWorkers: 1,
    testTimeout: 15_000,
  },
  resolve: {
    alias: [
      { find: '@', replacement: resolve(__dirname, './src') },
      // Resolve workspace source for build-free Finance tests.
      {
        find: '@tuturuuu/internal-api',
        replacement: resolve(__dirname, '../../packages/internal-api/src'),
      },
      {
        find: '@tuturuuu/supabase/next',
        replacement: resolve(__dirname, '../../packages/supabase/src/next'),
      },
      {
        find: '#secret-env',
        replacement: resolve(
          __dirname,
          '../../packages/supabase/src/next/secret-env.ts'
        ),
      },
      // Node unit tests do not run with Next's react-server condition.
      // This marker replacement is test-only; runtime imports stay guarded.
      {
        find: 'server-only',
        replacement: resolve(__dirname, './vitest.server-only.ts'),
      },
    ],
  },
});
