import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import {
  requirePinnedSource,
  freshReleaseRead,
} from '../desktop-stable/pinned-source.mjs';
import {
  ACTOR,
  REPOSITORY,
  WORKFLOW,
  requestFrom,
  approvalPath,
  isOfDay,
  assertApproval,
  sha256,
  titleOf,
} from './contract.mjs';
import { requirePolicy } from './engine-pin.mjs';
import { checksumOf, earlierBuilds } from './news.mjs';

const POLICY = 'scripts/desktop-nightly-release/policy.json';
const local = (path) =>
  readFileSync(join(import.meta.dirname, '../..', path), 'utf8');
export const approvalText = (request) => local(approvalPath(request));
export const signers = {
  'desktop-beta.yaml': ['sign-macos'],
  'desktop-dev-sign.yaml': ['sign'],
  'desktop-intel-beta.yaml': ['sign'],
  'desktop-nightly-release.yaml': ['sign', 'canary-sign'],
  'desktop-stable-one-off.yaml': ['sign'],
  'lumen-linux-release.yaml': ['sign'],
  'lumen-release.yaml': ['sign'],
  [WORKFLOW]: ['sign'],
};

/**
 * Signed builds that nobody got or that were taken back, with their run. Their
 * numbers stay used, but they have no file in history/, so the next build tells
 * their news.
 */
export const KEPT_BACK = new Map([
  ['26123101', 52952537288],
  // Its chat could not start.
  ['26123103', 52996610392],
]);

/**
 * One build whose source has an older workflow than main. Main checks out one
 * folder more, for its own scripts, and main's workflow is the one that runs.
 * All four values have to match. Take it out once this build is signed.
 */
export const OLDER_WORKFLOW = Object.freeze({
  source: '61f36920db4f91b61efd47af6868238385248cbd',
  build: '27010101',
  there: '874ac9d649aeacf4a355e0dde5247be6fe72d93e0b0f91c3ba731bb646f4cb13',
  here: '423862d2fbd586ba597b3dd2f03acc40e36480fa74923c90456576d071ac50ae',
});

/** The source has main's workflow, or this is the one build named above. */
export function assertWorkflow({ source, build }, there, here) {
  const pair = { source, build, there: sha256(there), here: sha256(here) };
  if (isDeepStrictEqual(pair, { ...OLDER_WORKFLOW })) return;
  assert.equal(there, here, 'Workflow differs from source');
}

export function assertLock(text, job) {
  const block =
    '  ' +
    job +
    ':\n    concurrency:\n      group: desktop-developer-id\n      queue: max\n';
  assert.equal(text.split('\n' + block).length, 2, 'Certificate lock missing');
}

/** The number that a run has used, or null if it was never let in. */
function numberOf(run) {
  const [, number] =
    /^nightly-sign (\d{8}) [a-f0-9]{40}$/u.exec(run.display_title) ?? [];
  const isLetIn =
    number && run.actor?.login === ACTOR && isOfDay(number, run.created_at);
  return isLetIn ? number : null;
}

/**
 * Whether people may have the app of a run. Only the first try can sign. A later
 * one is refused, and then the run as a whole says "failure".
 */
function isFinished(run, read) {
  assert.ok(Number.isSafeInteger(run.run_attempt) && run.run_attempt > 0);
  if (run.conclusion === 'success') return true;
  if (run.run_attempt === 1) return false;
  const first = read('actions/runs/' + run.id + '/attempts/1');
  assert.ok(
    first.id === run.id &&
      first.run_attempt === 1 &&
      first.status === 'completed',
    'The first try of a run is unknown'
  );
  return first.conclusion === 'success';
}

/**
 * A number works once, and the next one is higher. The files in history/ keep
 * every number that people may have. The runs that GitHub still lists add those
 * that failed, so a deleted run stops nothing.
 */
export function assertRuns(request, env, read, earlier, keptBack = KEPT_BACK) {
  const own = read('actions/runs/' + env.GITHUB_RUN_ID);
  assert.equal(String(own.id), env.GITHUB_RUN_ID);
  assert.equal(own.head_sha, env.GITHUB_SHA);
  assert.equal(own.path, '.github/workflows/' + WORKFLOW);
  assert.equal(own.repository.full_name, REPOSITORY);
  assert.equal(own.head_branch, 'main');
  assert.equal(own.event, 'workflow_dispatch');
  assert.equal(own.actor.login, ACTOR);
  assert.equal(own.triggering_actor.login, ACTOR);
  assert.equal(own.run_attempt, 1);
  assert.equal(own.display_title, titleOf(request));
  // The day of the start, so that a wait past midnight changes nothing.
  assert.ok(isOfDay(request.build, own.created_at), 'A number of another day');
  assert.ok(Number.isSafeInteger(own.run_number) && own.run_number > 0);
  for (const { number } of earlier) {
    assert.ok(number < Number(request.build), 'Build number already told');
    assert.ok(
      !keptBack.has(String(number)),
      'This build was kept or taken back'
    );
  }

  let count;
  const seen = new Map();
  for (let page = 1; page <= 20; page++) {
    const { workflow_runs: runs, total_count: total } = read(
      'actions/workflows/' + WORKFLOW + '/runs?per_page=100&page=' + page
    );
    count ??= total;
    assert.ok(count === total && count <= 2000, 'The list is incomplete');
    for (const run of runs) {
      assert.ok(Number.isSafeInteger(run.run_number) && run.run_number > 0);
      assert.ok(!seen.has(run.run_number), 'The list is incomplete');
      seen.set(run.run_number, run);
    }
    if (seen.size === count) break;
    assert.equal(runs.length, 100, 'The list is incomplete');
  }
  assert.equal(seen.size, count, 'The list is incomplete');
  assert.equal(seen.get(own.run_number)?.id, own.id, 'This run is not listed');

  for (const run of seen.values()) {
    if (run.run_number === own.run_number) continue;
    if (run.head_branch !== 'main' || run.event !== 'workflow_dispatch')
      continue;
    const number = numberOf(run);
    if (!number) {
      assert.notEqual(run.conclusion, 'success', 'A run was wrongly let in');
      continue;
    }
    if (run.run_number > own.run_number) {
      assert.notEqual(number, request.build, 'Build number used twice');
      continue;
    }
    assert.ok(number < request.build, 'Build number already used, or lower');
    if (!isFinished(run, read)) continue;
    if (keptBack.has(number) && keptBack.get(number) === run.id) continue;
    const record = earlier.find((build) => build.number === Number(number));
    assert.ok(record, 'A finished build is missing in history');
    const { news } = JSON.parse(
      remote(read, approvalPath({ build: number }), run.head_sha)
    );
    assert.equal(checksumOf(record), news.sha256, 'History has other words');
  }
}

function remote(read, path, ref) {
  const file = read('contents/' + path + '?ref=' + ref);
  assert.equal(file.type, 'file');
  assert.equal(file.encoding, 'base64');
  return Buffer.from(file.content, 'base64').toString('utf8');
}

const github = {
  read: (path) => freshReleaseRead(['api', 'repos/' + REPOSITORY + '/' + path]),
  prove: requirePinnedSource,
  file: local,
  history: earlierBuilds,
};

/** Runs again in every job, so a wait for the certificate cannot outlast it. */
export function decide(env, { read, prove, file, history } = github) {
  const policy = file(POLICY);
  requirePolicy(policy);
  const request = requestFrom(env);
  const text = file(approvalPath(request));
  const tree = assertApproval(text, request);
  const dispatch = env.GITHUB_SHA;
  const source = request.source;
  const proof = prove({ app: 'desktop', source, dispatch });
  assert.ok(proof.ok && proof.source === source && proof.dispatch === dispatch);
  const workflow = '.github/workflows/' + WORKFLOW;
  assertWorkflow(request, remote(read, workflow, source), file(workflow));
  const commit = read('git/commits/' + source);
  assert.equal(commit.sha, source);
  assert.equal(commit.tree.sha, tree);
  const { news } = JSON.parse(text);
  assertRuns(request, env, read, history(news, request.build));
  for (const [name, jobs] of Object.entries(signers)) {
    const path = '.github/workflows/' + name;
    const contents = file(path);
    assert.equal(remote(read, path, 'main'), contents);
    for (const job of jobs) assertLock(contents, job);
  }
  assert.equal(remote(read, POLICY, 'main'), policy);
  assert.equal(remote(read, approvalPath(request), 'main'), text);
  assertApproval(text, request);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    decide(process.env);
  } catch {
    console.error(
      'Nightly approval, policy, history or required checks did not pass'
    );
    process.exitCode = 1;
  }
}
