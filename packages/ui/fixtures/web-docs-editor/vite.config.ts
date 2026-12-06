import { fileURLToPath } from 'node:url';
import tailwind from '@tailwindcss/postcss';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const webSrc = fileURLToPath(
  new URL('../../../../apps/web/src/', import.meta.url)
);

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  envDir: false,
  define: { 'process.env': {} },
  resolve: {
    alias: [
      { find: /^@\//u, replacement: webSrc },
      {
        find: /^next\/navigation(\.js)?$/u,
        replacement: fileURLToPath(
          new URL('./next-navigation.ts', import.meta.url)
        ),
      },
      {
        find: /^@tuturuuu\/supabase\/next\/client$/u,
        replacement: fileURLToPath(
          new URL('./supabase-client.ts', import.meta.url)
        ),
      },
      // Source, not a local `dist` that may predate the checkout.
      {
        find: /^@tuturuuu\/internal-api$/u,
        replacement: fileURLToPath(
          new URL('../../../internal-api/src/index.ts', import.meta.url)
        ),
      },
      {
        find: /^@tuturuuu\/internal-api\/([\w-]+)$/u,
        replacement: `${fileURLToPath(
          new URL('../../../internal-api/src/', import.meta.url)
        )}$1.ts`,
      },
    ],
  },
  plugins: [react()],
  css: { postcss: { plugins: [tailwind()] } },
  preview: { host: '127.0.0.1', port: 5215, strictPort: true },
  server: {
    host: '127.0.0.1',
    port: 5215,
    strictPort: true,
    fs: { deny: ['**/.void/**', '**/.void-*', '**/.env*'] },
  },
});
