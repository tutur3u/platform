const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const root = path.join(__dirname, '../..');
const app = 'apps/easy-learning-center-react-native';
const source = 'a'.repeat(40);
const main = 'b'.repeat(40);
const train = () =>
  import('../../apps/easy-learning-center-react-native/distribution/train.mjs');

const lock = () => ({
  workspaces: {
    [app]: { name: 'easy', dependencies: { shared: 'workspace:*' } },
    'packages/shared': { name: 'shared', dependencies: { widget: '1' } },
  },
  packages: {
    shared: ['shared@workspace:packages/shared'],
    widget: ['widget@1'],
  },
});

// A small Git: each ref maps a path to its content, and trees are read by ID.
function repository(files, { status = 'ahead', names, lockAtMain } = {}) {
  const trees = new Map();
  const ids = new Map();
  const id = (value) => {
    if (!ids.has(value))
      ids.set(value, (ids.size + 1).toString(16).padStart(40, '0'));
    return ids.get(value);
  };
  const store = (content, ref) => {
    const groups = new Map();
    for (const [name, value] of Object.entries(content)) {
      const [first, ...rest] = name.split('/');
      if (!rest.length) groups.set(first, value);
      else
        groups.set(first, {
          ...groups.get(first),
          [rest.join('/')]: value,
        });
    }
    const tree = [...groups].map(([name, value]) => ({
      path: name,
      sha: typeof value === 'string' ? id('blob ' + value) : store(value),
    }));
    const key = ref ?? id(JSON.stringify(tree));
    trees.set(key, tree);
    return key;
  };
  store(files.source, source);
  store(files.main, main);
  const compare = {
    status,
    base_commit: { sha: source },
    merge_base_commit: { sha: source },
    ahead_by: 1,
    behind_by: 0,
    total_commits: 1,
  };
  const changed =
    names ??
    [...new Set([...Object.keys(files.source), ...Object.keys(files.main)])]
      .filter((name) => files.source[name] !== files.main[name])
      .map((filename) => ({ filename, status: 'modified' }));
  return {
    gh: () => ({ ...compare, commits: [] }),
    read(url) {
      if (url.startsWith('compare/')) return { ...compare, files: changed };
      const tree = trees.get(url.replace('git/trees/', ''));
      assert.ok(tree, 'Unknown tree');
      return { truncated: false, tree };
    },
    readLock: (ref) => (ref === main && lockAtMain ? lockAtMain : lock()),
  };
}

async function files() {
  const { signingFiles } = await train();
  return Object.fromEntries(
    [
      ...signingFiles.map((name) =>
        name.includes('actions/') ? name + '/action.yml' : name
      ),
      app + '/index.ts',
      'packages/shared/index.ts',
      'apps/desktop/index.ts',
      'bun.lock',
    ].map((name) => [name, 'before'])
  );
}

async function check(change, options) {
  const { requireSameSigningInputs } = await train();
  const before = await files();
  requireSameSigningInputs(
    source,
    main,
    repository({ source: before, main: { ...before, ...change } }, options)
  );
}

test('a file-only build crosses main commits that leave its inputs alone', async () => {
  await check({ 'apps/desktop/index.ts': 'after' });
  await check({ 'apps/desktop/index.ts': 'after', 'bun.lock': 'after' });
});

test('a file-only build at current main needs no comparison', async () => {
  const { requireSameSigningInputs } = await train();
  const unused = () => assert.fail('No comparison expected');
  requireSameSigningInputs(source, source, {
    gh: unused,
    read: unused,
    readLock: unused,
  });
});

test('EASY, shared package and locked dependency changes refuse', async () => {
  for (const name of [
    app + '/index.ts',
    app + '/distribution/admit.mjs',
    'packages/shared/index.ts',
  ])
    await assert.rejects(check({ [name]: 'after' }), /EASY inputs changed/u);
  const lockAtMain = lock();
  lockAtMain.packages.widget = ['widget@2'];
  await assert.rejects(
    check({ 'bun.lock': 'after' }, { lockAtMain }),
    /EASY inputs changed/u
  );
});

test('every signing file refuses when it changes', async () => {
  const { signingFiles } = await train();
  for (const name of signingFiles) {
    const file = name.includes('actions/') ? name + '/action.yml' : name;
    await assert.rejects(
      check({ [file]: 'after' }),
      /EASY signing files changed/u,
      name
    );
  }
});

test('an unclear comparison refuses', async () => {
  const change = { 'apps/desktop/index.ts': 'after' };
  await assert.rejects(check(change, { status: 'diverged' }));
  await assert.rejects(check(change, { names: null, status: 'behind' }));
  await assert.rejects(check(change, { names: [{}] }));
  const incomplete = /Incomplete EASY comparison/u;
  await assert.rejects(check(change, { names: 'truncated' }), incomplete);
  const names = Array.from({ length: 301 }, (_, index) => ({
    filename: 'apps/desktop/' + index,
    status: 'modified',
  }));
  await assert.rejects(check(change, { names }), incomplete);
  // GitHub returns at most 300, so a full list is checked against the trees.
  await check(change, { names: names.slice(1) });
  await assert.rejects(
    check({ [app + '/index.ts']: 'after' }, { names: names.slice(1) }),
    /EASY inputs changed/u
  );
  await assert.rejects(check(change, { lockAtMain: { workspaces: {} } }));
  const { requireSameSigningInputs } = await train();
  const before = await files();
  const readable = repository({
    source: before,
    main: { ...before, ...change },
  });
  const refuse = (override) =>
    assert.throws(() =>
      requireSameSigningInputs(source, main, { ...readable, ...override })
    );
  refuse({
    read(url) {
      const value = readable.read(url);
      return url.startsWith('git/trees/')
        ? { ...value, truncated: true }
        : value;
    },
  });
  refuse({
    read(url) {
      if (url.startsWith('git/trees/')) throw new Error('unavailable');
      return readable.read(url);
    },
  });
  assert.throws(() => requireSameSigningInputs('main', main, readable));
});

test('the signing list covers every shared script and action EASY runs', async () => {
  const { signingFiles } = await train();
  for (const name of [
    '.node-version',
    '.npmrc',
    'bunfig.toml',
    'package.json',
    'scripts/ci/vitest-release-inputs.mjs',
    'scripts/install-git-hooks.js',
  ])
    assert.ok(signingFiles.includes(name), 'Missing signing file ' + name);
  const workflow = fs.readFileSync(
    path.join(root, '.github/workflows/easy-parent-app-build.yaml'),
    'utf8'
  );
  // The Bun setup runs this action only for a Turbo cache, which EASY has not.
  const unused = '.github/actions/setup-turbo-fallback-cache';
  assert.ok(!workflow.includes('turbo-cache-family'));
  const directory = path.join(root, app, 'distribution');
  const text = [
    workflow,
    ...signingFiles
      .filter((name) => name.startsWith('.github/actions/'))
      .map((name) =>
        fs.readFileSync(path.join(root, name, 'action.yml'), 'utf8')
      ),
    ...fs
      .readdirSync(directory)
      .map((name) => fs.readFileSync(path.join(directory, name), 'utf8')),
  ].join('\n');
  const used = [
    ...text.matchAll(/scripts\/ci\/[\w.-]+\.(?:mjs|ts|sh|js)\b/gu),
    ...text.matchAll(/\.github\/actions\/[\w-]+/gu),
  ].map(([name]) => name);
  assert.ok(used.includes('scripts/ci/setup-bun-with-backoff.sh'));
  for (const name of used.filter((name) => name !== unused))
    assert.ok(signingFiles.includes(name), 'Missing signing file ' + name);
});

test('the file-only branch of the CLI uses the comparison', () => {
  const admit = fs.readFileSync(
    path.join(root, app, 'distribution/admit.mjs'),
    'utf8'
  );
  assert.match(
    admit,
    /admitWorkflowRelease\(\{\s*appDir,\s*requireExplicitSource: true,\s*\}\);\s*requireSameSigningInputs\(source, mainHead, \{/u
  );
});
