const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { runTurboTypeCheck, typeCheckState } = require('./turbo-type-check.js');
const { sourceGraph } = require('./source-edges.js');
const { readWorkspaces } = require('./workspaces.js');
const { localBinary, localRun } = require('../turbo-local.js');

const ROOT = path.resolve(__dirname, '../..');
const TSC = path.join(ROOT, 'node_modules/.bin/tsc');
const step = (workspace) => ({ typeCheck: { workspace } });

// The shape of 932d8fd9bd: `core` compiles alone because its own globals.d.ts
// declares the build constants, but `admin` compiles core's source without
// that file. `types` is published from an unbuilt dist, as on a fresh checkout.
function repository(t, { buildable = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'turbo-type-check-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (file, value) => {
    const target = path.join(root, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(
      target,
      typeof value === 'string' ? value : JSON.stringify(value)
    );
  };
  const compilerOptions = {
    strict: true,
    target: 'ES2022',
    module: 'ESNext',
    moduleResolution: 'bundler',
    skipLibCheck: true,
    types: [],
  };
  write('package.json', {
    name: 'fixture',
    private: true,
    packageManager: 'bun@1.4.4',
    workspaces: ['apps/*', 'packages/*'],
  });
  write('turbo.json', {
    tasks: {
      build: { dependsOn: ['^build'], outputs: ['dist/**'] },
      'type-check': { dependsOn: ['^build', '^type-check'] },
    },
  });
  write('.gitignore', 'node_modules\ndist\n.turbo\n*.tsbuildinfo\n');
  write('packages/types/package.json', {
    name: '@fixture/types',
    version: '0.0.0',
    types: './dist/index.d.ts',
    scripts: { build: `"${TSC}" -p tsconfig.json` },
  });
  write(
    'packages/types/index.ts',
    buildable ? 'export type Id = string;\n' : 'export const id: Id = 1;\n'
  );
  write('packages/types/tsconfig.json', {
    compilerOptions: {
      ...compilerOptions,
      declaration: true,
      noEmitOnError: true,
      outDir: 'dist',
    },
    files: ['index.ts'],
  });
  write('packages/core/package.json', {
    name: '@fixture/core',
    version: '0.0.0',
    dependencies: { '@fixture/types': '0.0.0' },
    scripts: { 'type-check': `"${TSC}" --noEmit -p tsconfig.json` },
  });
  write('packages/core/stack.ts', 'export const ready = true;\n');
  write(
    'packages/core/globals.d.ts',
    'declare const __STACK__: string[];\ndeclare const __LIVE__: string[];\n'
  );
  write('packages/core/tsconfig.json', {
    compilerOptions,
    files: ['stack.ts', 'globals.d.ts'],
  });
  write('apps/admin/package.json', {
    name: '@fixture/admin',
    version: '0.0.0',
    dependencies: { '@fixture/core': '0.0.0', '@fixture/types': '0.0.0' },
    scripts: { 'type-check': `"${TSC}" --noEmit -p tsconfig.json` },
  });
  write(
    'apps/admin/page.ts',
    "import type { Id } from '@fixture/types';\nimport * as core from '../../packages/core/stack';\nexport const page: [Id, typeof core] = ['admin', core];\n"
  );
  write('apps/admin/tsconfig.json', { compilerOptions, files: ['page.ts'] });
  fs.mkdirSync(path.join(root, 'node_modules/@fixture'), { recursive: true });
  for (const [name, target] of [
    ['types', 'packages/types'],
    ['core', 'packages/core'],
    ['admin', 'apps/admin'],
  ])
    fs.symlinkSync(
      path.join(root, target),
      path.join(root, 'node_modules/@fixture', name)
    );
  write('bun.lock', {
    lockfileVersion: 1,
    workspaces: {
      '': { name: 'fixture' },
      'apps/admin': {
        name: '@fixture/admin',
        version: '0.0.0',
        dependencies: { '@fixture/core': '0.0.0', '@fixture/types': '0.0.0' },
      },
      'packages/core': {
        name: '@fixture/core',
        version: '0.0.0',
        dependencies: { '@fixture/types': '0.0.0' },
      },
      'packages/types': { name: '@fixture/types', version: '0.0.0' },
    },
    packages: {
      '@fixture/admin': ['@fixture/admin@workspace:apps/admin'],
      '@fixture/core': ['@fixture/core@workspace:packages/core'],
      '@fixture/types': ['@fixture/types@workspace:packages/types'],
    },
  });
  execFileSync('git', ['init', '-q'], { cwd: root });

  const runs = [];
  const context = {
    root,
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      TURBO_CACHE_DIR: path.join(root, '.turbo/cache'),
    },
    turbo: (args, env) => {
      const run = localRun(args, env);
      return { command: localBinary(), args: run.args, env: run.env };
    },
    spawn: (command, args, options) => {
      runs.push([command, ...args]);
      return spawnSync(command, args, options);
    },
  };
  return { root, write, context, runs };
}

const BROKEN = [
  "export const stack = typeof __STACK__ === 'undefined' ? [] : __STACK__;",
  "export const live = typeof __LIVE__ === 'undefined' ? [] : __LIVE__;",
  '',
].join('\n');

test('an error that only a dependent sees fails, although declarations start unbuilt', (t) => {
  const { root, write, context } = repository(t);
  const steps = [step('apps/admin'), step('packages/core')];
  const clean = runTurboTypeCheck(steps, context);
  assert.equal(clean.status, 'pass', clean.output);
  assert.ok(fs.existsSync(path.join(root, 'packages/types/dist/index.d.ts')));

  fs.rmSync(path.join(root, 'packages/types/dist'), { recursive: true });
  write('packages/core/stack.ts', BROKEN);
  const broken = runTurboTypeCheck(steps, context);
  assert.equal(broken.status, 'fail');
  assert.equal(broken.detail, 'failed: @fixture/admin#type-check');
  assert.equal(broken.output.match(/error TS2304/g)?.length, 4);
  assert.equal(broken.output.match(/__STACK__/g)?.length, 2);
  assert.equal(broken.output.match(/__LIVE__/g)?.length, 2);
});

test('declarations that cannot be built fail the check and name the package', (t) => {
  const { context } = repository(t, { buildable: false });
  const result = runTurboTypeCheck([step('apps/admin')], context);
  assert.equal(result.status, 'fail');
  assert.match(result.detail, /could not build @fixture\/types#build/);
  assert.match(result.detail, /dependents are not verified/);
});

test('a declaration left by a deleted source does not satisfy its importers', (t) => {
  const { root, write, context } = repository(t);
  const prune = path.join(ROOT, 'scripts/prune-dist.js');
  write('packages/types/package.json', {
    name: '@fixture/types',
    version: '0.0.0',
    exports: { '.': './dist/index.d.ts', './*': './dist/*.d.ts' },
    scripts: { build: `node "${prune}" && "${TSC}" -p tsconfig.json` },
  });
  write('packages/types/src/index.ts', 'export type Id = string;\n');
  write('packages/types/src/gone.ts', 'export type Gone = string;\n');
  write('packages/types/tsconfig.json', {
    compilerOptions: {
      target: 'ES2022',
      module: 'ESNext',
      moduleResolution: 'bundler',
      types: [],
      declaration: true,
      rootDir: 'src',
      outDir: 'dist',
    },
    include: ['src'],
  });
  write(
    'apps/admin/page.ts',
    "import type { Gone } from '@fixture/types/gone';\nexport const page: Gone = 'admin';\n"
  );
  const steps = [step('apps/admin')];
  const orphan = path.join(root, 'packages/types/dist/gone.d.ts');
  assert.equal(runTurboTypeCheck(steps, context).status, 'pass');
  assert.match(fs.readFileSync(orphan, 'utf8'), /\bGone\b/);

  fs.rmSync(path.join(root, 'packages/types/src/gone.ts'));
  // The first run builds and the second restores that build over the orphan.
  for (const _ of [1, 2]) {
    const result = runTurboTypeCheck(steps, context);
    assert.equal(result.status, 'fail');
    assert.match(result.output, /TS2307/);
    // An exclusive create fails with EEXIST if the run left the orphan.
    fs.writeFileSync(orphan, 'export type Gone = string;\n', { flag: 'wx' });
  }
});

test('a retry after a failed build never replays a pass made against old declarations', (t) => {
  const { root, write, context } = repository(t);
  const marker = `${root}.fail-build`;
  t.after(() => fs.rmSync(marker, { force: true }));
  // The build fails while the marker exists. The marker is outside its inputs.
  write('packages/types/package.json', {
    name: '@fixture/types',
    version: '0.0.0',
    types: './dist/index.d.ts',
    scripts: {
      build: `node -e "process.exit(require('fs').existsSync('${marker}') ? 1 : 0)" && "${TSC}" -p tsconfig.json`,
    },
  });
  const steps = [step('apps/admin')];
  assert.equal(runTurboTypeCheck(steps, context).status, 'pass');

  // Id becomes a number, so admin's ['admin', core] no longer type-checks.
  write('packages/types/index.ts', 'export type Id = number;\n');
  fs.writeFileSync(marker, '');
  assert.equal(runTurboTypeCheck(steps, context).status, 'fail');

  fs.rmSync(marker);
  const retry = runTurboTypeCheck(steps, context);
  assert.equal(retry.status, 'fail', retry.output);
  assert.match(retry.detail, /@fixture\/admin#type-check/);
});

test('package builds emit every output and type-checks emit none', () => {
  let builds = 0;
  for (const name of fs.readdirSync(path.join(ROOT, 'packages'))) {
    const file = path.join(ROOT, 'packages', name, 'package.json');
    if (!fs.existsSync(file)) continue;
    const { scripts = {} } = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!/\btsc\b/.test(scripts.build ?? '')) continue;
    builds += 1;
    // With build info but no dist, an incremental tsc emits nothing and passes.
    assert.match(scripts.build, /prune-dist\.js && tsc .*--incremental false$/);
    const project = /\S+\.json/.exec(scripts.build)[0];
    if (scripts['type-check'].split(' ').includes(project))
      assert.match(scripts['type-check'], /--noEmit\b.*--incremental false$/);
  }
  assert.ok(builds >= 6);
});

test('cached results replay without admission, and a changed dependency runs again', (t) => {
  const { root, write, context, runs } = repository(t);
  context.ttr = ['env', 'ADMITTED=1'];
  const steps = [step('apps/admin')];
  assert.equal(runTurboTypeCheck(steps, context).status, 'pass');
  assert.equal(runs.at(-1)[0], 'env');

  const replay = runTurboTypeCheck(steps, context);
  assert.equal(replay.status, 'pass');
  assert.notEqual(runs.at(-1)[0], 'env');
  assert.match(replay.detail, /(\d+) of \1 tasks cached/);

  write('packages/core/stack.ts', 'export const ready = false;\n');
  // Errors saved while declarations were missing must not be repeated.
  const saved = ['tsconfig.tsbuildinfo', 'dist/tsconfig.tsbuildinfo'];
  for (const file of saved) write(`apps/admin/${file}`, '{}');
  assert.equal(runTurboTypeCheck(steps, context).status, 'pass');
  for (const file of saved)
    assert.equal(fs.existsSync(path.join(root, 'apps/admin', file)), false);
  assert.equal(runs.at(-1)[0], 'env');
});

test('a cached pass whose key misses a compiled change is checked again', (t) => {
  const { root, write, context, runs } = repository(t);
  // `admin` still compiles core's source, but no longer declares it.
  write('apps/admin/package.json', {
    name: '@fixture/admin',
    version: '0.0.0',
    dependencies: { '@fixture/types': '0.0.0' },
    scripts: { 'type-check': `"${TSC}" --noEmit -p tsconfig.json` },
  });
  const steps = [step('apps/admin')];
  assert.equal(runTurboTypeCheck(steps, context).status, 'pass');
  write('packages/core/stack.ts', BROKEN);
  context.sources = {
    changed: ['packages/core/stack.ts'],
    affected: sourceGraph({
      root,
      workspaces: readWorkspaces(root),
      git: (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }),
    }),
  };
  const result = runTurboTypeCheck(steps, context);
  assert.equal(result.status, 'fail');
  assert.equal(result.output.match(/error TS2304/g).length, 4);
  assert.equal(
    runTurboTypeCheck(steps, { ...context, typeCheck: { host: 'small' } })
      .status,
    'unchecked'
  );
  write('packages/core/stack.ts', 'export const ready = 2;\n');
  const passed = runTurboTypeCheck(steps, context);
  assert.equal(passed.status, 'pass');
  assert.match(passed.detail, /1 checked again without the cache/);
  // A change that the key covers replays.
  context.sources.changed = ['apps/admin/page.ts'];
  const before = runs.length;
  assert.equal(runTurboTypeCheck(steps, context).status, 'pass');
  assert.equal(runs.length, before + 2);
});

test('a commit checks only with warm prerequisites, and a restricted host never starts work', (t) => {
  const { write, context, runs } = repository(t);
  const steps = [step('apps/admin')];
  context.typeCheck = { warmOnly: true };
  const cold = runTurboTypeCheck(steps, context);
  assert.deepEqual([cold.status, cold.reason], ['unchecked', 'cold']);
  assert.equal(runs.length, 1);

  context.typeCheck = {};
  assert.equal(runTurboTypeCheck(steps, context).status, 'pass');
  write('apps/admin/page.ts', "export const page: number = 'not a number';\n");
  context.typeCheck = { warmOnly: true };
  const warm = runTurboTypeCheck(steps, context);
  assert.equal(warm.status, 'fail');
  assert.match(warm.output, /TS2322/);

  runs.length = 0;
  context.typeCheck = { warmOnly: true, host: 'slots are busy' };
  assert.equal(runTurboTypeCheck(steps, context).reason, 'host');
  assert.equal(runs.length, 0);
  // Planning uses the hook's time too.
  context.typeCheck = { timeoutMs: 1_000, startedAt: Date.now() - 5_000 };
  const late = runTurboTypeCheck(steps, context);
  assert.deepEqual([late.status, late.reason], ['unchecked', 'timeout']);
  assert.equal(runs.length, 1);

  runs.length = 0;
  context.typeCheck = { host: 'hub' };
  const hub = runTurboTypeCheck(steps, context);
  assert.deepEqual([hub.status, hub.reason], ['unchecked', 'host']);
  assert.equal(runs.length, 1);
});

test('an incomplete or unreadable Turbo run never passes', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'turbo-type-check-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'apps/web'), { recursive: true });
  fs.writeFileSync(
    path.join(root, 'apps/web/package.json'),
    JSON.stringify({ scripts: { 'type-check': 'tsc' } })
  );
  const tasks = (directory) =>
    JSON.stringify({ tasks: [{ task: 'type-check', directory }] });
  // What Turbo writes with --summarize. `null` stands for a missing file.
  const summary = (entries) => {
    const file = path.join(root, 'summary.json');
    fs.rmSync(file, { force: true });
    if (entries) fs.writeFileSync(file, JSON.stringify({ tasks: entries }));
    return { status: 0, stdout: `Summary:    ${file}` };
  };
  const done = (task, exitCode = 0) => ({
    task,
    directory: 'apps/web',
    cache: { status: 'MISS' },
    execution: { exitCode },
  });
  const result = (dry, run, typeCheck) =>
    runTurboTypeCheck([step('apps/web')], {
      root,
      typeCheck,
      turbo: (args) => ({ command: 'turbo', args, env: {} }),
      spawn: (_command, args) => (args.includes('--dry=json') ? dry : run()),
    });
  const planned = { status: 0, stdout: tasks('apps/web') };
  const passed = () => summary([done('type-check')]);
  assert.equal(result(planned, passed).status, 'pass');
  for (const [dry, run] of [
    [{ status: 1, stderr: 'bad config' }, passed],
    [{ status: 0, stdout: 'not json' }, passed],
    [{ status: 0, stdout: tasks('apps/other') }, passed],
    [planned, () => ({ status: 0, stdout: '' })],
    [planned, () => summary(null)],
    [planned, () => summary([])],
    // One finished task, but not the requested one.
    [planned, () => summary([done('build')])],
    [planned, () => summary([done('type-check', 2)])],
    [planned, () => ({ ...passed(), status: 1 })],
    [planned, () => ({ status: null, error: new Error('ENOENT') })],
  ])
    assert.equal(result(dry, run).status, 'fail', String(run));
  const late = result(
    planned,
    () => ({
      status: null,
      error: Object.assign(new Error(), { code: 'ETIMEDOUT' }),
    }),
    { timeoutMs: 30_000 }
  );
  assert.deepEqual([late.status, late.reason], ['unchecked', 'timeout']);
});

test('TypeScript without a type-check script is not a pass', (t) => {
  const { write, context } = repository(t);
  write('packages/bare/package.json', { name: '@fixture/bare' });
  write('packages/bare/src/index.ts', 'export const bare: number = 1;\n');
  for (const steps of [
    [step('packages/bare')],
    [step('packages/bare'), step('packages/core')],
  ]) {
    const result = runTurboTypeCheck(steps, context);
    assert.deepEqual(
      [result.status, result.reason],
      ['unchecked', 'no-script']
    );
    assert.match(result.detail, /packages\/bare/);
  }
});

test('every TypeScript workspace has a type-check or a listed reason', () => {
  for (const { workspace } of readWorkspaces(ROOT))
    if (workspace !== 'apps/mobile')
      assert.notEqual(typeCheckState(ROOT, workspace), 'missing', workspace);
});
