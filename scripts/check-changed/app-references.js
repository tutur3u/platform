// The old side of a rename is a deletion (collectChanges uses --no-renames).
// Vitest's import graph cannot follow files read from disk by contract tests.
const { isPausedPath, workspaceOf, MOBILE_PREFIX } = require('./plan-paths.js');
const { isPausedImplementationTest } = require('../paused-runtimes.js');
const { assertSafePaths } = require('./workspaces.js');

// These suites enumerate apps or build paths from a registry, so a literal
// workspace search alone would miss apps that are never named in the test.
const APP_INVENTORIES = [
  'apps/web/src/__tests__/native-logout-registry-contract.test.ts',
  'apps/web/src/__tests__/notification-invitation-shell-coverage.test.ts',
  'apps/web/src/__tests__/satellite-app-session-route-inventory.test.ts',
  'packages/auth/src/locale-cookie-adoption.test.ts',
  'packages/satellite/src/components/workspace-settings/workspace-settings-panels.test.ts',
  'packages/satellite/src/providers/bridged-nonce.test.ts',
];

// Its tests need the layout that the Canary builder puts together, so
// run-script-tests.js leaves them out as well.
const CANARY_TEMPLATE = 'scripts/desktop-canary/template/';

function workspaceReferenceTests(changes, { grep, exists, readSource }) {
  const roots = new Set();
  for (const { status, file } of changes) {
    if (status !== 'D' || isPausedPath(file) || file.startsWith(MOBILE_PREFIX))
      continue;
    const workspace = workspaceOf(file);
    if (workspace) roots.add(workspace + '/');
  }
  if (!roots.size || !grep) return [];

  const directories = [...roots];
  const tests = new Set(
    directories.some((dir) => dir.startsWith('apps/')) ? APP_INVENTORIES : []
  );
  // One fixed-string scan for all deleted workspaces, including untracked
  // suites. Reject suffix matches such as "myapps/web/".
  const matches = grep([
    'grep',
    '--untracked',
    '-I',
    '-l',
    '-z',
    '-F',
    ...directories.flatMap((dir) => ['-e', dir]),
    '--',
    '*.test.*',
    '*.spec.*',
  ]);
  for (const file of matches.split('\0')) {
    if (
      !/\.(?:test|spec)\.(?:[cm]?[jt]sx?|py)$/.test(file) ||
      file.startsWith(MOBILE_PREFIX) ||
      file.startsWith(CANARY_TEMPLATE) ||
      isPausedPath(file) ||
      isPausedImplementationTest(file) ||
      !exists(file)
    )
      continue;
    const source = readSource(file);
    if (directories.some((dir) => mentionsDirectory(source, dir)))
      tests.add(file);
  }
  const files = [...tests].filter(exists);
  assertSafePaths(files);
  return files;
}

function mentionsDirectory(source, dir) {
  let offset = source.indexOf(dir);
  while (offset !== -1) {
    if (!/[\w.-]/.test(source[offset - 1] ?? '')) return true;
    offset = source.indexOf(dir, offset + 1);
  }
  return false;
}

module.exports = { workspaceReferenceTests };
