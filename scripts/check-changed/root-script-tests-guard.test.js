const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { pathToFileURL } = require('node:url');
const { main } = require('../check-changed.js');
const {
  PUBLIC_ROUTE_ALLOWLIST,
} = require('../ci/security-route-permissions.js');
const { planChecks } = require('./plan.js');
const { runChecks } = require('./run-checks.js');

const ROOT = path.resolve(__dirname, '../..');
const HEAD = 'a'.repeat(40);

function planNodeTests(file, status = 'M') {
  const step = planChecks([{ file, status }], {
    root: ROOT,
    workspaces: [],
    base: 'abc123',
    branch: 'fix/root-script-tests-guard',
    oxfmtBinary: 'oxfmt',
    exists: (candidate) => fs.existsSync(path.join(ROOT, candidate)),
    hasVitest: () => false,
    readMeetDurableRoomTests: () => [],
    readSource: (candidate) =>
      fs.readFileSync(path.join(ROOT, candidate), 'utf8'),
  }).steps.find(({ id }) => id === 'script-tests');
  return step?.args.slice(2) ?? [];
}

function fakePushFixture(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'check-root-tests-hook-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), content);
  }
  return root;
}

function runHook(root, changedFiles, extra = {}) {
  const logs = [];
  let seenSteps = [];
  const execFile = (_command, args) => {
    const key = args.join(' ');
    if (key.startsWith('config')) throw new Error('unset');
    if (key.startsWith('rev-parse HEAD')) return `${HEAD}\n`;
    if (key.startsWith('rev-parse --verify --quiet')) return HEAD;
    if (key.startsWith('status')) return '';
    if (key.startsWith('merge-base')) return 'b'.repeat(40);
    if (key.startsWith('ls-files')) return '';
    if (key.startsWith('grep')) return '';
    throw new Error(`unexpected git args: ${key}`);
  };
  const code = main(['--hook', '--no-ttr', '--files', ...changedFiles], {
    root,
    env: {},
    hostname: 'studio',
    stdin: `refs/heads/fix/x ${HEAD} refs/heads/fix/x ${'0'.repeat(40)}\n`,
    execFile,
    log: (line) => logs.push(line),
    guidanceAffected: () => false,
    selectAffected: () => ({ ok: true, workspaces: [], tasks: [] }),
    runChecks: (steps, context) => {
      seenSteps = steps;
      return extra.execute
        ? runChecks(steps, context, (line) => logs.push(line))
        : [];
    },
    ...extra,
  });
  return { code, logs: logs.join('\n'), steps: seenSteps };
}

test('default pre-push hook includes script-tests and migration-guard-tests for branch pushes', (t) => {
  const root = fakePushFixture(t, {
    'scripts/sample.js': 'module.exports = 1;\n',
    'scripts/sample.test.js': "require('node:test')('ok', () => {});\n",
    'scripts/ci/production-migration-sql-sample.test.mjs':
      "import test from 'node:test'; test('ok', () => {});\n",
  });
  const result = runHook(root, [
    'scripts/sample.js',
    'scripts/ci/production-migration-sql-sample.test.mjs',
  ]);
  assert.equal(result.code, 0, result.logs);
  const ids = result.steps.map((step) => step.id);
  assert.ok(ids.includes('script-tests'), ids.join(', '));
  assert.ok(ids.includes('migration-guard-tests'), ids.join(', '));
  const scriptStep = result.steps.find((step) => step.id === 'script-tests');
  assert.ok(scriptStep.args.includes('scripts/sample.test.js'));
  const guardStep = result.steps.find(
    (step) => step.id === 'migration-guard-tests'
  );
  assert.ok(
    guardStep.args.includes(
      'scripts/ci/production-migration-sql-sample.test.mjs'
    )
  );
});

test('default pre-push hook leaves heavy script-tests unchecked on restricted hosts', (t) => {
  const root = fakePushFixture(t, {
    'scripts/sample.test.js': "require('node:test')('ok', () => {});\n",
  });
  let spawned = 0;
  const result = runHook(root, ['scripts/sample.test.js'], {
    hostname: 'Mac-Mini-M4.local',
    execute: true,
    spawn: () => {
      spawned++;
      return { status: 0, stdout: '', stderr: '' };
    },
  });
  assert.equal(result.code, 0, result.logs);
  assert.match(result.logs, /INCOMPLETE, not a pass/);
  assert.match(result.logs, /script-tests: this host runs no heavy checks/);
  // Branch name is inline; oxfmt and oxlint are not heavy, script-tests is heavy.
  assert.ok(
    spawned <= 2,
    `expected heavy script-tests not to spawn, got ${spawned}`
  );
});

test('direct run refuses heavy script-tests on restricted hosts', (t) => {
  const root = fakePushFixture(t, {
    'scripts/sample.test.js': "require('node:test')('ok', () => {});\n",
  });
  const logs = [];
  let spawned = 0;
  const code = main(
    ['--no-ttr', '--only', 'script-tests', '--files', 'scripts/sample.test.js'],
    {
      root,
      env: {},
      hostname: 'Mac-Mini-M4.local',
      execFile: (_command, args) => {
        if (args[0] === 'merge-base') return 'b'.repeat(40);
        if (args[0] === 'branch') return 'fix/x';
        if (args[0] === 'grep') return '';
        throw new Error(`unexpected git args: ${args.join(' ')}`);
      },
      log: (line) => logs.push(line),
      guidanceAffected: () => false,
      spawn: () => {
        spawned++;
        return { status: 0, stdout: '', stderr: '' };
      },
    }
  );
  assert.equal(code, 1, logs.join('\n'));
  assert.equal(spawned, 0);
  assert.match(logs.join('\n'), /INCOMPLETE, not a pass/);
});

test('scripts/e2e/hygiene.test.mjs follows active E2E files and hygiene config', async () => {
  const suite = 'scripts/e2e/hygiene.test.mjs';
  const triggers = [
    'apps/web/e2e/finance-display-settings.fixture.ts',
    'apps/web/e2e/nested/board.spec.ts',
    'apps/calendar/e2e-smoke/check.mjs',
    'apps/tasks/e2e/helper.js',
    'apps/tasks/e2e/helper.mts',
    'scripts/e2e/hygiene.mjs',
    'scripts/e2e/quarantine.json',
    'scripts/e2e/sync-baseline.json',
  ];
  for (const file of triggers) {
    for (const status of ['M', 'A', 'D']) {
      assert.deepEqual(
        planNodeTests(file, status).filter((entry) => entry === suite),
        [suite],
        `${status} ${file}`
      );
    }
  }
  const unrelated = [
    'apps/backend/e2e/smoke.ts',
    'apps/tanstack-web/e2e/smoke.ts',
    'apps/web/e2e/README.md',
    'apps/web/e2e/.hidden/smoke.ts',
    'apps/web/e2e/node_modules/pkg/index.js',
    'apps/web/e2e2/smoke.ts',
    'apps/web/src/app/page.tsx',
  ];
  for (const file of unrelated) {
    assert.ok(!planNodeTests(file).includes(suite), file);
  }
  // Every real E2E file scanned by listE2EFiles must select the hygiene test.
  const { listE2EFiles } = await import(
    pathToFileURL(path.join(ROOT, 'scripts/e2e/hygiene.mjs')).href
  );
  const discovered = listE2EFiles(ROOT);
  assert.ok(discovered.length > 0);
  for (const file of discovered) {
    assert.ok(planNodeTests(file).includes(suite), file);
  }
});

test('scripts/ci/production-fleet.test.mjs follows app directory additions, deletions and fleet inputs', () => {
  const suite = 'scripts/ci/production-fleet.test.mjs';
  for (const [file, status] of [
    ['apps/easy-learning-center/pubspec.yaml', 'A'],
    ['apps/old-app/README.md', 'D'],
    ['tuturuuu.ci.ts', 'M'],
    ['scripts/ci/production-fleet.mjs', 'M'],
    ['scripts/ci/serving-workers-apps.mjs', 'M'],
  ]) {
    assert.deepEqual(
      planNodeTests(file, status).filter((entry) => entry === suite),
      [suite],
      `${status} ${file}`
    );
  }
  for (const [file, status] of [
    ['apps/web/src/app/page.tsx', 'M'],
    ['packages/utils/src/new-helper.ts', 'A'],
    ['packages/utils/src/old-helper.ts', 'D'],
    ['README.md', 'M'],
  ]) {
    assert.ok(
      !planNodeTests(file, status).includes(suite),
      `${status} ${file}`
    );
  }
});

test('scripts/ci/security-route-guards.test.js follows allowlisted public routes and pinned shared files', () => {
  const suite = 'scripts/ci/security-route-guards.test.js';
  const sharedAlso = Object.values(PUBLIC_ROUTE_ALLOWLIST).flatMap(
    (entry) => entry?.also ?? []
  )[0];
  assert.ok(sharedAlso, 'expected at least one allowlisted route with also');
  for (const file of [
    'apps/forms/src/app/api/v1/shared/forms/[shareCode]/route.ts',
    sharedAlso,
    'scripts/ci/security-route-permissions.js',
    'scripts/ci/security-route-public-allowlist.js',
    'scripts/ci/security-route-shared-reviews.json',
  ]) {
    for (const status of ['M', 'D']) {
      assert.deepEqual(
        planNodeTests(file, status).filter((entry) => entry === suite),
        [suite],
        `${status} ${file}`
      );
    }
  }
  for (const file of [
    'apps/web/src/app/page.tsx',
    'apps/forms/src/app/api/v1/workspaces/[wsId]/forms/route.ts',
    'README.md',
  ]) {
    assert.ok(!planNodeTests(file).includes(suite), file);
  }
});
