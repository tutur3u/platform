const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const os = require('node:os');
const { findPinningTests, findManifestTests } = require('./pinning-tests.js');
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

const bridge = 'packages/start-bridge/src';
for (const input of [
  'codegen/registry.ts',
  'core/endpoints.ts',
  'core/route-match.ts',
]) {
  test(`${input} checks all configured apps in one process`, () => {
    const lines = commands(`${bridge}/${input}`)
      .split('\n')
      .filter((line) => line.includes('codegen/cli.ts check '));
    assert.equal(lines.length, 1);
    const expected = fs
      .readdirSync(path.join(root, 'apps'))
      .filter((app) =>
        fs.existsSync(path.join(root, 'apps', app, 'start-bridge.routes.json'))
      )
      .map((app) => `apps/${app}`);
    assert.deepEqual(
      lines[0].split(' check ')[1].split(' ').sort(),
      expected.sort()
    );
  });
}

test('a codegen test edit does not check every app', () => {
  assert.ok(
    !commands(`${bridge}/codegen/registry.test.ts`).includes(
      'codegen/cli.ts check '
    )
  );
});

test('review path selection when RegistryConfig changes shape', () => {
  const source = fs.readFileSync(
    path.join(root, 'packages/start-bridge/src/codegen/registry.ts'),
    'utf8'
  );
  const ast = require('@babel/parser').parse(source, {
    sourceType: 'module',
    plugins: ['typescript'],
  });
  const config = ast.program.body.find(
    (node) => node.declaration?.id?.name === 'RegistryConfig'
  ).declaration;
  const fields = (members) =>
    members.flatMap(({ key, typeAnnotation }) => {
      const type = typeAnnotation.typeAnnotation;
      const object = (type.types ?? [type]).find(
        (entry) => entry.type === 'TSTypeLiteral'
      );
      return object
        ? fields(object.members).map((name) => `${key.name}.${name}`)
        : [key.name];
    });
  assert.deepEqual(fields(config.body.body).sort(), [
    'api.forwarded',
    'api.lazy',
    'api.out',
    'api.patternsOut',
    'appDir',
    'ignored',
    'owned',
    'pages.out',
    'stripSegments',
  ]);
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

function fixture(sources, files, configs = []) {
  return planChecks(
    files.map((file) => ({ file, status: 'M' })),
    {
      root,
      exists: (file) => Object.hasOwn(sources, file),
      hasVitest: (dir) => configs.includes(dir),
      readMeetDurableRoomTests: () => [],
      readSource: (file) => sources[file],
      grep: () => Object.keys(sources).join('\0'),
    }
  );
}

test('a manifest reader without a Vitest config gets no Vitest step', () => {
  const { steps } = fixture(
    {
      'packages/demo/src/test.test.ts': "import 'vitest'; read('package.json')",
    },
    ['packages/demo/package.json']
  );
  assert.ok(!steps.some((step) => step.id.startsWith('vitest:manifest:')));
});

test('nested Vitest readers run once and are excluded from the parent project', () => {
  const file = 'apps/demo/cloudflare/worker.test.ts';
  const { steps } = fixture(
    { [file]: "import 'vitest'; read('package.json')" },
    [file, 'apps/demo/package.json', 'apps/demo/src/foo.ts'],
    ['apps/demo', 'apps/demo/cloudflare']
  );
  const nested = steps.find((step) => step.cwd === 'apps/demo/cloudflare');
  assert.deepEqual(nested.explicitVitestTests, ['worker.test.ts']);
  const parent = steps.find((step) => step.id === 'vitest:apps/demo');
  assert.deepEqual(parent.explicitVitestTests, []);
  assert.deepEqual(parent.args.slice(-3), [
    '--exclude',
    'cloudflare/worker.test.ts',
    'src/foo.ts',
  ]);
});

test('a Bun-only root manifest reader does not report test selection skipped', () => {
  const { steps, skipped } = fixture(
    {
      'packages/lib/test.test.ts':
        "import 'bun:test'; read('../../package.json')",
    },
    ['package.json']
  );
  assert.ok(steps.some((step) => step.id === 'bun-test:packages/lib'));
  assert.ok(!skipped.some(([id]) => id === 'vitest/type-check'));
});

function scriptFixture(t, source) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'manifest-reader-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  fs.mkdirSync(path.join(tmp, 'scripts'));
  fs.writeFileSync(path.join(tmp, 'scripts/sample.test.js'), source);
  return (file) => findPinningTests(tmp, [file]);
}

test('writing a temporary manifest does not pin a project manifest', (t) => {
  const select = scriptFixture(
    t,
    "writeFileSync(join(dir, 'package.json'), '{}'); writeFileSync(join(root, 'package.json'), '{}')"
  );
  for (const file of ['apps/contacts/package.json', 'package.json'])
    assert.deepEqual(select(file), []);
});

test('joined __dirname segments resolve both root manifests in BuildKit source', (t) => {
  // This source belongs to a paused suite. Exercise the same paths under
  // an active name without enabling paused Docker tests.
  const select = scriptFixture(
    t,
    fs.readFileSync(path.join(root, 'scripts/buildkit-builder.test.js'), 'utf8')
  );
  for (const file of ['package.json', 'turbo.json'])
    assert.deepEqual(select(file), ['scripts/sample.test.js']);
});

test('root read helpers and nested path calls pin the correct manifest', (t) => {
  const selected = findPinningTests(root, ['package.json']);
  assert.ok(selected.includes('scripts/ci/apps-native-task.test.mjs'));
  assert.ok(
    selected.includes('scripts/check-changed/shadcn-lint-step.test.js')
  );
  assert.ok(
    findPinningTests(root, ['turbo.json']).includes(
      'scripts/ci/apps-native-task.test.mjs'
    )
  );
  const select = scriptFixture(
    t,
    "readFileSync(path.join(dirname(fileURLToPath(import.meta.url)), '..', 'turbo.json'))"
  );
  assert.deepEqual(select('turbo.json'), ['scripts/sample.test.js']);
});

function workspaceReaders(files, sources) {
  return findManifestTests(files, {
    grep: () => Object.keys(sources).join('\0'),
    readSource: (file) => sources[file],
    exists: () => true,
  });
}

test('cross-package and external references never imply a local manifest read', () => {
  const files = [
    'apps/admin/src/runtime/invite-email-worker-bundle.build.test.ts',
    'apps/calendar/src/runtime/aws-sdk-worker-bundle.build.test.ts',
    'apps/meet/src/runtime/route-code-split.test.ts',
    'apps/tasks/src/test/task-rpc-admission.integration.test.ts',
    'apps/web/src/components/storage-client-uploads.test.ts',
    'packages/roadmap-core/src/tech-stack.test.ts',
  ];
  const sources = Object.fromEntries(
    files.map((file) => [file, fs.readFileSync(path.join(root, file), 'utf8')])
  );
  assert.deepEqual(
    workspaceReaders(
      ['admin', 'calendar', 'meet', 'tasks', 'web', 'shortener'].map(
        (app) => `apps/${app}/package.json`
      ),
      sources
    ),
    []
  );
  assert.deepEqual(
    workspaceReaders(['packages/email-service/package.json'], sources),
    files.slice(0, 2)
  );
});

test('app directory scans cover app manifests only', () => {
  const file = 'packages/ui/src/globals.test.ts';
  const sources = { [file]: fs.readFileSync(path.join(root, file), 'utf8') };
  assert.deepEqual(workspaceReaders(['apps/contacts/package.json'], sources), [
    file,
  ]);
  assert.deepEqual(
    workspaceReaders(['package.json', 'packages/other/package.json'], sources),
    []
  );
});
