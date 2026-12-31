import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { evaluateExpression } from './github-expression-test-helper.js';
import { readWorkflow } from './workflow-yaml-test-helper.js';

const SHA = 'a'.repeat(40);
const TAG = `refs/tags/release/tasks/${SHA.slice(0, 12)}`;
const PUBLISHER = 'tutur3u/platform/.github/workflows/tasks-cloudflare.yaml';
const builds = readWorkflow('mail-calendar-tasks-builds.yaml');
const publisher = readWorkflow('tasks-cloudflare.yaml');
const artifact = builds.jobs['tasks-cutover-artifact'];

const REFUSED_REFS = [
  'refs/tags/v1.0.0',
  `refs/tags/release/calendar/${SHA.slice(0, 12)}`,
  `refs/tags/release/tasks-other/${SHA.slice(0, 12)}`,
  'refs/heads/topic',
  'refs/heads/release/tasks/topic',
  'refs/pull/42/merge',
];

const buildScope = (
  ref,
  { event = 'workflow_dispatch', workflowRef } = {}
) => ({
  github: {
    event_name: event,
    event: { pull_request: { labels: [{ name: 'ready-for-ci' }] } },
    ref,
    sha: SHA,
    workflow_ref: workflowRef ?? `${PUBLISHER}@${ref}`,
  },
  inputs: { 'production-tasks-only': true, 'independent-tasks-release': true },
  needs: { 'check-ci': { result: 'skipped', outputs: {} } },
});
const buildRuns = (ref, options) =>
  evaluateExpression(artifact.if, buildScope(ref, options));

test('the Tasks release build runs on main and on its own release tag', () => {
  assert.equal(buildRuns('refs/heads/main'), true);
  assert.equal(buildRuns(TAG), true);
  for (const ref of REFUSED_REFS) assert.equal(buildRuns(ref), false, ref);
});

test('the Tasks release build is bound to the publisher at the same ref', () => {
  for (const workflowRef of [
    `${PUBLISHER}@refs/heads/main`,
    `${PUBLISHER}@refs/tags/release/tasks/${'b'.repeat(12)}`,
    `tutur3u/platform/.github/workflows/other.yaml@${TAG}`,
    `someone/platform/.github/workflows/tasks-cloudflare.yaml@${TAG}`,
  ]) {
    assert.equal(buildRuns(TAG, { workflowRef }), false, workflowRef);
  }
  for (const event of ['push', 'pull_request', 'schedule']) {
    assert.equal(buildRuns(TAG, { event }), false, event);
  }
});

const publishScope = (ref) => ({
  github: { event_name: 'workflow_dispatch', ref, sha: SHA },
  inputs: { release: true },
  needs: {
    'verify-main-reachability': { result: 'success' },
    'production-policy': { result: 'success', outputs: { allowed: 'true' } },
    artifact: { result: 'success' },
  },
  vars: { DEPLOY_COORDINATOR_MODE: 'enforce' },
});

test('policy and publish run on the tag, never on another branch or plain tag', () => {
  for (const job of ['production-policy', 'publish']) {
    const runs = (ref) =>
      evaluateExpression(publisher.jobs[job].if, publishScope(ref));
    assert.equal(runs('refs/heads/main'), true, job);
    assert.equal(runs(TAG), true, job);
    for (const ref of ['refs/tags/v1.0.0', 'refs/heads/topic']) {
      assert.equal(runs(ref), false, `${job} ${ref}`);
    }
  }
});

const outcome = publisher.jobs['release-outcome'];

test('the outcome job judges every requested release and nothing else', () => {
  const judged = (event_name, release) =>
    evaluateExpression(outcome.if, {
      github: { event_name, ref: TAG },
      inputs: { release },
    });
  assert.equal(judged('workflow_dispatch', true), true);
  assert.equal(judged('workflow_dispatch', false), false);
  assert.equal(judged('push', null), false);
  assert.deepEqual(outcome.needs, [
    'verify-main-reachability',
    'production-policy',
    'artifact',
    'publish',
  ]);
  assert.equal(
    publisher.jobs.publish.outputs.released,
    "${{ steps.release.outcome == 'success' }}"
  );
  assert.ok(publisher.jobs.publish.steps.some((step) => step.id === 'release'));
});

test('a requested release that skips the build or publish ends red', () => {
  const run = (ARTIFACT_RESULT, PUBLISH_RESULT, RELEASED) =>
    spawnSync('bash', ['-e', '-c', outcome.steps[0].run], {
      env: {
        PATH: process.env.PATH,
        ARTIFACT_RESULT,
        PUBLISH_RESULT,
        RELEASED,
      },
      encoding: 'utf8',
    }).status;
  assert.equal(run('success', 'success', 'true'), 0);
  for (const values of [
    ['skipped', 'skipped', ''],
    // A called workflow succeeds when all of its jobs are skipped.
    ['success', 'skipped', ''],
    ['success', 'success', 'false'],
    ['success', 'failure', 'false'],
    ['success', 'cancelled', ''],
    ['', '', ''],
  ]) {
    assert.equal(run(...values), 1, values.join(','));
  }
});

test('only the release-tag trust step can seal a production artifact on a tag', () => {
  const trust = artifact.steps.findIndex(
    (step) => step.run === 'node scripts/ci/release-tag-trust.mjs tasks'
  );
  const install = artifact.steps.findIndex((step) =>
    step.run?.includes('bun install')
  );
  assert.ok(trust > 0 && trust < install);
  assert.equal(artifact.env.TRUSTED, undefined);
  for (const [ref, event, trusted] of [
    ['refs/heads/main', 'workflow_dispatch', true],
    ['refs/heads/main', 'push', true],
    ['refs/heads/main', 'pull_request', false],
    [TAG, 'workflow_dispatch', false],
    ['refs/heads/topic', 'workflow_dispatch', false],
  ]) {
    assert.equal(
      evaluateExpression(artifact.env.BRANCH_TRUSTED, {
        github: { ref, event_name: event },
      }),
      trusted,
      `${ref} ${event}`
    );
  }
  const upload = artifact.steps.find((step) =>
    step.with?.name?.startsWith('tasks-cutover-${{')
  );
  assert.match(upload.with.name, /env\.TRUSTED == 'true' && 'production'/u);
});
