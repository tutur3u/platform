import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    // supabase-js emits its initial session in the background; with the
    // refresh token withheld that emission rejects locally, without a request.
    onUnhandledError: (error) => error?.name !== 'AuthSessionMissingError',
  },
  resolve: {
    alias: [{ find: '@', replacement: resolve(__dirname, './src') }],
  },
});
