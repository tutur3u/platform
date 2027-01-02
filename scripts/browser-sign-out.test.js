const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { test } = require('node:test');

const root = resolve(__dirname, '..');

/**
 * Files that may call `auth.signOut` themselves: server code, whose client
 * records the ended session, the shared browser helper, and the EASY React
 * Native app. That app keeps its session in the device keystore and sends no
 * session cookie, so there is no late cookie for the server to refuse.
 * The desktop sign-in takes back a session that it made but could not hand
 * over. Nobody has received it, so there is no late cookie either.
 */
const ALLOWED = [
  'apps/easy-learning-center-react-native/src/auth/session-backend.ts',
  'apps/easy-learning-center-react-native/src/state/app-session.ts',
  'apps/mobile-react-native/src/auth/session-backend.ts',
  'apps/mobile-react-native/src/state/app-session.ts',
  'apps/web/src/app/api/auth/callback/route.ts',
  'apps/web/src/app/api/v1/auth/fleet-smoke/route.ts',
  'apps/web/src/legacy-api-routes/auth/logout/route.ts',
  'apps/web/src/lib/auth/desktop-sign-in/app-session.ts',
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
