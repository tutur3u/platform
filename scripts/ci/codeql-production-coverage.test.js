const assert = require('node:assert/strict');
const test = require('node:test');
const vm = require('node:vm');
const { readWorkflow } = require('./workflow-yaml-test-helper');

const planner = readWorkflow('vercel-production.yaml');
const gate = 'codeql-coverage';
const script =
  /node --input-type=commonjs <<'CODEQL_COVERAGE'\n([\s\S]+)\nCODEQL_COVERAGE/u.exec(
    planner.jobs[gate].steps[0].run
  )?.[1];
const sha = 'a'.repeat(40);
const otherSha = 'b'.repeat(40);
const repo = 'tutur3u/platform';
const route = '/repos/' + repo + '/actions';

const run = (values = {}) => ({
  id: 200,
  workflow_id: 41,
  head_sha: sha,
  run_attempt: 2,
  head_branch: 'main',
  path: '.github/workflows/codeql.yml@main',
  event: 'push',
  status: 'completed',
  conclusion: 'success',
  repository: { full_name: repo },
  head_repository: { full_name: repo },
  ...values,
});

const successfulSeverityGate = {
  name: 'Fail on new high or critical results',
  status: 'completed',
  conclusion: 'success',
};

const analysis = (values = {}) => ({
  id: 400,
  run_id: 200,
  run_attempt: 2,
  head_sha: sha,
  name: 'Analyze (javascript-typescript)',
  status: 'completed',
  conclusion: 'success',
  steps: [
    {
      name: 'Perform CodeQL analysis',
      status: 'completed',
      conclusion: 'success',
    },
    successfulSeverityGate,
  ],
  ...values,
});

async function evaluate({
  runs = [run()],
  jobs = [analysis()],
  detail,
  override,
  env = {},
} = {}) {
  const requests = [];
  const info = [];
  const errors = [];
  const process = {
    env: {
      GITHUB_REPOSITORY: repo,
      GITHUB_SHA: sha,
      GH_TOKEN: 'fixture',
      ...env,
    },
  };
  await vm.runInNewContext(script, {
    AbortSignal,
    Buffer,
    process,
    console: {
      log: (text) => info.push(text),
      error: (text) => errors.push(text),
    },
    fetch: async (resource, options) => {
      const url = new URL(resource);
      assert.equal(url.origin, 'https://api.github.com');
      assert.equal(options.method, 'GET');
      assert.equal(options.redirect, 'error');
      requests.push(url.pathname + url.search);
      const replacement = override?.(url);
      if (replacement) return replacement;
      if (url.pathname.endsWith('/codeql.yml/runs')) {
        assert.equal(url.searchParams.get('head_sha'), sha);
        return Response.json({ workflow_runs: runs, total_count: runs.length });
      }
      if (url.pathname.endsWith('/jobs')) {
        return Response.json({ jobs, total_count: jobs.length });
      }
      const [candidate] = runs.filter((entry) =>
        url.pathname.endsWith('/runs/' + entry.id)
      );
      return Response.json(detail ?? candidate);
    },
  });
  return { status: process.exitCode ?? 0, requests, info, errors };
}

function refused(result, reason) {
  assert.equal(result.status, 1);
  assert.equal(result.info.length, 0);
  assert.match(
    result.errors[0],
    new RegExp('CodeQLCoverageError \\[' + reason + '\\]')
  );
  assert.match(result.errors[0], /Dispatch CodeQL Manual Fallback/u);
}

function dependencies(job) {
  return typeof job.needs === 'string' ? [job.needs] : (job.needs ?? []);
}

function dependsOnGate(id, visited = new Set()) {
  if (id === gate) return true;
  if (visited.has(id)) return false;
  visited.add(id);
  return dependencies(planner.jobs[id]).some((parent) =>
    dependsOnGate(parent, visited)
  );
}

test('the checkout-free CodeQL gate must succeed before every production publish', () => {
  const job = planner.jobs[gate];
  assert.ok(script, 'the tests execute the production gate source');
  assert.deepEqual(job.permissions, { actions: 'read' });
  assert.deepEqual(dependencies(job), []);
  assert.equal(job.if, planner.jobs.plan.if);
  assert.equal(job['continue-on-error'], undefined);
  assert.equal(job.steps.length, 1);
  assert.equal(job.steps[0].uses, undefined);
  assert.equal(job.steps[0]['continue-on-error'], undefined);
  assert.match(job.steps[0].run, /set -euo pipefail/u);
  assert.ok(Object.values(planner.jobs).some((item) => item.uses));
  for (const [id, downstream] of Object.entries(planner.jobs)) {
    if (id === gate) continue;
    assert.ok(dependsOnGate(id), id + ' requires CodeQL coverage');
    if (id === 'verify-apps') {
      assert.equal(downstream.uses, undefined);
      assert.ok(dependencies(downstream).includes('plan'));
      assert.match(
        downstream.if,
        /^always\(\)\s*&&\s*needs\.plan\.result == 'success'\s*&&/u
      );
      continue;
    }
    assert.doesNotMatch(
      downstream.if ?? '',
      /\b(?:always|cancelled|failure)\s*\(/u,
      id
    );
  }
});

test('a completed diff-scoped push proves exact coverage on either protected branch', async () => {
  for (const branch of ['main', 'production']) {
    const result = await evaluate({
      runs: [
        run({
          head_branch: branch,
          path: '.github/workflows/codeql.yml@refs/heads/' + branch,
        }),
      ],
    });
    assert.equal(result.status, 0, result.errors.join('\n'));
    assert.deepEqual(result.requests, [
      route + '/workflows/codeql.yml/runs?head_sha=' + sha + '&per_page=25',
      route + '/runs/200/attempts/2/jobs?per_page=25',
      route + '/runs/200',
    ]);
    assert.match(result.info[0], /run 200, attempt 2/u);
  }
});

test('a successful full fallback dispatch can provide coverage after a scope-only push', async () => {
  const jobs = [
    analysis({ run_id: 201 }),
    analysis({ id: 401, name: 'Analyze (actions)', run_id: 201 }),
    analysis({ id: 402, name: 'Analyze (python)', run_id: 201 }),
  ];
  const result = await evaluate({
    runs: [
      run({ id: 202 }),
      run({
        id: 201,
        event: 'workflow_dispatch',
        path: '.github/workflows/codeql.yml',
      }),
    ],
    jobs,
    override: (url) =>
      url.pathname.includes('/runs/202/attempts/')
        ? Response.json({ jobs: [], total_count: 0 })
        : undefined,
  });
  assert.equal(result.status, 0, result.errors.join('\n'));
  assert.match(result.info[0], /run 201, attempt 2/u);
});

test('an invalid promotion identity is refused before GitHub is read', async () => {
  const result = await evaluate({
    env: { GITHUB_SHA: 'invalid-secret-shaped-fixture' },
  });
  refused(result, 'invalid-promotion-identity');
  assert.deepEqual(result.requests, []);
  assert.doesNotMatch(
    result.errors.join('\n'),
    /invalid-secret-shaped-fixture/u
  );
});

test('missing CodeQL runs refuse with a named error', async () => {
  const result = await evaluate({ runs: [] });
  refused(result, 'missing-run');
  assert.equal(result.requests.length, 1);
});

test('a failed or in-progress CodeQL run cannot prove coverage', async () => {
  for (const state of [{ conclusion: 'failure' }, { status: 'in_progress' }]) {
    const result = await evaluate({ runs: [run(state)] });
    refused(result, 'unsuccessful-run');
    assert.equal(result.requests.length, 1);
  }
});

test('a run for another SHA poisons the exact-SHA inventory', async () => {
  const result = await evaluate({
    runs: [run(), run({ id: 201, head_sha: otherSha })],
  });
  refused(result, 'run-sha-mismatch');
  assert.equal(result.requests.length, 1);
});

test('an untrusted event or branch cannot prove coverage', async () => {
  for (const values of [
    { event: 'pull_request' },
    {
      event: 'workflow_dispatch',
      head_branch: 'release-candidate/' + sha,
      path: '.github/workflows/codeql.yml',
    },
  ])
    refused(await evaluate({ runs: [run(values)] }), 'untrusted-run');
});

test('an eligible run requires exact workflow, repository and attempt identity', async () => {
  for (const values of [
    { path: '.github/workflows/elsewhere.yml' },
    { repository: { full_name: 'other/repo' } },
    { run_attempt: 0 },
  ])
    refused(await evaluate({ runs: [run(values)] }), 'run-identity-mismatch');
});

test('a successful run with no completed analysis is refused', async () => {
  for (const jobs of [
    [],
    [analysis({ conclusion: 'skipped' })],
    [
      analysis({
        steps: [
          {
            name: 'Perform CodeQL analysis',
            status: 'completed',
            conclusion: 'skipped',
          },
        ],
      }),
    ],
    [analysis({ steps: [] })],
  ])
    refused(await evaluate({ jobs }), 'no-completed-analysis');
});

test('a truncated fallback matrix cannot stand in for a full dispatch', async () => {
  refused(
    await evaluate({ runs: [run({ event: 'workflow_dispatch' })] }),
    'no-completed-analysis'
  );
});

test('every counted analysis needs one completed, successful new-high gate', async () => {
  const scan = analysis().steps[0];
  for (const candidate of [run(), run({ event: 'workflow_dispatch' })]) {
    for (const steps of [
      [scan],
      [scan, { ...successfulSeverityGate, conclusion: 'skipped' }],
      [scan, { ...successfulSeverityGate, conclusion: 'failure' }],
      [scan, { ...successfulSeverityGate, status: 'in_progress' }],
      [scan, successfulSeverityGate, successfulSeverityGate],
    ]) {
      const jobs = [
        analysis({ id: 401, name: 'Analyze (actions)' }),
        analysis({ id: 402, name: 'Analyze (python)' }),
        analysis({ steps }),
      ];
      refused(
        await evaluate({ runs: [candidate], jobs }),
        'new-high-gate-not-successful'
      );
    }
  }
});

test('a dispatch without a successful new-high gate does not displace qualifying push evidence', async () => {
  const ungated = analysis({ run_id: 201, steps: [analysis().steps[0]] });
  const proof = await evaluate({
    runs: [run({ id: 201, event: 'workflow_dispatch' }), run()],
    override: (url) =>
      url.pathname.includes('/runs/201/attempts/')
        ? Response.json({ jobs: [ungated], total_count: 1 })
        : undefined,
  });
  assert.equal(proof.status, 0, proof.errors.join('\n'));
  assert.match(proof.info[0], /run 200, attempt 2/u);
});

test('attempt jobs cannot substitute another run, attempt, or SHA', async () => {
  for (const values of [
    { run_attempt: 1 },
    { run_id: 201 },
    { head_sha: otherSha },
  ])
    refused(
      await evaluate({ jobs: [analysis(values)] }),
      'analysis-identity-mismatch'
    );
});

test('duplicate rows for a matrix language are ambiguous', async () => {
  refused(
    await evaluate({ jobs: [analysis(), analysis({ id: 401 })] }),
    'ambiguous-analysis'
  );
});

test('a newer rerun cannot use the preceding attempt’s evidence', async () => {
  for (const values of [
    { run_attempt: 3 },
    { status: 'queued', conclusion: null },
  ])
    refused(await evaluate({ detail: run(values) }), 'run-attempt-changed');
});

test('short, duplicated and oversized listings fail closed', async () => {
  for (const inventory of [
    { workflow_runs: [run(), run()], total_count: 2 },
    { workflow_runs: [run()], total_count: 26 },
    {
      workflow_runs: Array.from({ length: 26 }, (_, i) => run({ id: i + 1 })),
      total_count: 26,
    },
  ])
    refused(
      await evaluate({ override: () => Response.json(inventory) }),
      'incomplete-workflow_runs'
    );
  const jobs = await evaluate({
    override: (url) =>
      url.pathname.endsWith('/jobs')
        ? Response.json({ jobs: [analysis()], total_count: 2 })
        : undefined,
  });
  refused(jobs, 'incomplete-jobs');
});

test('unavailable, malformed and oversized GitHub responses refuse without response text', async () => {
  const transport = await evaluate({
    override: (url) =>
      url.pathname.endsWith('/codeql.yml/runs')
        ? Response.json(
            {
              workflow_runs: [run()],
              total_count: 1,
              detail: 'private-fixture-response',
            },
            { status: 502 }
          )
        : undefined,
  });
  refused(transport, 'evidence-read-failed');
  assert.doesNotMatch(transport.errors[0], /private-fixture-response/u);
  refused(
    await evaluate({ override: () => new Response('not JSON') }),
    'evidence-read-failed'
  );
  refused(
    await evaluate({
      override: () => new Response('x'.repeat(1024 * 1024 + 1)),
    }),
    'evidence-response-budget'
  );
});

test('unrecognized provider evidence still produces a named refusal', async () => {
  const result = await evaluate({ jobs: [analysis({ steps: [null] })] });
  refused(result, 'unexpected-evidence');
});

test('the evidence request budget stops before the next REST request', async () => {
  const result = await evaluate({
    runs: Array.from({ length: 14 }, (_, i) => run({ id: i + 1 })),
    jobs: [],
  });
  refused(result, 'evidence-request-budget');
  assert.equal(result.requests.length, 13);
});
