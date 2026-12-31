const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { extraInputs } = require('./unit-test-extra-inputs');
const {
  allowed,
  never,
  undeclared,
  unitTestDigests,
} = require('./unit-test-inputs');

const toolchain = {
  node: 'v24',
  bun: '1.5.0',
  platform: 'linux',
  arch: 'x64',
  image: 'ubuntu/1',
};

function repository(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'unit-test-inputs-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync(
      'git',
      ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args],
      { cwd, stdio: 'pipe' }
    );
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    fs.writeFileSync(path.join(cwd, file), text);
  };
  const manifest = (name, dependencies = {}, extra = {}) =>
    JSON.stringify({
      name,
      scripts: { test: 'vitest run' },
      dependencies,
      ...extra,
    });
  const commit = (files = {}) => {
    for (const [file, text] of Object.entries(files)) write(file, text);
    git('add', '-A');
    git('commit', '-qm', 'x', '--allow-empty', '--no-verify');
  };
  git('init', '-q');
  commit({
    'package.json': '{}',
    'bun.lock': 'lock',
    'README.md': 'text',
    'patches/one.patch': 'patch',
    'scripts/other.js': '1',
    'packages/a/package.json': manifest('a', { b: 'workspace:*' }),
    'packages/a/src/a.ts': 'a',
    'packages/b/package.json': manifest(
      'b',
      {},
      { peerDependencies: { c: '*' } }
    ),
    'packages/b/src/b.ts': 'b',
    'packages/c/package.json': manifest('c'),
    'packages/c/src/c.ts': 'c',
    'packages/d/package.json': manifest('d'),
    'packages/d/src/d.ts': 'd',
  });
  const state = (only = ['packages/a'], tools = toolchain) =>
    unitTestDigests({ cwd, toolchain: tools, only });
  const digest = (tools) =>
    state(['packages/a'], tools).digests.get('packages/a').digest;
  return { cwd, git, write, commit, state, digest, manifest };
}

test('Meet and the tasks that use the internet can never be allowed', (t) => {
  for (const dir of [
    'apps/coordination',
    'apps/lettin',
    'apps/meet',
    'apps/roadmap',
    'packages/sdk',
  ]) {
    assert.ok(never.includes(dir), dir);
    assert.ok(!allowed.includes(dir), dir);
  }
  const { commit, state, manifest } = repository(t);
  commit({ 'apps/meet/package.json': manifest('meet') });
  const { digests, refused } = state(['apps/meet']);
  assert.equal(digests.size, 0);
  assert.equal(refused.get('apps/meet'), 'Never reusable');
});

test('every allowed workspace has a digest in this checkout', () => {
  const { digests, refused } = unitTestDigests({
    cwd: path.resolve(__dirname, '../..'),
    toolchain,
  });
  assert.deepEqual([...refused], []);
  assert.deepEqual([...digests.keys()], allowed);
});

test('the digest follows declared dependencies of every kind', (t) => {
  const { commit, digest } = repository(t);
  let last = digest();
  const changes = (files, message) => {
    commit(files);
    const next = digest();
    assert.notEqual(next, last, message);
    last = next;
  };
  changes({ 'packages/a/src/a.ts': 'a2' }, 'own file');
  changes({ 'packages/b/src/b.ts': 'b2' }, 'dependency');
  changes({ 'packages/c/src/c.ts': 'c2' }, 'peer of a dependency');
  changes({ 'packages/b/src/new.ts': '' }, 'new file in a dependency');
  changes({ 'bun.lock': 'lock2' }, 'lockfile');
  changes({ 'patches/two.patch': '' }, 'patch');
  changes({ 'scripts/ci/run-test-shard.js': '' }, 'test runner');
  const block = 'scripts/ci/refuse-outside-connections.cjs';
  changes({ [block]: '' }, 'block on outside connections');
  changes({ [block]: '1' }, 'changed block');
  changes({ '.postcssrc': '' }, 'new name in the root');
  changes({ 'packages/e/x.txt': '' }, 'new workspace folder');
  commit({ 'packages/d/src/d.ts': 'd2', 'scripts/other.js': '2' });
  assert.equal(digest(), last, 'unrelated files');
});

test('modes and every tool version count', (t) => {
  const { cwd, commit, digest } = repository(t);
  const first = digest();
  for (const key of Object.keys(toolchain)) {
    assert.notEqual(digest({ ...toolchain, [key]: 'other' }), first, key);
    assert.throws(() => digest({ ...toolchain, [key]: '' }), /toolchain/);
  }
  fs.chmodSync(path.join(cwd, 'packages/b/src/b.ts'), 0o755);
  commit();
  assert.notEqual(digest(), first);
});

test('links and unknown local dependencies get no digest', (t) => {
  const { cwd, commit, state, manifest } = repository(t);
  commit({ 'packages/a/package.json': manifest('a', { x: 'file:../../x' }) });
  assert.match(state().refused.get('packages/a'), /Unknown dependency/);
  commit({ 'packages/a/package.json': manifest('a', { b: '*' }) });
  assert.equal(state().refused.size, 0);
  fs.symlinkSync('../../../README.md', path.join(cwd, 'packages/b/src/link'));
  commit();
  assert.match(state().refused.get('packages/a'), /Link in packages\/b/);
});

const clean = (changes = {}) => ({
  lines: 10,
  blocked: 1,
  unfinished: 0,
  problems: {},
  read: [
    'packages/a/src/a.ts',
    'packages/c/src/c.ts',
    'bun.lock',
    'node_modules/.bun/x/index.js',
    'node_modules/.vitest-cache/own',
    'packages/a/coverage/clover.xml',
  ],
  list: ['.', 'packages', 'packages/b/src', 'packages/a/.turbo'],
  stat: ['patches', 'packages/a'],
  missing: ['.babelrc', 'packages/a/src/none.ts', 'packages/none/x', 'x/y'],
  wrote: ['node_modules/.vitest-cache/own', 'packages/a/coverage/clover.xml'],
  touched: [],
  after: [],
  changed: [],
  links: [],
  outside: [
    'read /usr/lib/x.so',
    'read /home/runner/.bun/bin/bun',
    'missing /home/runner/.npmrc',
    'touched /dev/null',
    'wrote /tmp/x',
    'read /tmp/x',
  ],
  programs: [],
  network: ['opened AF_UNIX SOCK_STREAM', 'socket /var/run/nscd/socket'],
  ...changes,
});

test('a record is accepted only if the digest covers all of it', (t) => {
  const { commit, state } = repository(t);
  const block = 'scripts/ci/refuse-outside-connections.cjs';
  const loaded = { read: [block], stat: ['scripts', 'scripts/ci', block] };
  const before = undeclared(clean(loaded), 'packages/a', state());
  assert.match(before, /^read scripts\/ci/);
  commit({ [block]: '' });
  const known = state();
  const reason = (changes) => undeclared(clean(changes), 'packages/a', known);
  assert.equal(reason(), undefined);
  assert.equal(reason(loaded), undefined);
  for (const [changes, expected] of [
    [{ read: ['packages/d/src/d.ts'] }, 'read packages/d/src/d.ts'],
    [{ read: ['scripts/other.js'] }, 'read scripts/other.js'],
    [{ read: ['README.md'] }, 'read README.md'],
    [{ read: ['packages/a/made-by-another-task'] }, 'read packages/a/made-by'],
    [{ read: ['node_modules/.vitest-cache/other'] }, 'read node_modules/.vi'],
    [{ list: ['scripts'] }, 'list scripts'],
    [{ list: ['packages/d'] }, 'list packages/d'],
    [{ stat: ['scripts/other.js'] }, 'stat scripts/other.js'],
    [{ missing: ['packages/d/none.ts'] }, 'missing packages/d/none.ts'],
    [{ missing: ['scripts/none.js'] }, 'missing scripts/none.js'],
    [{ read: ['.git/HEAD'] }, 'read .git/HEAD'],
    [{ stat: ['.git'] }, 'stat .git'],
    [{ wrote: ['packages/a/src/a.ts'] }, 'changes packages/a/src/a.ts'],
    [{ touched: ['packages/a/log'] }, 'touches packages/a/log'],
    [{ links: ['../x'] }, 'creates link ../x'],
    [{ network: ['127.0.0.1 port 80'] }, 'network: 127.0.0.1 port 80'],
    [{ network: ['opened AF_INET SOCK_DGRAM'] }, 'network: opened AF_INET'],
    [{ network: ['socket /var/run/docker.sock'] }, 'network: socket'],
    [{ outside: ['read /tmp/other'] }, 'read /tmp/other'],
    [{ outside: ['read /home/runner/.npmrc'] }, 'read /home/runner/.npmrc'],
    [{ outside: ['touched /tmp/other'] }, 'touches /tmp/other'],
    [{ problems: { 'unknown call': 1 } }, 'recorder: unknown call'],
    [{ problems: undefined }, 'recorder: no problem list'],
    [{ unfinished: 1 }, 'unfinished calls'],
    [{ read: [] }, 'empty record'],
    [{ missing: undefined }, 'incomplete record: missing'],
  ])
    assert.ok(reason(changes)?.startsWith(expected), expected);
});

test('declared files of other workspaces count, and so do names beside them', (t) => {
  const { git, commit, state, digest } = repository(t);
  t.after(() => delete extraInputs['packages/a']);
  extraInputs['packages/a'] = ['packages/d/src/d.ts'];
  const reason = (changes) =>
    undeclared(
      clean({ read: ['bun.lock'], ...changes }),
      'packages/a',
      state()
    );
  for (const accepted of [
    { read: ['packages/d/src/d.ts'] },
    { stat: ['packages/d/src', 'packages/d', 'packages/d/src/d.ts'] },
    { missing: ['packages/d/src/d', 'packages/d/src/d.js'] },
    { missing: ['packages/d/src/package.json', 'packages/d/tsconfig.json'] },
    { missing: ['packages/d/src/d.ts/tsconfig.json'] },
  ])
    assert.equal(reason(accepted), undefined, JSON.stringify(accepted));
  for (const refused of [
    { read: ['packages/d/package.json'] },
    { list: ['packages/d/src'] },
    { missing: ['packages/d/src/other.ts'] },
    { missing: ['packages/d/none/d.ts'] },
    { missing: ['packages/d/src/d.ts'] },
  ])
    assert.ok(reason(refused), JSON.stringify(refused));

  let last = digest();
  for (const [file, text] of [
    ['packages/d/src/d.ts', 'd2'],
    ['packages/d/src/d.js', ''],
    ['packages/d/src/tsconfig.json', '{}'],
  ]) {
    commit({ [file]: text });
    assert.notEqual(digest(), last, file);
    last = digest();
  }
  commit({ 'packages/d/src/other.ts': '', 'packages/d/src/e/d.ts': '' });
  assert.equal(digest(), last, 'unrelated names');
  git('rm', '-q', 'packages/d/src/d.ts');
  commit();
  assert.match(state().refused.get('packages/a'), /Declared file is missing/);
});
