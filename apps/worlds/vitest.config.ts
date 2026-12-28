import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@tuturuuu/internal-api': new URL(
        '../../packages/internal-api/src',
        import.meta.url
      ).pathname,
    },
  },
  test: {
    include: [
      'src/session/**/*.test.ts',
      'src/multiplayer/room{,-client,-upgrade}.test.ts',
      'src/labs-realtime/**/*.test.ts',
      'src/labs-simulation/**/*.test.ts',
      'src/worker.test.ts',
      'src/components/**/*.test.{ts,tsx}',
      'src/i18n/**/*.test.ts',
      'src/lib/**/*.test.ts',
      'src/routes/**/*.test.tsx',
    ],
  },
});
