import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  advances,
  devChanged,
  green,
  lastPublished,
  newestGreen,
  published,
  schedule,
  verifySource,
} from './npm-hourly.mjs';
import { greenJobs, greenShardJobs } from './main-follow-gate-fixture.mjs';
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
    assert.ok(yaml.includes('uses: ./.github/workflows/npm-source.yaml'));
    assert.ok(yaml.includes('publisher: ' + file));
    assert.ok(yaml.includes("needs.verify-source.outputs.ready == 'true'"));
    assert.match(yaml, /needs: (?:\[check-ci, verify-source\]|verify-source)/);
    for (const checkout of yaml.split('uses: actions/checkout@').slice(1)) {
      assert.ok(
        checkout
          .split('\n      - ')[0]
          .includes('ref: ${{ inputs.source_sha || github.sha }}')
      );
    }
  }
});

test('stale, missing, failed and skipped CI never admits a release', () => {
  assert.throws(() => green(sha, () => ({ sha: other })));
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
    history: (file) => (file === 'release-sdk-dev.yaml' ? sha : null),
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

test('active publishers are skipped and a source outside main blocks dispatch', async () => {
  const { sent, options } = fixture();
  const { api } = options;
  options.api = (path, ...args) =>
    path.includes('release-dep-package.yaml/runs')
      ? { workflow_runs: [{ status: 'queued' }] }
      : path === 'commits/main'
        ? { sha: other }
        : path === 'git/commits/' + other
          ? { sha: other, parents: [] }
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
  assert.equal(devChanged(sha, api, other), false);
  assert.equal(
    devChanged(
      sha,
      (path) => {
        const result = api(path);
        if (path === `git/trees/${sha}`) result.tree[0].sha = 'updated';
        if (path === 'git/trees/updated') result.tree[3].sha = 'updated-sdk';
        return result;
      },
      other
    ),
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
    ...greenShardJobs(),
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
  const runs = [
    { ...failure, head_sha: other },
    failure,
    { ...failure, conclusion: 'success' },
  ];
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

test('newest verified first parent wins over a pending tip and merged side branch', () => {
  const side = 'c'.repeat(40);
  const parent = () => ({ sha, parents: [{ sha: other }, { sha: side }] });
  assert.equal(
    newestGreen(sha, parent, (ref) => ref !== sha),
    other
  );
  assert.equal(
    newestGreen(sha, parent, () => true),
    sha
  );
  assert.equal(
    newestGreen(
      sha,
      () => ({ sha, parents: [] }),
      () => false
    ),
    null
  );
  assert.throws(
    () =>
      newestGreen(
        sha,
        () => {
          throw Error('offline');
        },
        () => false
      ),
    /offline/
  );
});

test('publication history ignores skipped publishers and tracks the actual source', () => {
  const api = (path) => {
    if (path.endsWith('jobs?per_page=100'))
      return {
        total_count: 1,
        jobs: [
          {
            name: 'publish-npm',
            conclusion: path.includes('/2/') ? 'skipped' : 'success',
          },
        ],
      };
    return {
      total_count: 2,
      workflow_runs: [2, 1].map((id) => ({
        id,
        status: 'completed',
        event: 'workflow_dispatch',
        head_sha: sha,
        display_title: 'npm source ' + (id === 2 ? sha : other),
      })),
    };
  };
  assert.equal(lastPublished('release-sdk-package.yaml', api), other);
  assert.equal(advances(other, other, api), false);
  for (const status of ['behind', 'identical', 'diverged', 'ahead']) {
    assert.equal(
      advances(other, sha, () => ({
        status,
        merge_base_commit: { sha: other },
        behind_by: 0,
        ahead_by: 1,
      })),
      status === 'ahead'
    );
  }
});

test('two newer commits between selection and verification preserve a green main source exactly once', async () => {
  const { options, sent } = fixture();
  const original = options.api;
  const third = 'c'.repeat(40);
  let head = sha;
  let jobs = greenJobs();
  let newer = false;
  let parents = [{ sha }];
  const api = (path, ...args) => {
    if (path === 'commits/main') return { sha: head };
    if (path === 'git/commits/' + third)
      return { sha: third, parents: [{ sha: other }] };
    if (path === 'git/commits/' + other) return { sha: other, parents };
    if (path.includes('release-sdk-package.yaml/runs'))
      return { workflow_runs: [], total_count: 0 };
    if (path.startsWith('compare/'))
      return {
        status: 'ahead',
        merge_base_commit: { sha },
        ahead_by: 1,
        behind_by: 0,
      };
    if (newer && path.includes('head_sha=' + other))
      return {
        workflow_runs: [
          {
            id: 42,
            head_sha: other,
            status: 'completed',
            conclusion: 'success',
          },
        ],
      };
    if (path.includes('head_sha=' + sha))
      return {
        workflow_runs: [
          { id: 42, head_sha: sha, status: 'completed', conclusion: 'success' },
        ],
      };
    if (path.includes('runs/42/jobs')) return { jobs };
    return original(path, ...args);
  };
  const selected = newestGreen(head, api);
  assert.equal(selected, sha);
  head = other;
  options.api = api;
  verifySource(selected, api);
  await schedule(options);
  assert.deepEqual(sent, [
    'release-dep-package.yaml',
    'release-independent-package.yaml',
  ]);
  head = third;
  const publisher = 'release-sdk-package.yaml';
  verifySource(selected, api, publisher);
  newer = true;
  verifySource(selected, api, publisher);
  newer = false;
  sent.length = 0;
  await schedule({ ...options, history: () => selected });
  assert.deepEqual(sent, []);
  jobs = [];
  assert.throws(() => verifySource(selected, api), /release checks/);
  jobs = greenJobs();
  parents = [{ sha: 'd'.repeat(40) }, { sha }];
  assert.throws(
    () =>
      verifySource(selected, (path, ...args) =>
        path === 'git/commits/' + 'd'.repeat(40)
          ? { sha: 'd'.repeat(40), parents: [] }
          : api(path, ...args)
      ),
    /first-parent/
  );
});

test('verification searches a bounded stretch of first parents', () => {
  let calls = 0;
  const ref = (i) => i.toString(16).padStart(40, '0');
  assert.throws(
    () =>
      verifySource(sha, (path) => {
        if (path === 'commits/main') return { sha: ref(1) };
        calls++;
        assert.equal(path, 'git/commits/' + ref(calls));
        return { sha: ref(calls), parents: [{ sha: ref(calls + 1) }] };
      }),
    /first-parent/
  );
  assert.equal(calls, 63);
});

test('a newer source completes a partial publication after its dependency is visible', async () => {
  const visible = new Set(['tuturuuu']);
  const delivered = [];
  for (const source of [sha, other, other]) {
    const { options, sent } = fixture();
    const api = options.api;
    options.sha = source;
    options.history = (file) =>
      file === 'release-sdk-dev.yaml' ? source : null;
    options.exists = async (name, version) => {
      assert.equal(version, '1.0.0');
      return visible.has(name);
    };
    options.api = (path, ...args) => {
      if (path === 'commits/main') return { sha: source };
      if (path.endsWith('/dispatches')) {
        assert.equal(args.at(-1), 'inputs[source_sha]=' + source);
        sent.push(path.split('/')[2]);
        return;
      }
      return api(path, ...args);
    };
    await schedule(options);
    for (const file of sent) {
      if (source === sha && file === 'release-independent-package.yaml')
        continue;
      const name = file.slice(8, -13);
      if (name === 'consumer') assert.ok(visible.has('dep'));
      assert.ok(!visible.has(name));
      visible.add(name);
      delivered.push([name, source]);
    }
  }
  assert.deepEqual(delivered, [
    ['dep', sha],
    ['consumer', other],
    ['independent', other],
  ]);
});

test('the thirtieth green candidate still verifies after two pending pushes', () => {
  const ref = (i) => i.toString(16).padStart(40, '0');
  const source = ref(32);
  const api = (path) => {
    if (path === 'commits/main') return { sha: ref(1) };
    if (path.startsWith('git/commits/')) {
      const candidate = path.split('/').at(-1);
      return {
        sha: candidate,
        parents: [{ sha: ref(Number.parseInt(candidate, 16) + 1) }],
      };
    }
    if (path.includes('/jobs?')) return { jobs: greenJobs() };
    if (path.includes('release-sdk-package.yaml/runs'))
      return { total_count: 0, workflow_runs: [] };
    return {
      workflow_runs: path.includes('head_sha=' + source)
        ? [
            {
              head_sha: source,
              id: 42,
              status: 'completed',
              conclusion: 'success',
            },
          ]
        : [],
    };
  };
  assert.equal(newestGreen(ref(3), api), source);
  verifySource(source, api, 'release-sdk-package.yaml');
});

test('publishers accept fresh and full runs and skip a failed-only repeat', () => {
  const dir = '.github/workflows/';
  const source = readFileSync(dir + 'npm-source.yaml', 'utf8');
  assert.ok(
    source.includes('value: ${{ jobs.verify.outputs.verified_attempt }}')
  );
  assert.ok(
    source.includes('verified_attempt: ${{ steps.proof.outputs.attempt }}')
  );
  assert.ok(
    source.includes(`id: proof
        if: steps.source.outputs.ready == 'true'
        run: echo "attempt=$GITHUB_RUN_ATTEMPT" >> "$GITHUB_OUTPUT"`)
  );
  const files = workspaces.getReleaseWorkflowFiles(process.cwd());
  assert.equal(files.length, 16);
  for (const file of [...files, 'release-sdk-dev.yaml']) {
    const job = file === 'release-sdk-dev.yaml' ? 'publish' : 'publish-npm';
    const block = readFileSync(dir + file, 'utf8')
      .split('\n  ' + job + ':\n')[1]
      .split('\n    runs-on:')[0];
    assert.match(block, /needs: \[[^\n\]]*prepare[^\n\]]*, verify-source\]/u);
    const condition = block.split('\n    if: ')[1].trim().split(' && ').at(-1);
    assert.equal(
      condition,
      'needs.verify-source.outputs.verified_attempt == github.run_attempt'
    );
    assert.ok(
      block.includes(
        condition +
          " && '" +
          job +
          "' || 'Publication skipped - re-run all jobs to verify this attempt'"
      )
    );
    for (const [verified, current, allowed] of [
      ['1', '1', true],
      ['1', '2', false],
      ['', '2', false],
      ['2', '2', true],
    ]) {
      const values = {
        'needs.verify-source.outputs.verified_attempt': verified,
        'github.run_attempt': current,
      };
      const [left, right] = condition.split(' == ');
      assert.equal(values[left] === values[right], allowed, file);
    }
  }
});

test('only a publisher that started blocks the next hourly stable and dev dispatch', async () => {
  const skipped = (name) => ({ name, conclusion: 'skipped' });
  const refused = { name: 'confirm-source / verify', conclusion: 'failure' };
  for (const [file, job] of [
    ['release-sdk-package.yaml', 'publish-npm'],
    ['release-sdk-dev.yaml', 'publish'],
  ]) {
    for (const [conclusion, jobs, dispatched] of [
      [
        'success',
        [
          skipped(
            'Publication skipped - re-run all jobs to verify this attempt'
          ),
        ],
        true,
      ],
      ['failure', [refused, skipped(job)], true],
      // GitHub can list a skipped job under its unevaluated name.
      ['failure', [refused, skipped('${{ needs.verify-source }}')], true],
      ['failure', [{ name: job, conclusion: 'failure' }], false],
    ]) {
      const { options, sent } = fixture();
      options.packages = new Map([
        [
          'tuturuuu',
          {
            name: 'tuturuuu',
            version: '1.0.0',
            workflowName: 'release-sdk-package.yaml',
          },
        ],
      ]);
      options.exists = async () => false;
      delete options.history;
      const base = options.api;
      const run = { id: 101, status: 'completed', head_sha: sha, conclusion };
      options.api = (path, ...args) => {
        if (path.endsWith('.yaml'))
          return {
            state: path.endsWith('/' + file) ? 'active' : 'disabled_manually',
          };
        if (path.includes('/runs?branch=main'))
          return { total_count: 1, workflow_runs: [run] };
        if (path === 'actions/runs/101/jobs?per_page=100')
          return { total_count: jobs.length, jobs };
        return base(path, ...args);
      };
      if (dispatched) await schedule(options);
      else await assert.rejects(schedule(options), AggregateError);
      assert.deepEqual(sent, dispatched ? [file] : []);
    }
  }
});
