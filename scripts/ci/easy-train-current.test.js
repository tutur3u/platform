const assert = require('node:assert/strict');
const { test } = require('node:test');

const app = 'apps/easy-learning-center-react-native';
const source = 'a'.repeat(40);
const main = 'b'.repeat(40);
const train = () =>
  import('../../apps/easy-learning-center-react-native/distribution/train.mjs');

function fixture(filename = 'apps/desktop/index.ts') {
  const comparison = {
    status: 'ahead',
    base_commit: { sha: source },
    merge_base_commit: { sha: source },
    ahead_by: 1,
    behind_by: 0,
    total_commits: 1,
  };
  return {
    internal: true,
    gh(args) {
      assert.equal(
        args[1],
        `repos/tutur3u/platform/compare/${source}...${main}?per_page=1&page=2`
      );
      return { ...comparison, commits: [] };
    },
    read(path) {
      assert.equal(path, `compare/${source}...${main}?per_page=1`);
      return { ...comparison, files: [{ filename, status: 'modified' }] };
    },
    readLock() {
      return {
        workspaces: {
          [app]: { name: 'easy', dependencies: { shared: 'workspace:*' } },
          'packages/shared': { name: 'shared', dependencies: { widget: '1' } },
        },
        packages: {
          shared: ['shared@workspace:packages/shared'],
          widget: ['widget@1'],
        },
      };
    },
  };
}

test('only the internal train can cross an unrelated desktop commit', async () => {
  const { current } = await train();
  assert.equal(current(source, main, fixture()), true);
  assert.equal(current(source, main, { internal: false }), false);
  assert.equal(current(source, source, { internal: false }), true);
});

test('EASY and shared package changes stop the train', async () => {
  const { current } = await train();
  for (const file of [app + '/index.ts', 'packages/shared/index.ts'])
    assert.equal(current(source, main, fixture(file)), false);
  const lock = fixture('bun.lock');
  const read = lock.readLock;
  lock.readLock = (ref) => {
    const value = read();
    if (ref === main) value.packages.widget = ['widget@2'];
    return value;
  };
  assert.equal(current(source, main, lock), false);
});

test('a rewritten main or unreadable comparison cannot authorize release', async () => {
  const { current } = await train();
  const options = fixture();
  for (const override of [
    { gh: (args) => ({ ...options.gh(args), status: 'diverged' }) },
    { read: (path) => ({ ...options.read(path), files: undefined }) },
    { read: (path) => ({ ...options.read(path), files: [{}] }) },
    { readLock: () => null },
    {
      read() {
        throw new Error('comparison unavailable');
      },
    },
  ])
    assert.throws(() => current(source, main, { ...options, ...override }));
});
