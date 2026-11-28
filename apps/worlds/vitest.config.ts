import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  test: {
    include: [
      'src/session/**/*.test.ts',
      'src/multiplayer/room{,-upgrade}.test.ts',
      'src/worker.test.ts',
      'src/components/**/*.test.{ts,tsx}',
      'src/i18n/**/*.test.ts',
      'src/routes/**/*.test.tsx',
    ],
  },
});
