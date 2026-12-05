import path from 'node:path';
import { defineConfig } from 'vitest/config';
import DurationSequencer from './ci-test-sequencer.mjs';
export default defineConfig({
  resolve: {
    alias: [
      {
        find: /^@tuturuuu\/types\/(.+)$/,
        replacement: path.resolve(import.meta.dirname, '../types/src/$1.ts'),
      },
      {
        find: /^@tuturuuu\/internal-api$/,
        replacement: path.resolve(
          import.meta.dirname,
          '../internal-api/src/index.ts'
        ),
      },
      {
        find: /^@tuturuuu\/internal-api\/(.+)$/,
        replacement: path.resolve(
          import.meta.dirname,
          '../internal-api/src/$1.ts'
        ),
      },
    ],
  },
  root: import.meta.dirname,
  tsconfig: path.join(import.meta.dirname, 'tsconfig.json'),
  esbuild: { jsx: 'automatic' },
  oxc: false,
  test: {
    environment: 'node',
    include: ['src/**/*.test.{ts,tsx}'],
    pool: 'threads',
    sequence: { sequencer: DurationSequencer },
  },
});
