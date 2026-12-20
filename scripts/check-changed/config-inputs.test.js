const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { main } = require('../check-changed.js');
const { planChecks } = require('./plan.js');

const root = path.resolve(__dirname, '../..');
function commands(...files) {
  const log = [];
  const status = main(
    ['--base', 'HEAD', '--dry-run', '--no-ttr', '--files', ...files],
    {
      log: (line) => log.push(line),
      // Skip the unrelated whole-repository TypeScript import graph.
      execFile: (command, args, options) =>
        args[0] === 'grep' && args.includes('-o')
          ? ''
          : execFileSync(command, args, options),
      selectAffected: () => ({ ok: true, workspaces: [] }),
      guidanceAffected: () => false,
    }
  );
  assert.equal(status, 0, log.join('\n'));
  return log.join('\n');
}

test('a Contacts page addition or removal checks its Start bridge registries', () => {
  const log = commands('apps/contacts/src/app/new-contact/page.tsx');
  assert.ok(
    log.includes(
      'bun packages/start-bridge/src/codegen/cli.ts check apps/contacts'
    ),
    log
  );
  assert.ok(!log.includes('cli.ts check apps/mail'));
});

test('a generator edit checks every configured app, regardless of script name', () => {
  const log = commands('packages/start-bridge/src/codegen/registry.ts');
  for (const app of fs.readdirSync(path.join(root, 'apps'))) {
    if (
      fs.existsSync(path.join(root, 'apps', app, 'start-bridge.routes.json'))
    ) {
      assert.ok(log.includes(`cli.ts check apps/${app}`), app);
    }
  }
});

test('registry inputs follow custom directories, outputs, owners and null appDir', () => {
  const config = {
    appDir: 'routes/',
    api: { out: 'api.ts', patternsOut: 'patterns.ts' },
    pages: { out: 'pages.ts' },
    owned: { 'page.tsx': 'owner.ts' },
  };
  const selected = (file, overrides = {}) =>
    planChecks([{ status: 'D', file: `apps/example/${file}` }], {
      root,
      exists: (name) => name === 'apps/example/start-bridge.routes.json',
      workspaces: [{ workspace: 'apps/example' }],
      readSource: () => JSON.stringify({ ...config, ...overrides }),
      hasVitest: () => false,
    }).steps.filter((step) => step.id === 'start-bridge:apps/example').length;
  for (const file of [
    'routes/page.tsx',
    'routes/api/route.ts',
    'owner.ts',
    'api.ts',
    'patterns.ts',
    'pages.ts',
    'start-bridge.routes.json',
  ])
    assert.equal(selected(file), 1, file);
  assert.equal(selected('routes/api/route.ts', { appDir: null }), 0);
  assert.equal(selected('routes-other/page.tsx'), 0);
});

test('Meet manifest changes explicitly run the type boundary and script readers', () => {
  for (const name of ['turbo.json', 'package.json']) {
    const log = commands(`apps/meet/${name}`);
    assert.match(
      log,
      /vitest run .*src\/runtime\/type-project-boundary\.test\.ts/
    );
    if (name === 'turbo.json') {
      assert.ok(log.includes('scripts/ci/turbo-cache-config.test.js'));
      assert.ok(log.includes('scripts/ci/cf-build-output-cache.test.mjs'));
    }
  }
});

test('deleted, shared and cross-workspace manifests select each reader on its own runner', () => {
  const sources = {
    'apps/example/src/local.test.ts':
      "import 'vitest'; readFileSync(new URL('../turbo.json', import.meta.url))",
    'apps/example/src/package.test.ts':
      "import 'bun:test'; read('package.json')",
    'packages/lib/contract.test.mjs':
      "import 'node:test'; read('../../apps/example/package.json')",
    'apps/other/root.test.ts': "import 'vitest'; read('../../turbo.json')",
    'apps/other/unrelated.test.ts': "import 'vitest'; read('package.json')",
    'apps/example/e2e/browser.spec.ts':
      "import '@playwright/test'; read('package.json')",
  };
  const { steps } = planChecks(
    ['apps/example/turbo.json', 'apps/example/package.json', 'turbo.json'].map(
      (file) => ({ file, status: 'D' })
    ),
    {
      root,
      exists: (file) => Object.hasOwn(sources, file),
      hasVitest: (dir) => ['apps/example', 'apps/other'].includes(dir),
      readSource: (file) => sources[file],
      grep: () => Object.keys(sources).join('\0'),
    }
  );
  const args = (id) => steps.find((step) => step.id === id)?.args ?? [];
  assert.ok(args('script-tests').includes('packages/lib/contract.test.mjs'));
  assert.ok(args('bun-test:apps/example').includes('src/package.test.ts'));
  assert.deepEqual(
    steps
      .filter((step) => step.id.startsWith('vitest:manifest:'))
      .flatMap((step) => step.explicitVitestTests),
    ['src/local.test.ts', 'root.test.ts']
  );
  assert.ok(
    !steps.some((step) =>
      step.args?.some((arg) => arg.endsWith('browser.spec.ts'))
    )
  );
});
