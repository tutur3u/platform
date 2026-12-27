import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { devChanged, green, published, schedule } from './npm-hourly.mjs';
import workspaces from './package-release-workspaces.js';

const sha = 'a'.repeat(40);
const other = 'b'.repeat(40);

test('catalog covers every stable publisher and each remains manual', () => {
  const root = process.cwd();
  const packages = workspaces.getPublishableWorkspacePackages(root);
  assert.equal(packages.size, 16);
  const files = workspaces.getReleaseWorkflowFiles(root);
  assert.deepEqual(
    [...packages.values()].map((p) => p.workflowName).sort(),
    files
  );
  for (const file of [...files, 'release-sdk-dev.yaml']) {
    const yaml = readFileSync(`.github/workflows/${file}`, 'utf8');
    assert.match(yaml, /^  workflow_dispatch:/m);
    assert.doesNotMatch(yaml, /^  (push|schedule):/m);
    assert.match(yaml, /inputs.source_sha [!=]= github.sha/);
  }
});

test('stale, missing, failed and skipped CI never admits a release', () => {
  assert.equal(
    green(sha, () => ({ sha: other })),
    false
  );
  for (const runs of [
    [],
    [{ head_sha: sha, status: 'completed', conclusion: 'failure' }],
    [{ head_sha: other, status: 'completed', conclusion: 'success' }],
    [{ head_sha: sha, status: 'completed', conclusion: 'success' }],
  ]) {
    assert.equal(
      green(sha, () => ({ sha, workflow_runs: runs, jobs: [] })),
      false
    );
  }
});

test('only a registry miss means unpublished', async () => {
  const lookup = (status, body) =>
    published('@scope/package', '1.2.3', async () =>
      Response.json(body, { status })
    );
  assert.equal(await lookup(404, { error: 'Not found' }), false);
  assert.equal(
    await lookup(200, { name: '@scope/package', version: '1.2.3' }),
    true
  );
  for (const status of [200, 403, 404, 429, 500]) {
    await assert.rejects(lookup(status, {}));
  }
});

function fixture() {
  const sent = [];
  const packages = new Map(
    ['dep', 'consumer', 'independent', 'tuturuuu'].map((name) => [
      name,
      { name, version: '1.0.0', workflowName: `release-${name}-package.yaml` },
    ])
  );
  const options = {
    sha,
    packages,
    dependencies: ({ name }) =>
      name === 'consumer' ? [{ packageName: 'dep' }] : [],
    exists: async (name) => name === 'tuturuuu',
    api(path, ...args) {
      if (path.endsWith('.yaml')) return { state: 'active' };
      if (path === 'commits/main') return { sha };
      if (path.includes('status=success'))
        return { workflow_runs: [{ head_sha: sha }] };
      if (path.endsWith('/dispatches')) {
        assert.deepEqual(args, [
          '-f',
          'ref=main',
          '-f',
          `inputs[source_sha]=${sha}`,
        ]);
        sent.push(path.split('/')[2]);
        return;
      }
      return { workflow_runs: [] };
    },
  };
  return { sent, options };
}

test('only missing versions with published prerequisites advance each hour', async () => {
  const { sent, options } = fixture();
  await schedule(options);
  assert.deepEqual(sent, [
    'release-dep-package.yaml',
    'release-independent-package.yaml',
  ]);
  sent.length = 0;
  await schedule({ ...options, exists: async (name) => name !== 'consumer' });
  assert.deepEqual(sent, ['release-consumer-package.yaml']);
});

test('failed dependency lookup leaves unrelated publishers eligible', async () => {
  const { sent, options } = fixture();
  options.exists = async (name) => {
    if (name === 'dep') throw new Error('offline');
    return name === 'tuturuuu';
  };
  await assert.rejects(schedule(options), AggregateError);
  assert.deepEqual(sent, ['release-independent-package.yaml']);
});

test('active publishers are skipped and a moving main blocks dispatch', async () => {
  const { sent, options } = fixture();
  const { api } = options;
  options.api = (path, ...args) =>
    path.includes('release-dep-package.yaml/runs')
      ? { workflow_runs: [{ status: 'queued' }] }
      : path === 'commits/main'
        ? { sha: other }
        : api(path, ...args);
  await assert.rejects(schedule(options), AggregateError);
  assert.deepEqual(sent, []);
});

test('SDK dev compares SDK and qualification inputs across successful releases', () => {
  const api = (path) => {
    if (path.startsWith('actions/'))
      return { workflow_runs: [{ head_sha: other }] };
    if (path.startsWith('git/commits/'))
      return { tree: { sha: path.split('/').pop() } };
    return {
      truncated: false,
      tree: ['packages', 'scripts', 'ci', 'sdk', 'sdk-dev-pack.js'].map(
        (name) => ({
          path: name,
          sha: name,
        })
      ),
    };
  };
  assert.equal(devChanged(sha, api), false);
  assert.equal(
    devChanged(sha, (path) => {
      const result = api(path);
      if (path === `git/trees/${sha}`) result.tree[0].sha = 'updated';
      if (path === 'git/trees/updated') result.tree[3].sha = 'updated-sdk';
      return result;
    }),
    true
  );
});

test('all four executed push checks admit the selected main commit', () => {
  const success = (name, step) => ({
    name,
    conclusion: 'success',
    status: 'completed',
    steps: step ? [{ name: step, conclusion: 'success' }] : [],
  });
  const jobs = [
    success('Secret scan'),
    success('Type Check', 'Run type check'),
    success('Oxlint Lint Check'),
    success('Oxfmt Format Check'),
    success('Run tests and collect coverage'),
    success('Root script tests (24)', 'Run complete root script suite'),
    ...[0, 1, 2, 3].map((n) => success(`Unit test shard (${n})`)),
  ];
  const workflow_runs = [{ ...success('Check'), id: 1, head_sha: sha }];
  const api = () => ({ sha, workflow_runs, jobs });
  assert.equal(green(sha, api), true);
  jobs.pop();
  assert.equal(green(sha, api), false);
});

test('npm version misses dispatch both scoped and unscoped packages', async () => {
  const { options, sent } = fixture();
  options.packages = new Map([
    [
      'tuturuuu',
      { version: '1.2.3', workflowName: 'release-sdk-package.yaml' },
    ],
    [
      '@tuturuuu/utils',
      { version: '1.2.3', workflowName: 'release-utils-package.yaml' },
    ],
  ]);
  options.exists = (name, version) =>
    published(name, version, async (url) => {
      assert.equal(
        decodeURIComponent(url),
        `https://registry.npmjs.org/${name}/1.2.3`
      );
      return Response.json('version not found: 1.2.3', { status: 404 });
    });
  await schedule(options);
  assert.deepEqual(sent, [
    'release-sdk-package.yaml',
    'release-utils-package.yaml',
  ]);
  for (const body of ['version not found: 1.2.4', { error: 'offline' }, null]) {
    await assert.rejects(
      published('tuturuuu', '1.2.3', async () =>
        Response.json(body, { status: 404 })
      )
    );
  }
});

test('disabled workflows and exhausted retries leave other packages eligible', async () => {
  const { options, sent } = fixture();
  const { api } = options;
  const summary = [];
  options.summary = (line) => summary.push(line);
  const failure = { head_sha: sha, status: 'completed', conclusion: 'failure' };
  const runs = [{ ...failure, head_sha: other }, failure];
  options.api = (path, ...args) => {
    if (path.endsWith('release-sdk-dev.yaml'))
      return { state: 'disabled_manually' };
    if (path.includes('release-dep-package.yaml/runs'))
      return { workflow_runs: runs };
    return api(path, ...args);
  };
  await schedule(options);
  assert.ok(sent.includes('release-dep-package.yaml'));
  sent.length = 0;
  runs.push(failure);
  await schedule(options);
  assert.deepEqual(sent, ['release-independent-package.yaml']);
  assert.equal(summary.length, 1);
  assert.match(summary[0], /dep@1\.0\.0/);
});
