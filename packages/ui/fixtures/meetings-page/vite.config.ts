import { fileURLToPath } from 'node:url';
import tailwind from '@tailwindcss/postcss';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const meetSrc = fileURLToPath(
  new URL('../../../../apps/meet/src/', import.meta.url)
);

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  envDir: false,
  define: { 'process.env': {} },
  resolve: {
    alias: [
      { find: /^@\//u, replacement: meetSrc },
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
  server: {
    host: '127.0.0.1',
    port: 5211,
    strictPort: true,
    fs: { deny: ['**/.void/**', '**/.void-*', '**/.env*'] },
  },
});
