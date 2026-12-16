import { cloudflare } from '@cloudflare/vite-plugin';
import tailwindcss from '@tailwindcss/vite';
import { tanstackStart } from '@tanstack/react-start/plugin/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite-plus';
import { WORLDS_BASE_PATH } from './src/mount.ts';

const COMMIT = /^[0-9a-f]{40}$/;
// The release workflow sets WORLDS_SOURCE_SHA to the exact source commit; a
// build without one serves an unsealed build-info (500), never a guessed SHA.
const source = process.env.WORLDS_SOURCE_SHA ?? process.env.GITHUB_SHA ?? '';

export default defineConfig({
  base: `${WORLDS_BASE_PATH}/`,
  define: {
    __WORLDS_SOURCE_SHA__: JSON.stringify(COMMIT.test(source) ? source : null),
    __WORLDS_BUILT_AT__: JSON.stringify(new Date().toISOString()),
  },
  environments: { ssr: { build: { sourcemap: false } } },
  plugins: [
    cloudflare({
      viteEnvironment: { name: 'ssr' },
      remoteBindings: false,
    }),
    tanstackStart(),
    react(),
    tailwindcss(),
  ],
});
