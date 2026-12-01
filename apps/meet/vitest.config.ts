import path from 'node:path';
import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  esbuild: { jsx: 'automatic' },
  oxc: false,
  resolve: {
    conditions: ['bun', 'module', 'node', 'development|production'],
    alias: [
      {
        find: '@meet-release-test',
        replacement: path.resolve(
          __dirname,
          '../../packages/meet-core/src/features'
        ),
      },
      { find: '@', replacement: path.resolve(__dirname, './src') },
      {
        find: /^@tuturuuu\/internal-api$/,
        replacement: path.resolve(
          __dirname,
          '../../packages/internal-api/src/index.ts'
        ),
      },
      {
        find: /^@tuturuuu\/internal-api\/(.+)$/,
        replacement: path.resolve(
          __dirname,
          '../../packages/internal-api/src/$1.ts'
        ),
      },
    ],
  },
  ssr: {
    resolve: {
      conditions: ['bun', 'module', 'node', 'development|production'],
    },
  },
  test: {
    server: { deps: { inline: ['next-intl'] } },
    environment: 'node',
    include: [
      'src/**/*.test.{ts,tsx}',
      'tests/meet-release-product.test.tsx',
      'cloudflare/worker-entrypoint.test.ts',
      'cloudflare/security-profile.test.ts',
      'cloudflare/room-voice-media.test.ts',
    ],
    exclude: [...configDefaults.exclude, 'src/proxy.public-callback.test.ts'],
  },
});
