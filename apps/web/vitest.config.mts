import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Pin TypeScript transform settings to this app. Automatic discovery walks
  // past tsconfig files that do not include a test (cloudflare/, root
  // configs) and, in a worktree nested inside another checkout, reaches that
  // checkout's tsconfig and its unresolvable package configs.
  tsconfig: resolve(__dirname, 'tsconfig.json'),
  plugins: [react()],
  test: {
    server: {
      deps: {
        // https://github.com/vercel/next.js/issues/77200
        inline: ['next-intl'],
      },
    },
    exclude: [
      '**/.next/**',
      '**/e2e/**',
      '**/e2e-wave1-staging/**',
      '**/node_modules/**',
    ],
    environment: 'node',
    setupFiles: ['./vitest.setup.ts'],
    testTimeout: 30_000,
    env: {
      ...loadEnv('production', process.cwd(), ''),
      // Set test Supabase environment variables
      NEXT_PUBLIC_SUPABASE_URL: 'https://test.supabase.co',
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'test-key',
    },
  },
  resolve: {
    alias: [
      {
        find: /^server-only$/,
        replacement: resolve(__dirname, './src/test/server-only-stub.ts'),
      },
      {
        find: '@tuturuuu/supabase/next/auth-browser',
        replacement: resolve(
          __dirname,
          '../../packages/supabase/src/next/auth-browser.ts'
        ),
      },
      // Tests exercise the real server reader, never the browser stub.
      {
        find: '@tuturuuu/supabase/next/secret-env',
        replacement: resolve(
          __dirname,
          '../../packages/supabase/src/next/secret-env.ts'
        ),
      },
      // The source server client imports the same reader by its package-internal name.
      {
        find: '#secret-env',
        replacement: resolve(
          __dirname,
          '../../packages/supabase/src/next/secret-env.ts'
        ),
      },
      {
        find: '@tuturuuu/devbox',
        replacement: resolve(__dirname, '../../packages/devbox/src/index.ts'),
      },
      {
        find: '@tuturuuu/supabase/next/user',
        replacement: resolve(
          __dirname,
          '../../packages/supabase/src/next/user.ts'
        ),
      },
      {
        find: '@tuturuuu/supabase/next/proxy',
        replacement: resolve(
          __dirname,
          '../../packages/supabase/src/next/proxy.ts'
        ),
      },
      {
        find: '@tuturuuu/supabase/request/server',
        replacement: resolve(
          __dirname,
          '../../packages/supabase/src/request/server.ts'
        ),
      },
      {
        find: '@tuturuuu/supabase/next/common',
        replacement: resolve(
          __dirname,
          '../../packages/supabase/src/next/common.ts'
        ),
      },
      {
        find: '@tuturuuu/supabase/auth-errors',
        replacement: resolve(
          __dirname,
          '../../packages/supabase/src/auth-errors.ts'
        ),
      },
      { find: '@', replacement: resolve(__dirname, './src') },
      {
        find: /^@tuturuuu\/internal-api\/(.+)$/,
        replacement: resolve(
          __dirname,
          '../../packages/internal-api/src/$1.ts'
        ),
      },
      {
        find: /^@tuturuuu\/internal-api$/,
        replacement: resolve(
          __dirname,
          '../../packages/internal-api/src/index.ts'
        ),
      },
      {
        find: /^@tuturuuu\/types$/,
        replacement: resolve(__dirname, '../../packages/types/src/index.ts'),
      },
      {
        find: /^@tuturuuu\/types\/primitives\/(.+)$/,
        replacement: resolve(
          __dirname,
          '../../packages/types/src/primitives/$1.ts'
        ),
      },
      {
        find: '@tuturuuu/supabase/next/client',
        replacement: resolve(
          __dirname,
          '../../packages/supabase/src/next/client.ts'
        ),
      },
      {
        find: '@tuturuuu/supabase/next/auth-session-user',
        replacement: resolve(
          __dirname,
          '../../packages/supabase/src/next/auth-session-user.ts'
        ),
      },
      {
        find: '@tuturuuu/supabase/next/server',
        replacement: resolve(
          __dirname,
          '../../packages/supabase/src/next/server.ts'
        ),
      },
    ],
  },
});
