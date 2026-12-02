import { fileURLToPath } from 'node:url';
import tailwind from '@tailwindcss/postcss';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const local = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  root: local('.'),
  envDir: false,
  define: { 'process.env': {} },
  resolve: {
    alias: [
      { find: /^@\//u, replacement: local('../../../../apps/meet/src/') },
      {
        find: /^@tuturuuu\/internal-api$/u,
        replacement: local('../../../internal-api/src/index.ts'),
      },
      {
        find: /^@tuturuuu\/apis\/meet\/actions$/u,
        replacement: local('./actions-stub.ts'),
      },
      {
        find: /^@tuturuuu\/supabase\/next\/client$/u,
        replacement: local('./supabase-client-stub.ts'),
      },
    ],
  },
  plugins: [react()],
  css: { postcss: { plugins: [tailwind()] } },
  server: {
    host: '127.0.0.1',
    port: 5213,
    strictPort: true,
    // Vite's default deny list, plus local runtime state and credentials.
    fs: {
      deny: [
        '.env',
        '.env.*',
        '*.{crt,pem,key,p12,pfx,cer,der}',
        '.npmrc',
        '.yarnrc.yml',
        '**/.git/**',
        '**/.void/**',
        '**/.void-*',
        '**/.env*',
        '**/.npmrc',
      ],
    },
  },
});
