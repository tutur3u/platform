const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { test } = require('node:test');

const root = resolve(__dirname, '..');

/**
 * Files that may call `auth.signOut` themselves: server code, whose client
 * records the ended session, and the shared browser helper.
 */
const ALLOWED = [
  'apps/web/src/app/api/auth/callback/route.ts',
  'apps/web/src/app/api/v1/auth/fleet-smoke/route.ts',
  'apps/web/src/legacy-api-routes/auth/logout/route.ts',
  'apps/web/src/lib/auth/multi-account/vault.ts',
  'packages/internal-api/src/auth-logout.ts',
];

test('pages sign out through the server, which records the ended session', () => {
  const callers = execFileSync(
    'git',
    ['ls-files', '-z', '--', 'apps/*/src/*.ts*', 'packages/*/src/*.ts*'],
    { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
  )
    .split('\0')
    .filter((file) => /\.tsx?$/u.test(file))
    .filter((file) => !/(?:\.test\.|test-support|\/__tests__\/)/u.test(file))
    .filter((file) =>
      /\bauth\s*\??\.\s*signOut\s*\(/u.test(
        readFileSync(resolve(root, file), 'utf8')
      )
    );
  assert.deepEqual(
    callers,
    ALLOWED,
    'Use signOutBrowserSession from @tuturuuu/internal-api/auth in pages'
  );
});
