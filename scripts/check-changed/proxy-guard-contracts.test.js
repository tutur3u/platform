// check:changed selection for the satellite proxy guards. Each guard is
// selected by its scope in scripts/proxy-guard-scopes.js, which the guard
// also reads, so these cases pin the paths a guard reads to the planner.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { planChecks } = require('./plan.js');

const root = path.resolve(__dirname, '../..');

function plannedNodeTests(file, status = 'M') {
  const { steps } = planChecks([{ file, status }], {
    root,
    workspaces: [],
    base: 'abc123',
    branch: 'fix/ci-gates',
    oxfmtBinary: 'oxfmt',
    exists: (candidate) => fs.existsSync(path.join(root, candidate)),
    hasVitest: () => false,
    readMeetDurableRoomTests: () => [],
    readSource: (candidate) =>
      fs.readFileSync(path.join(root, candidate), 'utf8'),
  });
  const step = steps.find(({ id }) => id === 'script-tests');
  return step?.args.slice(2) ?? [];
}

const contractCases = [
  [
    'scripts/proxy-matcher-guard.test.js',
    [
      'apps/tasks/src/proxy.ts',
      'apps/tasks/public/apple-touch-icon.png',
      'apps/web/public/media/logos/light.svg',
      'apps/tasks/public/.png',
      'scripts/proxy-guard-scopes.js',
    ],
    [
      'apps/tasks/src/proxy.test.ts',
      'apps/tasks/public/robots.txt',
      'apps/tasks/src/public/logo.png',
      'packages/auth/src/proxy.ts',
    ],
  ],
  [
    'scripts/proxy-guard-parity.test.js',
    [
      'apps/tasks/src/proxy.ts',
      'apps/tasks/package.json',
      'apps/shortener/vitest.config.ts',
      'apps/shortener/src/native/worker-api-guard.test.ts',
      'apps/playground/void.config.ts',
      'apps/playground/cloudflare/public-worker.ts',
      'apps/playground/cloudflare/public-boundary.test.mjs',
      'apps/shortener/src/app/page.tsx',
      'apps/shortener/src/app',
      'apps/shortener/src',
      'scripts/proxy-guard-scopes.js',
    ],
    [
      'apps/tasks/src/proxy.test.ts',
      'apps/tasks/src/application/page.tsx',
      'apps/tasks/cloudflare/public-worker.ts',
      'packages/utils/src/api-proxy-guard.ts',
    ],
  ],
  [
    'scripts/satellite-locale-negotiation.test.mjs',
    ['apps/finance/src/proxy.ts', 'scripts/proxy-guard-scopes.js'],
    [
      'apps/finance/package.json',
      'apps/finance/src/proxy.test.ts',
      'apps/finance/src/lib/proxy.ts',
    ],
  ],
  [
    'scripts/ci/proxy-load-coverage.test.js',
    [
      'apps/tasks/src/proxy.ts',
      'apps/tasks/package.json',
      'apps/tasks/src/proxy.test.ts',
      'apps/tasks/src/app/page.test.tsx',
      'apps/tasks/src/.test.ts',
      'apps/tasks/src/.test.tsx',
      'scripts/proxy-guard-scopes.js',
    ],
    [
      'apps/tasks/src/node_modules/pkg/index.test.ts',
      'apps/tasks/src/proxy-utils.ts',
      'apps/tasks/e2e/proxy.test.ts',
      'packages/auth/src/proxy.test.ts',
    ],
  ],
  [
    'scripts/check-changed/proxy-guard-contracts.test.js',
    ['scripts/proxy-guard-scopes.js', 'scripts/check-changed/ci-contracts.js'],
    ['scripts/meet-inventory-scopes.js', 'apps/tasks/src/proxy.ts'],
  ],
];

for (const [suite, triggers, unrelated] of contractCases) {
  test(`${suite} runs once for each input and skips unrelated paths`, () => {
    for (const file of [...triggers, suite]) {
      assert.deepEqual(
        plannedNodeTests(file).filter((testFile) => testFile === suite),
        [suite],
        file
      );
    }
    for (const file of [...unrelated, 'README.md']) {
      assert.ok(!plannedNodeTests(file).includes(suite), file);
    }
  });
}

test('adding or removing an App Router tree reruns the proxy guard parity check', () => {
  // Parity classifies an app as Next or native Start by whether src/app exists,
  // so the first file added there or the last one removed changes its verdict.
  for (const status of ['A', 'D'])
    for (const file of [
      'apps/shortener/src/app/page.tsx',
      'apps/tasks/src/app/[locale]/layout.tsx',
      'apps/new-next-app/package.json',
    ])
      assert.ok(
        plannedNodeTests(file, status).includes(
          'scripts/proxy-guard-parity.test.js'
        ),
        `${status} ${file}`
      );
});
