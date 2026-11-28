import { fileURLToPath } from 'node:url';
import tailwind from '@tailwindcss/postcss';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const webSrc = fileURLToPath(
  new URL('../../../../apps/web/src/', import.meta.url)
);
const actionsStub = fileURLToPath(
  new URL('./actions-stub.ts', import.meta.url)
);

/** The consent page's `./actions` is a server action; serve a stub instead. */
function stubConsentActions(): Plugin {
  return {
    name: 'stub-consent-actions',
    enforce: 'pre',
    resolveId(source, importer) {
      if (source === './actions' && importer?.includes('live-class-permission'))
        return actionsStub;
      return null;
    },
  };
}

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  envDir: false,
  publicDir: fileURLToPath(
    new URL('../../../../apps/web/public', import.meta.url)
  ),
  define: { 'process.env': {} },
  resolve: { alias: [{ find: /^@\//u, replacement: webSrc }] },
  plugins: [stubConsentActions(), react()],
  css: { postcss: { plugins: [tailwind()] } },
  server: {
    host: '127.0.0.1',
    port: 5214,
    strictPort: true,
    fs: { deny: ['**/.void/**', '**/.void-*', '**/.env*'] },
  },
});
