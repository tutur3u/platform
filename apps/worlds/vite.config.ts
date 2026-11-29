import { cloudflare } from '@cloudflare/vite-plugin';
import tailwindcss from '@tailwindcss/vite';
import { tanstackStart } from '@tanstack/react-start/plugin/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite-plus';
import { WORLDS_BASE_PATH } from './src/mount.ts';

export default defineConfig({
  base: `${WORLDS_BASE_PATH}/`,
  environments: { ssr: { build: { sourcemap: false } } },
  plugins: [
    cloudflare({
      viteEnvironment: { name: 'ssr' },
      remoteBindings: false,
      experimental: { newConfig: { cfBuildOutput: true } },
    }),
    tanstackStart(),
    react(),
    tailwindcss(),
  ],
});
