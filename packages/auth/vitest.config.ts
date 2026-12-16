/// <reference types="vitest" />
import { resolve, sep } from 'node:path';
import { defineConfig } from 'vitest/config';

const silent = process.env.CHECK_DETAILS === '1' ? false : 'passed-only';

const appsRoot = resolve(__dirname, '../../apps');
const bridgedSatelliteI18n = resolve(
  __dirname,
  '../start-bridge/src/intl/satellite-i18n.ts'
);

export default defineConfig({
  plugins: [
    {
      // Proxy tests import every app's proxy. `@/` is that app's src, and the
      // shared locale settings are the ones its Worker build resolves.
      name: 'app-source-alias',
      enforce: 'pre',
      resolveId(source, importer) {
        // One copy for every app, so a test can mock it from this package.
        if (source === 'next-intl/middleware') {
          return this.resolve(source, resolve(appsRoot, 'web/src/proxy.ts'), {
            skipSelf: true,
          });
        }
        if (!importer?.startsWith(appsRoot + sep)) return null;
        if (source === '@tuturuuu/satellite/i18n') return bridgedSatelliteI18n;
        if (!source.startsWith('@/')) return null;
        const app = importer.slice(appsRoot.length + 1).split(sep)[0] ?? '';
        return this.resolve(
          resolve(appsRoot, app, 'src', source.slice(2)),
          importer,
          { skipSelf: true }
        );
      },
    },
  ],
  resolve: {
    dedupe: ['vitest'],
    alias: {
      'server-only': resolve(__dirname, 'src/server-only.test-stub.ts'),
      // Shared MFA runtime reads Supabase auth cookie names from source.
      '@tuturuuu/supabase/next/common': new URL(
        '../supabase/src/next/common.ts',
        import.meta.url
      ).pathname,
      '@tuturuuu/supabase/next/user': new URL(
        '../supabase/src/next/user.ts',
        import.meta.url
      ).pathname,
    },
  },
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.test.ts', 'oracles/**/*.oracle.test.ts'],
    server: {
      deps: {
        inline: ['@tanstack/oracles', 'next-intl'],
      },
    },
    silent,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
    },
  },
});
