const assert = require('node:assert/strict');
const test = require('node:test');
const { trusted, exchange } = require('./turbo-domain-trial');
const { readWorkflow } = require('./workflow-yaml-test-helper');
const { evaluateExpression } = require('./github-expression-test-helper');

const repo = 'tutur3u/platform';
const sha = 'a'.repeat(40);
const file = 'turbo-cache-domain-trial.yaml';
const ref = 'refs/heads/main';

test('one reviewed main run alone can use the domain credential', () => {
  const workflow = readWorkflow(file);
  assert.deepEqual(Object.keys(workflow.on), ['workflow_dispatch']);
  assert.deepEqual(Object.keys(workflow.jobs), [
    'fresh',
    'transfer',
    'compare',
  ]);
  const job = workflow.jobs.transfer;
  assert.equal(job.needs, 'fresh');
  assert.deepEqual(workflow.jobs.compare.needs, ['fresh', 'transfer']);
  for (const other of [workflow.jobs.fresh, workflow.jobs.compare]) {
    assert.equal(other.environment, undefined);
    assert.ok(!JSON.stringify(other).includes('secrets.'));
    assert.equal(other.if, job.if);
  }
  assert.deepEqual(
    job.steps.filter((s) => s.run).map((s) => s.run),
    ['node scripts/ci/turbo-domain-trial.js transfer']
  );
  assert.ok(!JSON.stringify(job).includes('setup-bun'));
  assert.equal(job.steps[0].with.ref, '${{ github.sha }}');
  assert.equal(job.environment, 'turbo-cache-main');
  assert.equal(
    job.steps.filter((s) => JSON.stringify(s).includes('secrets.')).length,
    1
  );
  const github = {
    event_name: 'workflow_dispatch',
    repository: repo,
    ref,
    sha,
    run_attempt: 1,
    run_number: 12,
  };
  const vars = {
    TURBO_DOMAIN_TRIAL_SHA: sha,
    TURBO_DOMAIN_TRIAL_RUN: '12',
    TURBO_SNAPSHOT_TRANSFER: '',
    TURBO_PILOT_PUBLIC_KEY: '',
  };
  const allowed = (g = {}, v = {}) =>
    Boolean(
      evaluateExpression(job.if, {
        github: { ...github, ...g },
        vars: { ...vars, ...v },
      })
    );
  assert.ok(allowed());
  for (const change of [
    { event_name: 'pull_request' },
    { event_name: 'push' },
    { repository: 'other/platform' },
    { ref: 'refs/heads/other' },
    { run_attempt: 2 },
    { run_number: 13 },
    { sha: 'b'.repeat(40) },
  ])
    assert.ok(!allowed(change));
  for (const change of [
    { TURBO_DOMAIN_TRIAL_RUN: '' },
    { TURBO_SNAPSHOT_TRANSFER: 'enabled' },
    { TURBO_PILOT_PUBLIC_KEY: 'set' },
  ])
    assert.ok(!allowed({}, change));
  const env = {
    GITHUB_EVENT_NAME: 'workflow_dispatch',
    GITHUB_REPOSITORY: repo,
    GITHUB_REF: ref,
    GITHUB_SHA: sha,
    GITHUB_WORKFLOW_SHA: sha,
    GITHUB_ACTOR: 'maintainer',
    GITHUB_TRIGGERING_ACTOR: 'maintainer',
    RUNNER_ENVIRONMENT: 'github-hosted',
    GITHUB_RUN_ATTEMPT: '1',
    GITHUB_WORKFLOW_REF: repo + '/.github/workflows/' + file + '@' + ref,
  };
  const event = { repository: { full_name: repo } };
  assert.ok(trusted(env, event));
  for (const change of [
    { GITHUB_WORKFLOW_SHA: '' },
    { GITHUB_EVENT_NAME: 'pull_request' },
    { GITHUB_REF: 'refs/tags/main' },
    { RUNNER_ENVIRONMENT: 'self-hosted' },
    { GITHUB_RUN_ATTEMPT: '2' },
  ])
    assert.ok(!trusted({ ...env, ...change }, event));
});

test('bounded transfer refuses inaccurate denials, stale windows and changed bytes', async () => {
  const body = Buffer.from('snapshot');
  const env = {
    TRIAL_ID: 'test',
    TRIAL_SECRET: 'fixture',
    TRIAL_TOKEN: 't'.repeat(48),
    TRIAL_START: new Date().toISOString(),
    TRIAL_SHA: sha,
    GITHUB_SHA: sha,
    TRIAL_RUN: '12',
    GITHUB_RUN_NUMBER: '12',
  };
  const calls = [];
  const send = async (url, init) => {
    assert.equal(new URL(url).origin, 'https://cache.tuturuuu.com');
    assert.equal(init.redirect, 'error');
    const i = calls.length;
    assert.equal(
      init.headers['CF-Access-Client-Id'],
      [
        undefined,
        'invalid.access',
        env.TRIAL_ID,
        env.TRIAL_ID,
        env.TRIAL_ID,
        env.TRIAL_ID,
      ][i]
    );
    assert.equal(
      init.headers['CF-Access-Client-Secret'],
      [
        undefined,
        'invalid',
        env.TRIAL_SECRET,
        env.TRIAL_SECRET,
        env.TRIAL_SECRET,
        env.TRIAL_SECRET,
      ][i]
    );
    assert.equal(
      init.headers.authorization,
      [
        undefined,
        undefined,
        undefined,
        'Bearer ' + 'x'.repeat(48),
        'Bearer ' + env.TRIAL_TOKEN,
        'Bearer ' + env.TRIAL_TOKEN,
      ][i]
    );
    calls.push(init.method);
    const status = [403, 403, 401, 401, 202, 200][calls.length - 1];
    return new Response(status === 200 ? body : null, {
      status,
      headers: {
        'cf-ray': '0123456789abcde' + i + '-SIN',
        'content-type': 'application/octet-stream',
        'content-length': String(body.length),
        'x-artifact-tag': 'tag',
      },
    });
  };
  assert.deepEqual(await exchange(env, body, 'tag', send), body);
  assert.deepEqual(calls, ['GET', 'GET', 'GET', 'GET', 'PUT', 'GET']);
  calls.length = 0;
  await assert.rejects(
    exchange({ ...env, TRIAL_START: '1970-01-01T00:00:00Z' }, body, 'tag', send)
  );
  assert.equal(calls.length, 0);
  await assert.rejects(
    exchange(
      env,
      body,
      'tag',
      async () =>
        new Response(null, {
          status: 200,
          headers: { 'cf-ray': '0123456789abcdef-SIN' },
        })
    )
  );
  await assert.rejects(exchange(env, Buffer.from('mismatch'), 'tag', send));
  assert.equal(calls.length, 6);
});
