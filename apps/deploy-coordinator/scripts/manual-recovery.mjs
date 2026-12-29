// An explicit one-shot recovery in the coordinator publish queue. The run
// archive is evidence only. Never execute or extract a downloaded artifact.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import {
  captureAfter,
  compareSettings,
  settingsPlan,
} from '../../../scripts/ci/cf-worker-settings.mjs';
import { currentVersion } from '../../../scripts/ci/control-worker-release.mjs';
import {
  assertGitHubAncestor,
  requireMainDispatchPin,
} from '../../../scripts/ci/independent-release-ci.mjs';
import { freshReleaseRead } from '../../../scripts/ci/pinned-source.mjs';
import { health, pin, provider, restore } from './publication-recovery.mjs';

const REPO = 'tutur3u/platform';
const ACTIONS = `repos/${REPO}/actions`;
const WORKFLOW = '.github/workflows/deploy-coordinator-cloudflare.yaml';
const PREFIX = 'deploy-coordinator-settings-';
const ID = /^[1-9]\d{0,19}$/u;
const DIGEST = /^sha256:[a-f0-9]{64}$/u;
const LIMIT = 512 * 1024;

export function releaseEvidence(env, run, jobs, files) {
  assert.match(env.RELEASE_RUN_ID, ID);
  assert.notEqual(env.RELEASE_RUN_ID, env.GITHUB_RUN_ID);
  assert.equal(String(run.id), env.RELEASE_RUN_ID);
  assert.equal(run.repository.full_name, REPO);
  assert.equal(run.head_repository.full_name, REPO);
  assert.equal(run.head_branch, 'main');
  assert.match(env.RELEASED_SHA, /^[a-f0-9]{40}$/u);
  assert.match(run.head_sha, /^[a-f0-9]{40}$/u);
  // Older archives predate independent selection and used the run commit.
  assert.equal(files.baseline.dispatch ?? env.RELEASED_SHA, run.head_sha);
  assert.equal(run.event, 'workflow_dispatch');
  assert.ok([WORKFLOW, `${WORKFLOW}@refs/heads/main`].includes(run.path));
  assert.equal(run.run_attempt, 1);
  assert.equal(run.status, 'completed');
  const matches = jobs.filter((j) => j.name === 'deploy');
  assert.equal(matches.length, 1);
  const [job] = matches;
  assert.equal(job.run_id, run.id);
  assert.equal(job.status, 'completed');
  const outcome = (name) => {
    const steps = job.steps.filter((step) => step.name === name);
    assert.equal(steps.length, 1);
    return steps[0].conclusion;
  };
  assert.equal(
    outcome('Verify source and captured rollback target before publication'),
    'success'
  );
  assert.equal(outcome('Retain settings and rollback evidence'), 'success');
  assert.equal(
    outcome('Restore the exact previous version once on failed acceptance'),
    'skipped'
  );
  const published = outcome('Publish the exact artifact with its secrets');
  const claimed = outcome(
    'Bind this attempt to the active deployment and its predecessor'
  );
  const { before, baseline, receipt, claim, after } = files;
  const plan = pin(env, before);
  plan.tag = `dc-${env.RELEASE_RUN_ID}-1`;
  assert.deepEqual(baseline.plan, plan);
  assert.match(baseline.source, /^[a-f0-9]{40}$/u);
  const expected = {
    deployment: env.LIVE_DEPLOYMENT,
    version: env.LIVE_VERSION,
  };
  for (const value of Object.values(expected))
    assert.match(value, /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u);
  assert.notEqual(expected.deployment, plan.previous.deployment);
  assert.notEqual(expected.version, plan.previous.version);
  const incomplete = env.RECOVERY_REASON === 'unconfirmed';
  const conclusion = incomplete ? 'failure' : 'success';
  assert.equal(run.conclusion, conclusion);
  assert.equal(job.conclusion, conclusion);
  const keys = ['before', 'baseline'];
  if (published === 'success' || Object.hasOwn(files, 'receipt')) {
    assert.deepEqual(receipt, { version: expected.version });
    keys.push('receipt');
  }
  if (incomplete) {
    // Missing CLI output alone never authorizes a write. restore() still
    // proves the provider tag, SHA, exact deployment and direct predecessor.
    assert.ok(
      (published === 'failure' && claimed === 'skipped') ||
        (published === 'success' && claimed === 'failure')
    );
  } else {
    assert.ok(['RB-3', 'RB-4'].includes(env.RECOVERY_REASON));
    assert.equal(published, 'success');
    assert.equal(claimed, 'success');
    assert.deepEqual(claim, expected);
    assert.deepEqual(files.health, { ok: true });
    compareSettings(before, after);
    assertTraffic(after, expected);
    keys.push('claim', 'after', 'health');
  }
  assert.deepEqual(Object.keys(files).sort(), keys.sort());
  return {
    plan,
    before,
    claim: expected,
    source: baseline.source,
    digest: env.SETTINGS_DIGEST,
    reason: env.RECOVERY_REASON,
    recoveryRun: env.GITHUB_RUN_ID,
  };
}

function assertTraffic(snapshot, expected) {
  assert.deepEqual(snapshot.rollback, [
    {
      id: expected.deployment,
      versions: [{ version_id: expected.version, percentage: 100 }],
    },
  ]);
}

export function verifyArchive(env, listing, bytes) {
  assert.equal(listing.total_count, 1);
  assert.equal(listing.artifacts.length, 1);
  const [artifact] = listing.artifacts;
  assert.equal(artifact.name, PREFIX + env.RELEASED_SHA);
  assert.match(String(artifact.id), ID);
  assert.equal(artifact.expired, false);
  assert.ok(artifact.size_in_bytes > 0 && artifact.size_in_bytes <= LIMIT);
  assert.match(env.SETTINGS_DIGEST, DIGEST);
  assert.equal(artifact.digest, env.SETTINGS_DIGEST);
  const zip = bytes(artifact.id);
  assert.equal(
    `sha256:${createHash('sha256').update(zip).digest('hex')}`,
    artifact.digest
  );
  return zip;
}

function unpack(zip, dir) {
  const path = join(mkdtempSync(join(dir, 'coordinator-')), 'archive.zip');
  writeFileSync(path, zip, { flag: 'wx', mode: 0o600 });
  const unzip = (...args) =>
    execFileSync('unzip', args, {
      maxBuffer: LIMIT,
      timeout: 5000,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      env: { PATH: process.env.PATH },
    });
  const names = unzip('-Z1', path).trimEnd().split('\n');
  assert.ok(names.length <= 6 && new Set(names).size === names.length);
  const files = {};
  for (const name of names) {
    const [, key] =
      /^deploy-coordinator-settings-(before|baseline|receipt|claim|after|health)\.json$/u.exec(
        name
      );
    files[key] = JSON.parse(unzip('-p', path, name));
  }
  return files;
}

export function reservation(env, listing, reserved) {
  const count = reserved ? 1 : 0;
  assert.equal(listing.total_count, count);
  assert.equal(listing.artifacts.length, count);
  if (reserved) {
    const [intent] = listing.artifacts;
    assert.match(env.RESERVATION_ID, ID);
    assert.equal(String(intent.id), env.RESERVATION_ID);
    assert.equal(intent.expired, false);
    assert.equal(
      intent.name,
      `deploy-coordinator-intent-${env.RELEASE_RUN_ID}`
    );
  }
}

export function recoveryHistory(env, run, gh = freshReleaseRead) {
  requireMainDispatchPin(env, env.GITHUB_SHA, gh);
  assertGitHubAncestor(env.RELEASED_SHA, run.head_sha, gh);
  assertGitHubAncestor(run.head_sha, env.GITHUB_SHA, gh);
}

function load(env, reserved) {
  assert.match(env.RELEASE_RUN_ID, ID);
  const get = (path) => freshReleaseRead(['api', `${ACTIONS}/${path}`]);
  assert.match(env.RELEASED_SHA, /^[a-f0-9]{40}$/u);
  const release = `runs/${env.RELEASE_RUN_ID}`;
  const run = get(release);
  const jobs = get(`${release}/jobs?per_page=100`);
  assert.equal(jobs.total_count, jobs.jobs.length);
  const zip = verifyArchive(
    env,
    get(`${release}/artifacts?name=${PREFIX}${env.RELEASED_SHA}`),
    (id) =>
      execFileSync('gh', ['api', `${ACTIONS}/artifacts/${id}/zip`], {
        maxBuffer: LIMIT,
        timeout: 20_000,
        stdio: ['ignore', 'pipe', 'ignore'],
        env: { PATH: env.PATH, GH_TOKEN: env.GH_TOKEN },
      })
  );
  const evidence = releaseEvidence(
    env,
    run,
    jobs.jobs,
    unpack(zip, env.RUNNER_TEMP)
  );
  reservation(
    env,
    get(`artifacts?name=deploy-coordinator-intent-${env.RELEASE_RUN_ID}`),
    reserved
  );
  recoveryHistory(env, run);
  return evidence;
}

async function main(mode, env) {
  assert.ok(['prepare', 'restore'].includes(mode));
  const path = (key) => join(env.RUNNER_TEMP, `${PREFIX}${key}.json`);
  const record = (key, data) =>
    writeFileSync(path(key), JSON.stringify(data), { mode: 0o600, flag: 'wx' });
  const evidence = load(env, mode === 'restore');
  if (mode === 'prepare') return record('intent', evidence);
  assert.deepEqual(JSON.parse(readFileSync(path('intent'), 'utf8')), evidence);
  const { before, plan, claim, source } = evidence;
  const settings = () =>
    captureAfter({
      plan: settingsPlan(
        JSON.parse(
          readFileSync(
            'scripts/ci/fixtures/cf-worker-parity/deploy-coordinator.json',
            'utf8'
          )
        )
      ),
      accountId: env.CLOUDFLARE_ACCOUNT_ID,
      token: env.CLOUDFLARE_API_TOKEN,
    });
  const live = await settings();
  compareSettings(before, live);
  assertTraffic(live, claim);
  record('live', live);
  requireMainDispatchPin(env, env.GITHUB_SHA, freshReleaseRead);
  const read = () => currentVersion('deploy-coordinator', env);
  await restore(plan, claim, source, {
    request: provider(env),
    record,
    read,
    sleep,
  });
  const ok = await health();
  record('restored-health', { ok });
  const restored = await settings();
  record('restored', restored);
  compareSettings(before, restored);
  const active = await read();
  assert.deepEqual(
    active,
    JSON.parse(readFileSync(path('restore-verified'), 'utf8'))
  );
  assertTraffic(restored, active);
  assert.ok(ok);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    await main(process.argv[2], process.env);
  } catch {
    console.error(
      'Emergency recovery unconfirmed. Reconcile before any further action.'
    );
    process.exitCode = 1;
  }
}
