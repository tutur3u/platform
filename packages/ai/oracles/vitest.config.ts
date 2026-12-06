import { createRequire } from 'node:module';
import path from 'node:path';
import { defineConfig } from 'vitest/config';

const repoRoot = path.resolve(import.meta.dirname, '../../..');
const requireFromUtils = createRequire(
  path.join(repoRoot, 'packages/utils/package.json')
);

export default defineConfig({
  resolve: {
    alias: [
      { find: /^undici$/, replacement: requireFromUtils.resolve('undici') },
      {
        find: '@tuturuuu/utils/public-fetch/server',
        replacement: path.join(
          repoRoot,
          'packages/utils/src/public-fetch/server.ts'
        ),
      },
      {
        find: '@tuturuuu/utils/ai-temp-auth',
        replacement: path.join(repoRoot, 'packages/utils/src/ai-temp-auth.ts'),
      },
      {
        find: '@tuturuuu/utils/creator-grant-permissions',
        replacement: path.join(
          repoRoot,
          'packages/utils/src/creator-grant-permissions.ts'
        ),
      },
      {
        find: '@tuturuuu/utils/explicit-grant-permissions',
        replacement: path.join(
          repoRoot,
          'packages/utils/src/explicit-grant-permissions.ts'
        ),
      },
      {
        find: '@tuturuuu/utils/workspace-helper',
        replacement: path.join(
          repoRoot,
          'packages/utils/src/workspace-helper.ts'
        ),
      },
      {
        find: '#secret-env',
        replacement: path.join(
          repoRoot,
          'packages/supabase/src/next/secret-env.ts'
        ),
      },
      {
        find: /^@tuturuuu\/internal-api\/(.*)$/,
        replacement: path.join(repoRoot, 'packages/internal-api/src/$1.ts'),
      },
      {
        find: '@tuturuuu/internal-api',
        replacement: path.join(repoRoot, 'packages/internal-api/src/index.ts'),
      },
      {
        find: /^@tuturuuu\/ai\/(.*)$/,
        replacement: path.join(repoRoot, 'packages/ai/src/$1.ts'),
      },
      {
        find: /^@tuturuuu\/supabase\/(.*)$/,
        replacement: path.join(repoRoot, 'packages/supabase/src/$1.ts'),
      },
      {
        find: '@tuturuuu/auth/api-keys',
        replacement: path.join(repoRoot, 'packages/auth/src/api-keys.ts'),
      },
      {
        find: '@tuturuuu/supabase',
        replacement: path.join(repoRoot, 'packages/supabase/src/index.ts'),
      },
    ],
  },
  test: {
    name: 'ai-admission-oracles',
    root: repoRoot,
    environment: 'node',
    include: [
      'packages/ai/oracles/*.oracle.test.ts',
      'packages/auth/oracles/*.oracle.test.ts',
    ],
    testTimeout: 65_000,
  },
});
