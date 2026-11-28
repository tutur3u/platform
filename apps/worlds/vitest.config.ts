import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: [
      'src/session/**/*.test.ts',
      'src/multiplayer/room{,-upgrade}.test.ts',
      'src/worker.test.ts',
    ],
  },
});
