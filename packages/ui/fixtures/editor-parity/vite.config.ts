import { fileURLToPath } from 'node:url';
import tailwind from '@tailwindcss/postcss';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The shared rich-text editor alone, for interaction checks: tables, drag
// handles and lists. See apps/web/e2e/editor-parity.fixture.ts.
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  envDir: false,
  define: { 'process.env': {} },
  resolve: {
    alias: [
      {
        find: /^@tuturuuu\/supabase\/next\/client$/u,
        replacement: fileURLToPath(
          new URL('../web-docs-editor/supabase-client.ts', import.meta.url)
        ),
      },
    ],
  },
  plugins: [react()],
  css: { postcss: { plugins: [tailwind()] } },
  preview: { host: '127.0.0.1', port: 5216, strictPort: true },
  server: {
    host: '127.0.0.1',
    port: 5216,
    strictPort: true,
    fs: { deny: ['**/.void/**', '**/.void-*', '**/.env*'] },
  },
});
