/// <reference types="vitest" />
import { defineConfig } from 'vitest/config';

const silent = process.env.CHECK_DETAILS === '1' ? false : 'passed-only';

export default defineConfig({
  resolve: {
    dedupe: ['vitest'],
    alias: {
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
        inline: ['@tanstack/oracles'],
      },
    },
    silent,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
    },
  },
});
