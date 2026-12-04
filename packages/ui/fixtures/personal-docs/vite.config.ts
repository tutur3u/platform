import { fileURLToPath } from 'node:url';
import tailwind from '@tailwindcss/postcss';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const webSrc = fileURLToPath(
  new URL('../../../../apps/web/src/', import.meta.url)
);
const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  root: here('.'),
  envDir: false,
  define: { 'process.env': {} },
  resolve: {
    alias: [
      { find: /^@\//u, replacement: webSrc },
      {
        find: /^next\/navigation(\.js)?$/u,
        replacement: here('./next-navigation.ts'),
      },
      { find: /^next\/link(\.js)?$/u, replacement: here('./next-link.tsx') },
      // Source, not a local `dist` that may predate the checkout.
      {
        find: /^@tuturuuu\/internal-api$/u,
        replacement: here('../../../internal-api/src/index.ts'),
      },
      {
        find: /^@tuturuuu\/internal-api\/([\w-]+)$/u,
        replacement: `${here('../../../internal-api/src/')}$1.ts`,
      },
    ],
  },
  plugins: [react()],
  css: { postcss: { plugins: [tailwind()] } },
  server: {
    host: '127.0.0.1',
    port: 5213,
    strictPort: true,
    fs: { deny: ['**/.void/**', '**/.void-*', '**/.env*'] },
  },
});
