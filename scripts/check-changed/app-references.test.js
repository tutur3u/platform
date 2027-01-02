const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { main } = require('../check-changed.js');

const config = 'apps/rewise/next.config.ts';
const guard = 'src/__tests__/notification-invitation-shell-coverage.test.ts';

const inventories = [
  `apps/web/${guard}`,
  'apps/web/src/__tests__/native-logout-registry-contract.test.ts',
  'apps/web/src/__tests__/satellite-app-session-route-inventory.test.ts',
  'packages/auth/src/locale-cookie-adoption.test.ts',
  'packages/satellite/src/components/workspace-settings/workspace-settings-panels.test.ts',
  'packages/satellite/src/providers/bridged-nonce.test.ts',
];

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'app-references-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (file, source) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), source);
  };
  // The fixture never inherits the invoking hook's repository or index.
  const env = { PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: '1' };
  const git = (...args) =>
    execFileSync('git', args, { cwd: root, encoding: 'utf8', env }).trim();
  git('init', '--quiet');
  for (const file of [
    config,
    'apps/whiteboards/next.config.ts',
    'apps/a.b/old.ts',
    'apps/-app/old.ts',
    'packages/ui/src/component.ts',
    'apps/backend/old.ts',
    'apps/mobile/old.ts',
  ])
    write(file, 'export default {};');
  for (const file of inventories)
    write(file, "import 'vitest'; readdirSync(resolve(root, 'apps'));");
  write('apps/web/cloudflare/vitest.config.ts', 'export default {};');
  write('apps/web/cloudflare/ui.test.ts', "read('packages/ui/src/other.ts');");
  write('scripts/dash.test.js', "read('apps/-app/test');");
  write('scripts/dot.test.js', "read('apps/a.b/test');");
  write('scripts/near.test.js', "read('apps/axb/test');");
  write('scripts/suffix.test.js', "read('myapps/a.b/test');");
  write('apps/web/package.json', '{"name":"web"}');
  write('apps/web/vitest.config.ts', 'export default {};');
  // A different path under the app names it even though the guard constructs
  // the actual config path dynamically. Vitest's import graph cannot see it.
  write(
    `apps/web/${guard}`,
    "import 'vitest'; read('apps/rewise/src/layout.tsx');"
  );
  write(
    'apps/web/src/unrelated.test.ts',
    "read('apps/rewise-old/src/layout.tsx');"
  );
  write(
    'packages/other/src/check.test.ts',
    "import 'node:test'; read('apps/rewise/a');"
  );
  write('scripts/guard.test.js', "read('apps/rewise/b');");
  write(
    'apps/api/src/guard.test.ts',
    "import 'bun:test'; read('apps/rewise/b');"
  );
  write('scripts/ci/seal.test.py', "path = 'apps/rewise/c'");
  write(
    'apps/web/e2e/browser.spec.ts',
    "import '@playwright/test'; read('apps/rewise/a');"
  );
  write(
    'e2e/outside.spec.ts',
    "import '@playwright/test'; read('apps/rewise/a');"
  );
  for (const file of [
    'apps/backend/src/paused.test.ts',
    'apps/mobile/src/mobile.test.ts',
    'scripts/check-docker-guard.test.js',
    'scripts/check-tanstack-guard.test.js',
    'scripts/ci/fixture-built-worker.test.mjs',
    'scripts/desktop-canary/template/desktop-canary/staged.test.mjs',
  ])
    write(file, "read('apps/rewise/a');");
  git('add', '.');
  const base = git('write-tree');
  return {
    root,
    git,
    remove: (file) => fs.unlinkSync(path.join(root, file)),
    plan({ expectScan = true, flags = [] } = {}) {
      let scans = 0;
      let steps;
      const code = main(['--no-ttr', ...flags], {
        root,
        guidanceAffected: () => false,
        selectAffected: () => ({ ok: true, workspaces: [], tasks: [] }),
        execFile(command, args, options) {
          if (args[0] === 'diff' && args.includes('--name-status'))
            assert.ok(args.includes('--no-renames'));
          if (
            args[0] === 'grep' &&
            args.some((arg) => /^(?:apps|packages)\/[^/]+\/$/.test(arg))
          ) {
            assert.ok(args.includes('-F'));
            scans++;
          }
          if (args[0] === 'merge-base') return base;
          return execFileSync(command, args, { ...options, cwd: root, env });
        },
        log: () => {},
        runChecks(plan) {
          steps = plan;
          return [];
        },
      });
      assert.equal(code, 0);
      assert.equal(scans, expectScan ? 1 : 0);
      return steps;
    },
  };
}

for (const change of ['delete', 'rename']) {
  test(`${change} of Rewise next.config.ts selects the cross-app Web guard`, (t) => {
    const { git, remove, plan } = fixture(t);
    if (change === 'delete') remove(config);
    else git('mv', config, 'apps/rewise/start.ts');
    const steps = plan();
    const web = steps.filter(
      (step) => step.cwd === 'apps/web' && step.id.startsWith('vitest:')
    );
    const expected = inventories
      .filter((file) => file.startsWith('apps/web/'))
      .map((file) => path.posix.relative('apps/web', file));
    assert.deepEqual(
      web.flatMap((step) => step.explicitVitestTests).sort(),
      expected.sort()
    );
    assert.ok(web[0].args.includes(guard));
    const args = steps.flatMap((step) => step.args ?? []);
    for (const arg of args) {
      assert.doesNotMatch(
        arg,
        /(?:paused|mobile|browser|outside|check-docker-guard|check-tanstack-guard|fixture-built-worker|staged)\.(?:test|spec)\./
      );
    }
    const node = steps.find((step) => step.id === 'script-tests');
    assert.ok(node.args.includes('scripts/guard.test.js'));
    assert.ok(node.args.includes('packages/other/src/check.test.ts'));
    assert.ok(
      steps.some(
        (step) =>
          step.cwd === 'apps/api' && step.args?.includes('src/guard.test.ts')
      )
    );
    assert.ok(
      steps.some(
        (step) =>
          step.command === 'python3' &&
          step.args.includes('scripts/ci/seal.test.py')
      )
    );
    assert.ok(!steps.some((step) => step.args?.includes(config)));
  });
}

test('editing an app file does not fan out to every referencing suite', (t) => {
  const { root, plan } = fixture(t);
  fs.appendFileSync(path.join(root, config), '\n// edit');
  assert.ok(
    !plan({ expectScan: false }).some((step) =>
      step.explicitVitestTests?.includes(guard)
    )
  );
});

test('app inventories run even when no literal names the deleted app', (t) => {
  const { remove, plan } = fixture(t);
  remove('apps/whiteboards/next.config.ts');
  const tests = plan().flatMap((step) =>
    (step.explicitVitestTests ?? []).map((file) =>
      path.posix.join(step.cwd, file)
    )
  );
  for (const file of inventories) {
    assert.deepEqual(
      tests.filter((testFile) => testFile === file),
      [file]
    );
  }
});

test('package readers use the nearest config without triggering app inventories', (t) => {
  const { remove, plan } = fixture(t);
  remove('packages/ui/src/component.ts');
  const steps = plan();
  const nested = steps.find((step) => step.cwd === 'apps/web/cloudflare');
  assert.deepEqual(nested?.explicitVitestTests, ['ui.test.ts']);
  assert.ok(!steps.some((step) => step.explicitVitestTests?.includes(guard)));
});

test('one literal scan handles multiple deletions and regex metacharacters', (t) => {
  const { remove, plan } = fixture(t);
  remove('apps/a.b/old.ts');
  remove('apps/-app/old.ts');
  remove('packages/ui/src/component.ts');
  const args = plan().flatMap((step) => step.args ?? []);
  assert.equal(args.filter((arg) => arg === 'scripts/dot.test.js').length, 1);
  assert.ok(args.includes('scripts/dash.test.js'));
  assert.ok(!args.includes('scripts/near.test.js'));
  assert.ok(!args.includes('scripts/suffix.test.js'));
});

test('paused and mobile deletions skip the workspace scan', (t) => {
  const { remove, plan } = fixture(t);
  remove('apps/backend/old.ts');
  remove('apps/mobile/old.ts');
  plan({ expectScan: false });
});

test('a commit hook never scans for workspace readers', (t) => {
  const { remove, plan } = fixture(t);
  remove(config);
  plan({ expectScan: false, flags: ['--commit-hook'] });
});
