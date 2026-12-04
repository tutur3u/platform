import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  test: {
    // Transform Excalidraw's JSON imports the same way as the browser build.
    server: { deps: { inline: ['@excalidraw/excalidraw', 'open-color'] } },
    environment: 'jsdom',
    exclude: ['**/dist/**', '**/node_modules/**'],
    setupFiles: ['./vitest.setup.ts'],
  },
});
