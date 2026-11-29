import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      'server-only': fileURLToPath(
        new URL('./src/lib/server-only.test-stub.ts', import.meta.url)
      ),
    },
  },
  test: { include: ['src/**/*.test.{ts,tsx}'] },
});
