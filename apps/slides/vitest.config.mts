import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      'server-only': fileURLToPath(
        new URL('./src/lib/server-only.test-stub.ts', import.meta.url)
      ),
    },
  },
  test: {
    include: ['src/**/*.test.{ts,tsx}'],
    // next-intl's navigation entry resolves `next/navigation` from its own
    // package; inlining lets the app's resolver load the proxy under test.
    server: { deps: { inline: ['next-intl'] } },
  },
});
