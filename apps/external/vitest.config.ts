import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    {
      name: 'external-rsc-test-adapter',
      enforce: 'pre',
      transform(source, id) {
        if (id.endsWith('/cloudflare/worker.ts'))
          return source.replaceAll(
            'import.meta.viteRsc',
            'globalThis.__externalTestRsc'
          );
      },
    },
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      '@tuturuuu/utils/api-proxy-guard': fileURLToPath(
        new URL('../../packages/utils/src/api-proxy-guard.ts', import.meta.url)
      ),
    },
  },
});
