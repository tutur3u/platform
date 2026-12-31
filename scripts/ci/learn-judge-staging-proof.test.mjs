import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import {
  releaseTag,
  requireStagingAcceptance,
  stagingTitle,
} from './learn-judge-staging-proof.mjs';

const WORKFLOWS = join(import.meta.dirname, '..', '..', '.github', 'workflows');
const REPOSITORY = { full_name: 'tutur3u/platform' };
const SOURCE = 'a1b2'.repeat(10);
const OTHER = 'c3d4'.repeat(10);
const reference = (digit) =>
  `registry.cloudflare.com/${'a'.repeat(32)}/tuturuuu-playground@sha256:${digit.repeat(64)}`;
const IMAGE = reference('1');

const run = (changes = {}) => ({
  id: 11,
  run_started_at: '2027-01-05T01:00:00Z',
  head_sha: SOURCE,
  head_branch: 'release/learn-judge/a1b2a1b2a1b2',
  display_title: stagingTitle(IMAGE),
  path: '.github/workflows/learn-judge-staging.yaml',
  event: 'workflow_dispatch',
  status: 'completed',
  conclusion: 'success',
  repository: REPOSITORY,
  head_repository: REPOSITORY,
  ...changes,
});
const LATER = { id: 12, run_started_at: '2027-01-05T02:00:00Z' };
const check = (...runs) =>
  requireStagingAcceptance({
    image: IMAGE,
    source: SOURCE,
    gh: () => ({ workflow_runs: runs }),
  });

test('a green staging run of the same commit and digest is accepted', () => {
  let asked;
  const id = requireStagingAcceptance({
    image: IMAGE,
    source: SOURCE,
    gh: (args) => {
      asked = args;
      return { workflow_runs: [run()] };
    },
  });
  assert.equal(id, 11);
  assert.deepEqual(asked, [
    'api',
    `repos/tutur3u/platform/actions/workflows/learn-judge-staging.yaml/runs?head_sha=${SOURCE}&event=workflow_dispatch&per_page=100`,
  ]);
});

test('another commit, tag, digest, workflow, event or repository is refused', () => {
  const fork = { full_name: 'someone/platform' };
  assert.throws(() => check(), /No staging acceptance/u);
  for (const changes of [
    { head_sha: OTHER },
    { head_sha: OTHER, head_branch: releaseTag(OTHER) },
    { head_branch: 'main' },
    { head_branch: releaseTag(OTHER) },
    { head_branch: 'release/web/a1b2a1b2a1b2' },
    { display_title: stagingTitle(reference('2')) },
    { display_title: 'Learn judge staging deploy' },
    { path: '.github/workflows/playground-execution-deploy.yaml' },
    { path: undefined },
    { event: 'push' },
    { repository: fork },
    { head_repository: fork },
  ])
    assert.throws(
      () => check(run(changes)),
      /No staging acceptance/u,
      JSON.stringify(changes)
    );
});

test('the run that started last decides', () => {
  for (const last of [
    { conclusion: 'failure' },
    { conclusion: 'cancelled' },
    { conclusion: 'skipped' },
    { status: 'in_progress', conclusion: null },
  ])
    assert.throws(
      () => check(run(), run({ ...LATER, ...last })),
      /isn't green \(run 12\)/u,
      JSON.stringify(last)
    );
  // GitHub lists runs by number. A repeated older run comes second.
  assert.throws(
    () => check(run({ id: 13 }), run({ ...LATER, conclusion: 'failure' })),
    /isn't green \(run 12\)/u
  );
  assert.equal(check(run({ conclusion: 'failure' }), run(LATER)), 12);
});

test('a missing digest or commit and an unreadable answer are refused', () => {
  const gh = () => ({ workflow_runs: [run()] });
  for (const image of [undefined, '', IMAGE.replace(/@.*/u, ':latest')])
    assert.throws(
      () => requireStagingAcceptance({ image, source: SOURCE, gh }),
      /Invalid Playground image reference/u
    );
  for (const source of [undefined, '', 'main', SOURCE.slice(0, 12)])
    assert.throws(
      () => requireStagingAcceptance({ image: IMAGE, source, gh }),
      /Invalid release commit/u
    );
  const answered = (answer) =>
    requireStagingAcceptance({ image: IMAGE, source: SOURCE, gh: answer });
  assert.throws(() => answered(() => ({})), /Invalid workflow response/u);
  assert.throws(
    () =>
      answered(() => {
        throw new Error('GitHub is away');
      }),
    /GitHub is away/u
  );
});

test('both production jobs ask after admission and before any credential', () => {
  const production = readFileSync(
    join(WORKFLOWS, 'learn-judge-production.yaml'),
    'utf8'
  );
  const jobs = production.split(/\n {2}(?=[a-z-]+:\n)/u);
  const admission =
    'run: node scripts/ci/workflow-release-admission.mjs apps/playground-execution --release-tag=learn-judge\n';
  const proof = 'run: node scripts/ci/learn-judge-staging-proof.mjs\n';
  for (const name of ['release-admission:', 'deploy:']) {
    const job = jobs.find((text) => text.startsWith(name));
    assert.ok(job, `${name} exists`);
    assert.match(job, /\n {6}actions: read\n/u);
    const [admitted, proved] = [admission, proof].map((run) =>
      job.indexOf(run)
    );
    assert.ok(
      admitted > 0 && proved > admitted,
      `${name} asks after admission`
    );
    const secret = job.indexOf('secrets.');
    assert.ok(secret === -1 || proved < secret, `${name} asks before a secret`);
  }

  const staging = readFileSync(
    join(WORKFLOWS, 'learn-judge-staging.yaml'),
    'utf8'
  );
  const title = stagingTitle(['${', '{ inputs.image_reference }}'].join(''));
  assert.ok(staging.includes(`\nrun-name: "${title}"\n`));
});
