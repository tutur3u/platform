/// <reference types="vitest" />
import { homedir, tmpdir } from 'node:os';
import { delimiter, resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

const silent = process.env.CHECK_DETAILS === '1' ? false : 'passed-only';
const resourceBin = resolve(
  process.env.TTR_RESOURCES_HOME ||
    resolve(homedir(), '.tuturuuu', 'resources'),
  'bin'
);
const fixturePath = (process.env.PATH ?? '')
  .split(delimiter)
  .filter((directory) => resolve(directory) !== resourceBin)
  .join(delimiter);

export default defineConfig({
  resolve: {
    alias: [
      {
        find: /^@\/(.+)$/,
        replacement: `${resolve(__dirname, '../../apps/web/src')}/$1`,
      },
      {
        find: /^@tuturuuu\/types$/,
        replacement: resolve(__dirname, '../types/src/index.ts'),
      },
      {
        find: /^@tuturuuu\/types\/(.+)$/,
        replacement: `${resolve(__dirname, '../types/src')}/$1.ts`,
      },
      {
        find: /^@tuturuuu\/internal-api\/(.+)$/,
        replacement: `${resolve(__dirname, '../internal-api/src')}/$1.ts`,
      },
      {
        find: '@tuturuuu/devbox',
        replacement: resolve(__dirname, '../devbox/src/index.ts'),
      },
      {
        find: /^@tuturuuu\/utils\/(.+)$/,
        replacement: `${resolve(__dirname, '../utils/src')}/$1.ts`,
      },
    ],
  },
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.test.ts'],
    silent,
    // No test (or CLI child it spawns) may run a real automatic reclaim or
    // write this machine's storage pressure state, lease or receipts, and
    // resource fixtures inject synthetic headroom where needed.
    env: {
      // Fixtures that signal child PIDs must spawn the runtime directly.
      // Tests for resource admission install their own shims.
      PATH: fixturePath,
      TTR_STORAGE_AUTO_RECLAIM: '0',
      TTR_STORAGE_HOME: resolve(tmpdir(), 'ttr-sdk-test-storage'),
      TTR_RESOURCES_IGNORE_DISK: '',
      // Never touch this machine's real git guard (hook, shim, log).
      TTR_GIT_GUARD_HOME: resolve(tmpdir(), 'ttr-sdk-test-git-guard'),
      // A CLI child would ask the npm registry for a newer version.
      TUTURUUU_DISABLE_UPDATE_CHECK: '1',
    },
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
    },
  },
});
