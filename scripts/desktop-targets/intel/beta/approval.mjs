import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { requirePinnedSource } from '../../../desktop-stable/pinned-source.mjs';
import { assertAlone } from '../../../desktop-dev/approval.mjs';
import { RELEASE } from '../../../desktop-stable/contract.mjs';

export const source = '01f67b744e4dcb198e8fdcba5f8e54cc2fa4988b';
/** The version that the reviewed Stable source makes. */
export const { version } = RELEASE;
export const image = 'Tuturuuu-macos-x64.dmg';
// Populated only after review of the public app fixes and the native receipts.
export const pin = Object.freeze({
  fixes: 'a69ab75c37dfb597abd56c4e7cc372412e51480da8950cc49494eaa00d4829c0',
  adapter: 'ec6c8da9ca5bdfd05bec4745978730ae4b07f09c55225e17e12680b422c6dac6',
  engineCommit: '380bde4795939f25fb4f4d16d7e34d0f9d50b131',
  // The commit of main that holds the proven engine. Main has moved on since.
  engineSource: '69340a2706803aff778bae1cf656f789d4f2bf17',
  engineTree: 'fa9f5a5b0b14fdac27c71cdab4ae22c36b68f76f',
  diagnosticRun: 52734422792,
  engineHash:
    'e3e1632227dadfa5194ec68e4cf11f8219ff76172f90e947f200278dadc69247',
  engineSize: 108326368,
  notices: 'c3b9bc12be86e96f33e788d899dc86d126de969756bdee0ef09bf0b1045f2c8f',
});
export const hash = (data) => createHash('sha256').update(data).digest('hex');
const env = process.env;
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();

function pinnedInputs() {
  for (const field of [pin.engineHash, pin.notices, pin.fixes, pin.adapter])
    assert.match(field, /^[0-9a-f]{64}$/u);
  for (const field of [pin.engineTree, pin.engineCommit, pin.engineSource])
    assert.match(field, /^[0-9a-f]{40}$/u);
  for (const n of [pin.diagnosticRun, pin.engineSize])
    assert(Number.isSafeInteger(n) && n > 0);
  for (const [name, digest] of [
    ['app-fixes.patch', pin.fixes],
    ['fixes.mjs', pin.adapter],
  ])
    assert.equal(hash(readFileSync('scripts/desktop-stable/' + name)), digest);
}

export function approvedInputs() {
  assert.equal(env.GITHUB_REPOSITORY, 'tutur3u/platform');
  assert.equal(env.GITHUB_EVENT_NAME, 'workflow_dispatch');
  assert.equal(env.GITHUB_REF, 'refs/heads/main');
  assert.equal(env.GITHUB_REF_PROTECTED, 'true');
  assert.equal(env.GITHUB_RUN_ATTEMPT, '1');
  assert.equal(env.GITHUB_ACTOR, 'vhpx');
  assert.equal(env.GITHUB_TRIGGERING_ACTOR, 'vhpx');
  assert.equal(env.RUNNER_ENVIRONMENT, 'github-hosted');
  assert.match(env.EXPECTED_SHA, /^[a-f0-9]{40}$/u);
  assert.equal(git('rev-parse', 'HEAD'), env.EXPECTED_SHA);
  pinnedInputs();
}

/** For the checks of a pull request, which approve, pack and sign nothing. */
export function checkedInputs() {
  assert.equal(env.INTEL_CHECKS, 'only');
  assert.equal(env.GITHUB_REPOSITORY, 'tutur3u/platform');
  assert.equal(env.GITHUB_EVENT_NAME, 'pull_request');
  assert.equal(env.GITHUB_RUN_ATTEMPT, '1');
  assert.equal(env.RUNNER_ENVIRONMENT, 'github-hosted');
  assert.match(env.INTEL_HEAD, /^[a-f0-9]{40}$/u);
  assert.equal(git('rev-parse', 'HEAD'), env.INTEL_HEAD);
  pinnedInputs();
}

async function read(path) {
  const res = await fetch(
    'https://api.github.com/repos/tutur3u/platform/' + path,
    {
      headers: {
        authorization: 'Bearer ' + env.GH_TOKEN,
        'cache-control': 'no-cache',
      },
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
    }
  );
  assert.equal(res.status, 200);
  return res.json();
}

export function checkApproval(context, stage, now = Date.now()) {
  const { INTEL_APPROVAL: text, INTEL_MODE: mode } = context;
  assert(['approve', 'sign', 'seal'].includes(stage));
  assert(['unsigned', 'sign'].includes(mode));
  if (stage !== 'approve') assert.equal(mode, 'sign');
  assert.equal(context.GITHUB_RUN_ATTEMPT, '1');
  assert.match(context.GITHUB_RUN_NUMBER, /^[1-9][0-9]*$/u);
  assert(Number.isSafeInteger(Number(context.GITHUB_RUN_NUMBER)));
  assert.match(context.EXPECTED_SHA, /^[a-f0-9]{40}$/u);
  assert.equal(hash(text), context.APPROVAL_SHA256);
  const { from, until, unsignedRun, logReviewed, ...request } =
    JSON.parse(text);
  if (mode === 'sign') {
    assert(Number.isSafeInteger(unsignedRun) && unsignedRun > 0);
    assert.equal(logReviewed, true);
  } else {
    assert.equal(unsignedRun, undefined);
    assert.equal(logReviewed, undefined);
  }
  assert.deepEqual(request, {
    schema: 1,
    target: 'darwin-x64',
    version,
    mode,
    number: Number(context.GITHUB_RUN_NUMBER),
    commit: context.EXPECTED_SHA,
    source,
    ...pin,
    publish: false,
  });
  for (const time of [from, until])
    assert.match(time, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/u);
  assert(Date.parse(from) <= now && now < Date.parse(until));
  assert(Date.parse(until) - Date.parse(from) <= 24 * 60 * 60 * 1000);
}

export async function qualify(
  context,
  get = read,
  rev = git,
  prove = requirePinnedSource
) {
  const { EXPECTED_SHA: source, GITHUB_SHA: dispatch } = context;
  assert.match(dispatch, /^[a-f0-9]{40}$/u);
  assert.match(source, /^[a-f0-9]{40}$/u);
  assert.equal(rev('rev-parse', 'HEAD'), source);
  const file = '.github/workflows/desktop-intel-beta.yaml';
  const tip = await get('contents/' + file + '?ref=' + dispatch);
  assert.equal(tip.type, 'file');
  assert.match(tip.sha, /^[a-f0-9]{40}$/u);
  assert.equal(rev('rev-parse', 'HEAD:' + file), tip.sha, 'Workflow changed');
  return prove({ app: 'desktop', source, dispatch });
}

/** The engine comes from an earlier commit of main, with exactly the proven files. */
export async function requireEngineSource(context, get = read) {
  const { engineSource, engineTree } = pin;
  const tree = await get('git/trees/' + engineSource + ':apps/lumen/app');
  assert.equal(tree.sha, engineTree, 'Another engine source');
  const range = engineSource + '...' + context.EXPECTED_SHA;
  const between = await get('compare/' + range + '?per_page=1');
  assert.equal(between.merge_base_commit.sha, engineSource);
  assert.equal(between.behind_by, 0, 'The engine is not from this history');
}

export async function requireUnsigned(context, get = read) {
  const { unsignedRun } = JSON.parse(context.INTEL_APPROVAL);
  const run = await get('actions/runs/' + unsignedRun);
  assert.equal(run.id, unsignedRun);
  assert.equal(run.path, '.github/workflows/desktop-intel-beta.yaml');
  assert.equal(run.head_branch, 'main');
  assert.equal(run.event, 'workflow_dispatch');
  assert.equal(run.run_attempt, 1);
  assert.equal(run.conclusion, 'success');
  assert.equal(
    run.display_title,
    'Intel Beta unsigned ' + context.EXPECTED_SHA
  );
  const listing = await get('actions/runs/' + unsignedRun + '/attempts/1/jobs');
  assert.equal(listing.total_count, 5);
  for (const [name, conclusion] of Object.entries({
    admit: 'success',
    approve: 'success',
    build: 'success',
    'Sign and notarize Intel Beta': 'skipped',
    verify: 'skipped',
  })) {
    const jobs = listing.jobs.filter((job) => job.name === name);
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].conclusion, conclusion);
  }
}

/** The step that builds the engine twice and tests it. A focused run has none. */
const PROOF = 'Compare two service builds and verify unsigned app refusal';

/** Only a full diagnostic of the pinned engine commit proves that engine. */
export async function requireEngineProof(get = read) {
  const { diagnosticRun, engineCommit } = pin;
  const run = await get('actions/runs/' + diagnosticRun);
  assert.equal(run.head_sha, engineCommit);
  assert.equal(run.path, '.github/workflows/desktop-intel-diagnostic.yaml');
  assert.equal(run.run_attempt, 1);
  assert.equal(run.conclusion, 'success');
  assert.equal(run.event, 'pull_request');
  const { total_count: count, jobs } = await get(
    'actions/runs/' + diagnosticRun + '/jobs'
  );
  assert.equal(count, 1);
  assert.equal(jobs[0].conclusion, 'success');
  const steps = jobs[0].steps.filter((step) => step.name === PROOF);
  assert.equal(steps.length, 1, 'Not a full diagnostic');
  assert.equal(steps[0].conclusion, 'success');
}

async function authorize() {
  const stage = process.argv[2];
  if (stage !== 'build') checkApproval(env, stage);
  approvedInputs();
  if (stage === 'approve')
    console.log(
      'Intel approval',
      env.INTEL_MODE,
      JSON.stringify(JSON.parse(env.INTEL_APPROVAL))
    );
  if (stage === 'seal') return checkApproval(env, stage);
  if (env.INTEL_MODE === 'sign' && stage !== 'build')
    await requireUnsigned(env);
  await requireEngineProof();
  await requireEngineSource(env);
  const evidence = await qualify(env);
  console.log(JSON.stringify(evidence));
  const own = await read('actions/runs/' + env.GITHUB_RUN_ID);
  assert.equal(own.path, '.github/workflows/desktop-intel-beta.yaml');
  assert.equal(own.head_sha, env.GITHUB_SHA);
  assert.equal(own.run_attempt, 1);
  assert.equal(String(own.id), env.GITHUB_RUN_ID);
  assert.equal(String(own.run_number), env.GITHUB_RUN_NUMBER);
  assert.equal(own.event, 'workflow_dispatch');
  assert.equal(own.head_branch, 'main');
  if (stage === 'sign') {
    assert.match(env.BUNDLE_SHA256, /^[a-f0-9]{64}$/u);
    await assertAlone(read, own.id);
    for (const status of [
      'in_progress',
      'queued',
      'requested',
      'waiting',
      'pending',
      'in_progress',
    ]) {
      const other = await read(
        'actions/workflows/desktop-dev-sign.yaml/runs?status=' + status
      );
      assert.equal(other.total_count, 0);
    }
  }
  if (stage !== 'build') checkApproval(env, stage);
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(['approve', 'build', 'sign', 'seal'].includes(process.argv[2]));
  await authorize();
}
