import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { currentVersion } from './control-worker-version.mjs';
import { verifyBuildOutputSeal } from './cf-build-output-tree.mjs';
import {
  confirmPinnedRelease,
  freshReleaseRead,
  requirePinnedPublish,
  requirePinnedSource,
} from './pinned-source.mjs';
import {
  requireAppReleaseCi,
  requireMainDispatchPin,
} from './independent-release-ci.mjs';

const app = 'deploy-coordinator';
const root = 'apps/deploy-coordinator';
const read = (path) => JSON.parse(readFileSync(path, 'utf8'));
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();

export function tools(manifest, worker) {
  const version = /^\d+\.\d+\.\d+$/u;
  assert.equal(worker.packageManager, manifest.packageManager);
  assert.match(manifest.packageManager, /^bun@\d+\.\d+\.\d+$/u);
  const cf = worker.devDependencies.cf;
  assert.match(cf, version);
  return { bun: manifest.packageManager.slice(4), cf };
}

export function selection(env) {
  const source = env.REQUESTED_SHA;
  const dispatch = env.GITHUB_SHA;
  assert.equal(env.GITHUB_RUN_ATTEMPT, '1');
  assert.equal(env.INDEPENDENT_RELEASE, 'true');
  assert.match(source, /^[a-f0-9]{40}$/u);
  assert.match(dispatch, /^[a-f0-9]{40}$/u);
  if (env.GITHUB_REF !== 'refs/heads/main') assert.equal(source, dispatch);
  return { app, source, dispatch };
}

function select(env) {
  const pin = selection(env);
  requireMainDispatchPin(env, pin.dispatch, freshReleaseRead, {
    expectedScope: app,
  });
  requirePinnedSource(pin);
  requireAppReleaseCi({
    appDir: root,
    source: pin.source,
    gh: freshReleaseRead,
  });
  // Both checkouts must agree on the settings schema and artifact seal.
  git(
    'diff',
    '--quiet',
    pin.source,
    pin.dispatch,
    '--',
    'scripts/ci/fixtures/cf-worker-parity/deploy-coordinator.json',
    'scripts/ci/cf-worker-settings.mjs',
    'scripts/ci/cf-build-output-tree.mjs'
  );
  // Keep admission and recovery code at the dispatch revision. Only the
  // build, dependency lock and CLI come from the selected revision.
  git('switch', '--detach', pin.source);
  assert.equal(git('rev-parse', 'HEAD'), pin.source);
  const versions = tools(read('package.json'), read(root + '/package.json'));
  appendFileSync(env.GITHUB_OUTPUT, 'bun=' + versions.bun + '\n');
}

// The job holds the production concurrency group from entry through recovery.
// Re-read its status after the slow gate checks, then read the sole live version.
export async function currentClaim(
  env,
  gh = freshReleaseRead,
  active = currentVersion
) {
  const { source, dispatch } = selection(env);
  const id = env.GITHUB_RUN_ID;
  assert.match(id, /^[1-9][0-9]*$/u);
  assert.equal(env.GITHUB_JOB, 'deploy');
  const result = gh([
    'api',
    `repos/tutur3u/platform/actions/runs/${id}/attempts/1/jobs?per_page=100`,
  ]);
  assert.equal(result.jobs.length, result.total_count);
  const jobs = result.jobs.filter((job) => job.name === 'deploy');
  assert.equal(jobs.length, 1);
  const [job] = jobs;
  assert.equal(job.status, 'in_progress');
  assert.equal(job.conclusion, null);
  assert.equal(String(job.run_id), id);
  assert.equal(job.head_sha, dispatch);
  assert.equal(job.run_attempt, 1);
  const now = await active(app, env);
  assert.equal(now.deployment, env.PREVIOUS_DEPLOYMENT_ID);
  assert.equal(now.version, env.PREVIOUS_VERSION_ID);
  return { claim: { app, source, id: 'dc-' + id + '-1' }, live: now.source };
}

export async function destination(env, upload, claim, active = currentVersion) {
  const current = await active(app, env);
  assert.match(
    upload.version,
    /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u
  );
  assert.equal(current.version, upload.version);
  assert.equal(current.version, claim.version);
  assert.equal(current.deployment, claim.deployment);
  assert.equal(current.message, current.source);
  return { app, source: current.source, deploymentId: current.version };
}

export async function beforePublish(env, live) {
  const pin = selection(env);
  assert.equal(git('rev-parse', 'HEAD'), pin.source);
  const toolVersions = tools(
    read('package.json'),
    read(root + '/package.json')
  );
  assert.equal(
    execFileSync('bun', ['--version'], { encoding: 'utf8' }).trim(),
    toolVersions.bun
  );
  assert.equal(
    read(root + '/node_modules/cf/package.json').version,
    toolVersions.cf
  );
  verifyBuildOutputSeal(root, pin.source);
  const artifact = readFileSync(
    root + '/.cloudflare/output/tuturuuu-build-output-seal.json'
  );
  let observed;
  const receipt = await requirePinnedPublish({
    readCurrent: async () => {
      observed = await currentClaim(env);
      return observed;
    },
    ...pin,
    live,
    artifact,
    digest: env.SEAL_DIGEST,
    toolVersions,
    claim: { app, source: pin.source, id: 'dc-' + env.GITHUB_RUN_ID + '-1' },
  });
  assert.equal(observed?.live, live);
  assert.equal(observed.claim.id, receipt.claimId);
  writeFileSync(
    join(env.RUNNER_TEMP, 'coordinator-pin.json'),
    JSON.stringify(receipt),
    { flag: 'wx' }
  );
}

export async function confirm(env, live) {
  const path = join(env.RUNNER_TEMP, 'coordinator-pin.json');
  const receipt = read(path);
  assert.equal(receipt.source, env.REQUESTED_SHA);
  assert.equal(receipt.dispatch, env.GITHUB_SHA);
  assert.equal(receipt.claimId, 'dc-' + env.GITHUB_RUN_ID + '-1');
  const upload = read(
    join(env.RUNNER_TEMP, 'deploy-coordinator-settings-receipt.json')
  );
  const claim = read(
    join(env.RUNNER_TEMP, 'deploy-coordinator-settings-claim.json')
  );
  let observed;
  const verified = await confirmPinnedRelease({
    receipt,
    live,
    deploymentId: upload.version,
    readDestination: async () => {
      observed = await destination(env, upload, claim);
      return observed;
    },
  });
  assert.equal(observed?.source, receipt.source);
  writeFileSync(
    join(env.RUNNER_TEMP, 'coordinator-confirmed.json'),
    JSON.stringify({
      ...verified,
      deployment: claim.deployment,
      version: upload.version,
    }),
    { flag: 'wx' }
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  if (process.argv[2] === 'select') select(process.env);
  else {
    assert.equal(process.argv[2], 'digest');
    const seal = readFileSync(
      root + '/.cloudflare/output/tuturuuu-build-output-seal.json'
    );
    const digest = createHash('sha256').update(seal).digest('hex');
    appendFileSync(process.env.GITHUB_OUTPUT, 'digest=' + digest + '\n');
  }
}
