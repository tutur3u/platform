import { fileURLToPath } from 'node:url';
import tailwind from '@tailwindcss/postcss';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const local = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  root: local('.'),
  envDir: false,
  define: { 'process.env': {} },
  plugins: [react()],
  css: {
    postcss: {
      // Scans meet-core for classes, as apps/meet meet.css does with its
      // source directives; the shared UI stylesheet stays the root so its
      // Tailwind plugins resolve from packages/ui.
      plugins: [tailwind({ base: local('../..') })],
    },
  },
  resolve: {
    // Supabase exposes source for entries such as next/client under `bun`.
    conditions: ['bun', 'module', 'browser', 'development|production'],
    alias: [
      // The internal-api root and subpaths mirror src/index.ts and src/<entry>.ts.
      {
        find: /^@tuturuuu\/internal-api$/u,
        replacement: local('../../../internal-api/src/index.ts'),
      },
      {
        find: /^@tuturuuu\/internal-api\/(.+)$/u,
        replacement: local('../../../internal-api/src/$1.ts'),
      },
      // These browser-compatible Supabase entries only export dist at runtime.
      {
        find: /^@tuturuuu\/supabase$/u,
        replacement: local('../../../supabase/src/index.ts'),
      },
      {
        find: /^@tuturuuu\/supabase\/next\/auth-browser$/u,
        replacement: local('../../../supabase/src/next/auth-browser.ts'),
      },
    ],
  },
  build: {
    // Both fixture pages ship in the production build the e2e suite serves.
    rolldownOptions: {
      input: { main: local('index.html'), settings: local('settings.html') },
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5213,
    strictPort: true,
    fs: { deny: ['**/.void/**', '**/.void-*', '**/.env*'] },
  },
});
