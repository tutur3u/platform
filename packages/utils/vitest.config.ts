import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';

const silent = process.env.CHECK_DETAILS === '1' ? false : 'passed-only';

export default defineConfig({
  plugins: [react()],
  test: {
    // Tests that need a page add `// @vitest-environment jsdom` at the top.
    environment: 'node',
    env: loadEnv('production', process.cwd(), ''),
    exclude: ['**/node_modules/**', '**/dist/**'],
    silent,
  },
  resolve: {
    alias: [
      {
        find: '#secret-env',
        replacement: resolve(__dirname, '../supabase/src/next/secret-env.ts'),
      },
      {
        find: '@tuturuuu/types/primitives/Priority',
        replacement: resolve(__dirname, '../types/src/primitives/Priority.ts'),
      },
      {
        find: '@tuturuuu/supabase/next/user',
        replacement: resolve(__dirname, '../supabase/src/next/user.ts'),
      },
      {
        find: '@tuturuuu/supabase/next/auth-session-user',
        replacement: resolve(
          __dirname,
          '../supabase/src/next/auth-session-user.ts'
        ),
      },
      {
        find: '@tuturuuu/supabase/next/common',
        replacement: resolve(__dirname, '../supabase/src/next/common.ts'),
      },
      {
        find: '@tuturuuu/supabase/shared-cookie-domains',
        replacement: resolve(
          __dirname,
          '../supabase/src/shared-cookie-domains.ts'
        ),
      },
      { find: '@', replacement: resolve(__dirname, './src') },
      {
        find: '@tuturuuu/types/primitives/playgrounds',
        replacement: resolve(
          __dirname,
          '../types/src/primitives/playgrounds.ts'
        ),
      },
      {
        find: '@tuturuuu/internal-api/client',
        replacement: resolve(__dirname, '../internal-api/src/client.ts'),
      },
      {
        find: '@tuturuuu/internal-api/tasks',
        replacement: resolve(__dirname, '../internal-api/src/tasks.ts'),
      },
      {
        find: '@tuturuuu/internal-api/workspace-config-ids',
        replacement: resolve(
          __dirname,
          '../internal-api/src/workspace-config-ids.ts'
        ),
      },
      {
        find: '@tuturuuu/internal-api/workspace-configs',
        replacement: resolve(
          __dirname,
          '../internal-api/src/workspace-configs.ts'
        ),
      },
      {
        find: '@tuturuuu/supabase/next/server',
        replacement: resolve(__dirname, '../supabase/src/next/server.ts'),
      },
    ],
  },
});
