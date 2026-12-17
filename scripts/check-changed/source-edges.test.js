const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { configEdges, sourceGraph } = require('./source-edges.js');
const { planChecks } = require('./plan.js');
const { readWorkspaces } = require('./workspaces.js');

const ROOT = path.resolve(__dirname, '../..');

function graph(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'source-edges-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
  const git = (args) =>
    execFileSync('git', args, { cwd: root, encoding: 'utf8' });
  git(['init', '-q']);
  const affected = sourceGraph({
    root,
    workspaces: readWorkspaces(root),
    git,
  });
  return (file) => [...affected([file])].sort();
}
const manifest = (name, ...dependencies) =>
  JSON.stringify({
    name: `@tuturuuu/${name}`,
    dependencies: Object.fromEntries(dependencies.map((d) => [d, '*'])),
  });

test('a source compiled without a dependency selects the workspace that compiles it', (t) => {
  const owners = graph(t, {
    'apps/worker/package.json': manifest('worker'),
    'apps/host/package.json': manifest('host'),
    'apps/reader/package.json': manifest('reader'),
    'apps/other/package.json': manifest('other'),
    'apps/worker/src/room.ts': 'export const room = 1;',
    'apps/worker/messages/en.json': '{}',
    'apps/host/tsconfig.json': '{"include":["../worker/src/room.ts"]}',
    'apps/reader/src/a.ts': "import en from '../../worker/messages/en.json';",
    'apps/other/src/a.ts': "import x from '../../worker/src/unrelated';",
  });
  assert.deepEqual(owners('apps/worker/src/room.ts'), ['apps/host']);
  assert.deepEqual(owners('apps/worker/messages/en.json'), [
    'apps/host',
    'apps/reader',
  ]);
});

test('undeclared source is followed through files, aliases and packages', (t) => {
  const owners = graph(t, {
    'scripts/shared.d.ts': 'export const shared: 1;',
    'packages/base/package.json': manifest('base'),
    'packages/base/src/index.ts': 'export type Base = 1;',
    'apps/forms/package.json': manifest('forms', '@tuturuuu/base'),
    'apps/forms/src/schema.ts': "export * from './analytics';",
    'apps/forms/src/analytics.ts':
      "import { a } from '@/answers';\nimport type { Base } from '@tuturuuu/base';",
    'apps/forms/src/answers/index.ts': 'export const a = 1;',
    'apps/forms/src/alone.ts': 'export const alone = 1;',
    'packages/core/package.json': manifest('core'),
    'packages/core/src/results.ts':
      "export * from '../../../apps/forms/src/schema';",
    'apps/meet/package.json': manifest('meet', '@tuturuuu/core'),
    'packages/tested/package.json': manifest('tested'),
    'packages/tested/src/a.test.ts':
      "import '../../../apps/forms/src/schema';\nimport '../../../scripts/shared';",
    'apps/user/package.json': manifest('user', '@tuturuuu/tested'),
  });
  // `user` depends on `tested`, whose tests it never compiles.
  const compiled = ['apps/meet', 'packages/core', 'packages/tested'];
  for (const file of [
    'apps/forms/src/schema.ts',
    'apps/forms/src/analytics.ts',
    'apps/forms/src/answers/index.ts',
    'packages/base/src/index.ts',
  ])
    assert.deepEqual(owners(file), compiled, file);
  assert.deepEqual(owners('apps/forms/src/alone.ts'), []);
  assert.deepEqual(owners('scripts/shared.d.ts'), ['packages/tested']);
});

test('compiled source of an undeclared workspace is part of the type-check key', () => {
  const workspaces = readWorkspaces(ROOT);
  const byName = new Map(workspaces.map((entry) => [entry.name, entry]));
  for (const { workspace, dependencies } of workspaces) {
    const seen = new Set(dependencies);
    for (const name of seen)
      for (const next of byName.get(name)?.dependencies ?? []) seen.add(next);
    const declared = new Set([...seen].map((n) => byName.get(n)?.workspace));
    for (const { owner, source } of configEdges(ROOT, workspaces)) {
      if (owner !== workspace || declared.has(source)) continue;
      const config = path.join(ROOT, owner, 'turbo.json');
      const inputs = fs.existsSync(config)
        ? JSON.parse(fs.readFileSync(config, 'utf8')).tasks['type-check']
            ?.inputs
        : [];
      assert.ok(
        inputs?.some((i) => i.startsWith(`$TURBO_ROOT$/${source}/`)),
        `${owner}/turbo.json must list ${source} in its type-check inputs`
      );
    }
  }
});

test('JSON, JavaScript and shared compiler changes select type-checks', () => {
  const workspaces = [
    { workspace: 'packages/utils', name: 'utils', dependencies: [] },
    { workspace: 'apps/web', name: 'web', dependencies: ['utils'] },
    { workspace: 'apps/solo', name: 'solo', dependencies: [] },
  ];
  const typed = (file, extra) =>
    planChecks([{ status: 'M', file }], {
      exists: () => false,
      readSource: () => '',
      workflowScanningTests: () => [],
      pinningTests: () => [],
      hasVitest: () => false,
      readMeetDurableRoomTests: () => [],
      guidanceAffected: () => false,
      workspaces,
      ...extra,
    })
      .steps.filter((entry) => entry.typeCheck)
      .map((entry) => entry.typeCheck.workspace);
  const all = ['apps/solo', 'apps/web', 'packages/utils'];
  for (const file of ['policy.json', 'legacy.js'])
    assert.deepEqual(typed(`packages/utils/src/${file}`), [
      'apps/web',
      'packages/utils',
    ]);
  for (const file of [
    'tsconfig.json',
    'turbo.json',
    'bun.lock',
    'patches/a@1.0.0.patch',
  ])
    assert.deepEqual(typed(file), all);
  const turbo = { affectedWorkspaces: ['apps/web'] };
  assert.deepEqual(typed('bun.lock', turbo), ['apps/web']);
  assert.deepEqual(typed('turbo.json', turbo), all);
  assert.deepEqual(
    typed('apps/solo/a.ts', { sourceOwners: ['packages/utils'] }),
    ['apps/solo', 'packages/utils']
  );
});
