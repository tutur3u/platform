import tailwindcss from '@tailwindcss/vite';
import { tanstackStart } from '@tanstack/react-start/plugin/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite-plus';
import { roadmapBuildDefines } from '../../packages/roadmap-core/src/build-defines.ts';
import { voidPlugin } from 'void';

export default defineConfig(({ command }) => {
  return {
    base: '/roadmap/',
    define: roadmapBuildDefines(command),
    plugins: [
      voidPlugin(),
      tailwindcss(),
      tanstackStart({
        router: { basepath: '/roadmap' },
        // Start prefixes this with the router basepath: the compiled URL is
        // /roadmap/_serverFn, which the request boundary reserves.
        serverFns: { base: '/_serverFn' },
      }),
      react(),
    ],
  };
});
