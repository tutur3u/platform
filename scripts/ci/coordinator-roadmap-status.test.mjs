import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { readRoadmap } from './coordinator-roadmap-status.mjs';
import yamlHelper from './workflow-yaml-test-helper.js';

const env = {
  ROADMAP_VIEW: 'queue',
  GITHUB_REPOSITORY: 'tutur3u/platform',
  GITHUB_EVENT_NAME: 'workflow_dispatch',
  GITHUB_REF: 'refs/heads/main',
  GITHUB_REF_PROTECTED: 'true',
  GITHUB_RUN_ATTEMPT: '1',
  GITHUB_ACTOR: 'fixture',
  DEPLOY_COORDINATOR_OPERATOR_TOKEN: 'private-fixture',
};
const sha = 'a'.repeat(40);
const liveSha = 'b'.repeat(40);

function fixture() {
  const row = {
    app: 'roadmap',
    held: false,
    blockedByEnv: false,
    liveDiverged: false,
    liveSha,
    inFlight: null,
    holdReason: 'omit-this',
    lastOutcome: {
      sha,
      outcome: 'failed',
      reason: 'ENV_DEPLOY_FAILED',
      runId: 42,
      finishedAt: 123,
    },
    queued: {
      sha,
      lastError: 'ENV_DEPLOY_FAILED',
      enqueuedAt: 100,
      attempts: 0,
      nextAttemptAt: 200,
    },
  };
  const lane = {
    lane: 'default',
    held: false,
    currentSha: liveSha,
    inFlight: null,
    queuedCount: 0,
    queued: [],
    lastFailure: { sha, status: 'failed', logsUrl: 'omit-this' },
  };
  const replies = [
    {
      enabled: true,
      meta: { stopped: false },
      apps: [{ app: 'omit-this', inFlight: null }, row],
    },
    { stopped: false, lanes: [lane] },
  ];
  const urls = [];
  async function request(url, options) {
    urls.push(url);
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Authorization, 'Bearer private-fixture');
    return Response.json(replies[url.endsWith('/production/status') ? 1 : 0]);
  }
  return { row, lane, urls, request, replies };
}

test('manual protected status dispatch has no write inputs', () => {
  const workflow = yamlHelper.readWorkflow('coordinator-roadmap-status.yaml');
  assert.deepEqual(Object.keys(workflow.on), ['workflow_dispatch']);
  assert.deepEqual(workflow.on.workflow_dispatch.inputs.view.options, [
    'queue',
    'production',
  ]);
  assert.equal(workflow.on.workflow_dispatch.inputs.view.default, 'queue');
  const job = workflow.jobs.state;
  assert.equal(job.environment, 'deploy-coordinator-production');
  assert.deepEqual(job.permissions, { contents: 'read' });
  assert.equal(job.needs, 'verify-main-reachability');
  const reads = job.steps.filter(
    (step) => step.env?.DEPLOY_COORDINATOR_OPERATOR_TOKEN
  );
  assert.deepEqual(
    reads.map((step) => step.env.ROADMAP_VIEW),
    ['queue', 'production']
  );
  for (const step of reads) {
    assert.equal(step.if, `inputs.view == '${step.env.ROADMAP_VIEW}'`);
    assert.match(
      step.run,
      /node scripts\/ci\/coordinator-roadmap-status\.mjs\s*$/u
    );
  }
});

test('only status reads, exact incident keys and filtered output', async () => {
  const { request, urls } = fixture();
  const output = await readRoadmap(env, request);
  assert.deepEqual(urls, ['https://deploy.tuturuuu.com/v1/main-follow/status']);
  assert.doesNotMatch(output, /omit-this|private-fixture/u);
  const { roadmap } = JSON.parse(output);
  assert.equal(roadmap.failedKey, `roadmap:${sha}:failed:123`);
  assert.equal(roadmap.retryKey, `roadmap:${sha}:retry:100:0`);
});

test('production reads only the lane and discloses expiry semantics', async () => {
  const { request, urls, lane } = fixture();
  const production = { ...env, ROADMAP_VIEW: 'production' };
  lane.lastFailure.status = 'unknown';
  const output = await readRoadmap(production, request);
  assert.deepEqual(urls, [
    'https://deploy.tuturuuu.com/v1/projects/roadmap/environments/production/status',
  ]);
  assert.match(output, /settled/u);
  assert.doesNotMatch(output, /omit-this|private-fixture/u);
  assert.equal(JSON.parse(output).lane.lastFailure.status, 'unknown');
  delete lane.inFlight;
  await assert.rejects(readRoadmap(production, request));
});

test('refuse incomplete or mismatched evidence and non-main requests', async () => {
  for (const change of [
    ({ row }) => delete row.lastOutcome.finishedAt,
    ({ row }) => delete row.queued.attempts,
    ({ row }) => {
      row.queued.sha = liveSha;
    },
  ]) {
    const f = fixture();
    change(f);
    await assert.rejects(readRoadmap(env, f.request));
  }
  const { request, urls } = fixture();
  for (const override of [
    { GITHUB_REF: 'refs/heads/topic' },
    { ROADMAP_VIEW: 'other' },
    { GITHUB_EVENT_NAME: 'push' },
    { GITHUB_RUN_ATTEMPT: '2' },
    { GITHUB_REF_PROTECTED: 'false' },
  ]) {
    await assert.rejects(readRoadmap({ ...env, ...override }, request));
  }
  assert.deepEqual(urls, []);
});

test('command reports filtered evidence but stops on active or uncertain work', () => {
  const script = fileURLToPath(
    new URL('./coordinator-roadmap-status.mjs', import.meta.url)
  );
  const mock =
    'globalThis.fetch = async () => Response.json(JSON.parse(process.env.MOCK_RESPONSE));';
  function check(view, expected, change = () => {}) {
    const f = fixture();
    change(f);
    const result = spawnSync(
      process.execPath,
      ['--import', 'data:text/javascript,' + encodeURIComponent(mock), script],
      {
        encoding: 'utf8',
        timeout: 10000,
        env: {
          ...env,
          ROADMAP_VIEW: view,
          MOCK_RESPONSE: JSON.stringify(f.replies[view === 'queue' ? 0 : 1]),
        },
      }
    );
    assert.equal(result.status, expected, result.stderr);
    assert.equal(result.stderr, '');
    assert.doesNotMatch(result.stdout, /omit-this|private-fixture/u);
    assert.ok(JSON.parse(result.stdout)[view === 'queue' ? 'roadmap' : 'lane']);
  }
  check('queue', 0);
  check('production', 0);
  check('queue', 1, ({ row }) => {
    row.inFlight = { sha };
  });
  check('production', 1, ({ lane }) => {
    lane.inFlight = { sha };
  });
  check('production', 1, ({ lane }) => {
    lane.queuedCount = 1;
    lane.queued = [{ sha }];
  });
  check('production', 1, ({ lane }) => {
    lane.lastFailure.status = 'unknown';
  });
});
