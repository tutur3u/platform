// Publish the already restored, exact-source Tasks archive. Keep the canonical
// route and Worker settings intact and put the candidate behind a 0% override.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import {
  matchesTasksPublicationSmoke,
  runSmoke,
} from '../native-cutover/smoke-checks.mjs';
import {
  assertExactCandidate,
  assertRequiredBindings,
  deleteTasksVersion,
  inheritanceSource,
  uploadTasksVersion,
} from './tasks-cf-upload.mjs';
import {
  freshIdentityFetch,
  qualifyTasksPreview,
} from './tasks-preview-qualification.mjs';
import { waitForTasksPreview } from './tasks-preview-readback.mjs';
import { RollbackRefusedError } from './rollback-floor-guard.mjs';
import { guardTasksRollback } from './tasks-rollback-guard.mjs';
import {
  assertTasksNotStopped,
  requireTasksForward,
  tasksGuardedUpload,
  tasksReleaseFence,
} from './tasks-release-fence.mjs';

const origin = 'https://tasks.tuturuuu.com';
const worker = 'tuturuuu-tasks';
const sourceSha = process.env.TASKS_SOURCE_SHA;
const account = process.env.CLOUDFLARE_ACCOUNT_ID;
const directory = process.env.TASKS_PUBLICATION_DIR;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;
const sha = /^[0-9a-f]{40}$/u;
assert.match(sourceSha ?? '', sha, 'Tasks source SHA required');
const fence = tasksReleaseFence(process.env, sourceSha);
const token = process.env.CLOUDFLARE_API_TOKEN;
assert.match(account ?? '', /^[0-9a-f]{32}$/u, 'Cloudflare account required');
assert.ok(token && directory, 'Tasks publication directory and token required');
const deploymentsPath = `/workers/scripts/${worker}/deployments`;
const receiptPath = join(directory, 'receipt.json');
// Versions this run uploaded; the only ones its cleanup may delete.
const created = new Set();

async function provider(path, data, signal) {
  const url = `https://api.cloudflare.com/client/v4/accounts/${account}${path}`;
  const response = await fetch(url, {
    method: data ? 'POST' : 'GET',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: data && JSON.stringify(data),
    redirect: 'error',
    signal: AbortSignal.any([
      AbortSignal.timeout(15_000),
      ...(signal ? [signal] : []),
    ]),
  });
  const body = await response.json();
  assert.ok(
    response.ok && body.success,
    `Cloudflare ${data ? 'POST' : 'GET'} ${path} failed (HTTP ${response.status}, codes ${body.errors?.map(({ code }) => code).join(',')})`
  );
  return body.result;
}

async function readDeployments(signal) {
  const { deployments } = await provider(deploymentsPath, undefined, signal);
  assert.ok(Array.isArray(deployments), 'Unreadable Tasks deployment history');
  assert.match(deployments[0]?.id ?? '', uuid, 'No active Tasks deployment');
  return deployments;
}

async function activeDeployment(signal) {
  const [active] = await readDeployments(signal);
  return active;
}

function save(receipt) {
  const pending = receiptPath + '.pending';
  writeFileSync(pending, JSON.stringify(receipt, null, 2) + '\n', {
    mode: 0o600,
  });
  renameSync(pending, receiptPath);
}

function request(version, fetcher = fetch) {
  return (url, init = {}) => {
    const uncached = new URL(url);
    assert.equal(uncached.origin, origin);
    if (uncached.pathname === '/api/build-info') {
      uncached.searchParams.set('_tasks_release_check', randomUUID());
    }
    const headers = new Headers(init.headers);
    headers.set('cache-control', version ? 'no-cache, no-store' : 'no-cache');
    if (version) {
      headers.set(
        'Cloudflare-Workers-Version-Overrides',
        `${worker}="${version}"`
      );
    }
    const timeout = AbortSignal.timeout(8_000);
    return fetcher(uncached, {
      ...init,
      headers,
      ...(version && { cache: 'no-store' }),
      redirect: 'manual',
      signal: init.signal ? AbortSignal.any([init.signal, timeout]) : timeout,
    });
  };
}

async function buildSha(version) {
  const response = await request(version)(`${origin}/api/build-info`);
  assert.equal(response.status, 200, 'Tasks build-info HTTP status');
  assert.equal(response.headers.get('x-tuturuuu-runtime'), 'native');
  const { commitHash, appName } = await response.json();
  assert.equal(appName, 'tasks');
  assert.match(commitHash ?? '', sha, 'Serving Tasks source SHA');
  return commitHash;
}

async function waitForSha(expected, version) {
  for (let attempt = 0; attempt < 12; attempt++) {
    try {
      if ((await buildSha(version)) === expected) return;
    } catch (error) {
      console.warn(`Tasks build identity probe: ${error.message}`);
    }
    await delay(5_000);
  }
  throw new Error(`Tasks did not serve ${expected} at the expected route`);
}

async function smoke(fetcher = request()) {
  const report = await runSmoke(
    { origin, app: 'tasks', expectRuntime: 'native' },
    fetcher
  );
  for (const result of report.results) {
    console.log(
      `${result.name}: ${result.status ?? '-'} ${result.ttfbMs ?? '-'}ms ${result.failures.join(', ')}`
    );
  }
  return report;
}

function servesOnly(deployment, version) {
  return (
    deployment.versions?.length === 1 &&
    deployment.versions[0].version_id === version &&
    deployment.versions[0].percentage === 100
  );
}

async function setTraffic(receipt, phase, versions, expectedId) {
  if (phase === 'activate') {
    await waitForTasksPreview(
      activeDeployment,
      receipt.previousDeployment,
      expectedId
    );
    if (!fence) {
      const ref = execFileSync(
        'git',
        ['ls-remote', '--exit-code', 'origin', 'refs/heads/production'],
        { encoding: 'utf8', timeout: 30_000 }
      ).trim();
      assert.equal(
        ref,
        `${sourceSha}\trefs/heads/production`,
        'Production ref advanced before Tasks activation'
      );
    }
  } else {
    if (phase === 'rollback') fence?.recovery();
    const active = await activeDeployment();
    assert.equal(active.id, expectedId, 'Active Tasks deployment changed');
  }
  if (phase !== 'rollback') fence?.forward();
  assertTasksNotStopped();
  return provider(deploymentsPath, {
    strategy: 'percentage',
    versions: versions.map(([version_id, percentage]) => ({
      version_id,
      percentage,
    })),
    annotations: { 'workers/message': `${receipt.operation}:${phase}` },
  });
}

async function verifyRestore(receipt) {
  assert.match(receipt.rollbackDeployment, uuid);
  assert.match(receipt.rollbackFromDeployment, uuid);
  assert.ok(
    receipt.rollbackBy === 'publish' || receipt.rollbackBy === 'reconcile',
    'Tasks restore step is missing from the receipt'
  );
  const signal = AbortSignal.timeout(10_000);
  let [active, predecessor] = await readDeployments(signal);
  // A stale list can still start with the deployment the restore replaced.
  for (
    let retry = 0;
    retry < 2 && active.id === receipt.rollbackFromDeployment;
    retry++
  ) {
    await delay(1_000, undefined, { signal });
    [active, predecessor] = await readDeployments(signal);
  }
  assert.equal(
    active.id,
    receipt.rollbackDeployment,
    'Tasks restore deployment changed'
  );
  assert.equal(
    predecessor?.id,
    receipt.rollbackFromDeployment,
    'Tasks restore predecessor changed'
  );
  assert.equal(
    active.annotations?.['workers/message'],
    `${receipt.operation}:rollback`,
    'Tasks restore annotation changed'
  );
  assert.ok(
    servesOnly(active, receipt.previousVersion),
    'Tasks restore does not serve only the previous version at 100%'
  );
}

async function confirmRestore(receipt) {
  await waitForSha(receipt.previousSha);
  await verifyRestore(receipt);
  receipt.rollbackVerified = true;
  save(receipt);
}

async function rollback(step) {
  let receipt;
  try {
    receipt = JSON.parse(readFileSync(receiptPath, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  assert.equal(
    receipt.sourceSha,
    sourceSha,
    'Rollback receipt source mismatch'
  );
  assert.match(receipt.operation, /^tasks:[0-9a-f-]+$/u);
  assert.match(receipt.previousVersion, uuid);
  assert.match(receipt.previousSha, sha);
  if (!receipt.candidateVersion) return;

  if (receipt.rollbackDeployment !== undefined) {
    await verifyRestore(receipt);
    if (receipt.rollbackVerified !== true) await confirmRestore(receipt);
    console.log(
      `Tasks version ${receipt.previousVersion} was restored by the ${receipt.rollbackBy} step`
    );
    return;
  }

  const active = await activeDeployment();
  const message = active.annotations?.['workers/message'];
  if (
    message !== `${receipt.operation}:preview` &&
    message !== `${receipt.operation}:activate`
  ) {
    assert.ok(
      !receipt.previewDeployment &&
        !receipt.deployment &&
        active.id === receipt.previousDeployment &&
        servesOnly(active, receipt.previousVersion),
      'Tasks deployment has another owner. Check the retained receipt.'
    );
    return;
  }
  assert.ok(
    active.versions.some(
      ({ version_id }) => version_id === receipt.candidateVersion
    ),
    'Active deployment does not contain the Tasks candidate'
  );
  // GH-446 (E17/E46): moving traffic back needs a pre-image at or after the
  // floor that binds the signer. A refusal keeps the candidate serving.
  try {
    await guardTasksRollback({
      active,
      receipt,
      env: process.env,
      readVersion: (id) =>
        provider(`/workers/scripts/${worker}/versions/${id}`),
    });
  } catch (error) {
    if (!(error instanceof RollbackRefusedError)) throw error;
    receipt.rollbackRefused = error.message;
    save(receipt);
    console.error(error.message);
    process.exitCode = 1;
    return;
  }
  const restored = await setTraffic(
    receipt,
    'rollback',
    [[receipt.previousVersion, 100]],
    active.id
  );
  assert.match(restored.id ?? '', uuid);
  receipt.rollbackDeployment = restored.id;
  receipt.rollbackFromDeployment = active.id;
  receipt.rollbackBy = step;
  save(receipt);
  await confirmRestore(receipt);
  console.log(
    `Restored Tasks version ${receipt.previousVersion} in the ${step} step`
  );
}

async function latestVersion() {
  const { items } = await provider(`/workers/scripts/${worker}/versions`);
  assert.ok(Array.isArray(items) && items.length > 0, 'No Tasks versions');
  for (const item of items) assert.ok(Number.isInteger(item.number));
  const latest = items.reduce((a, b) => (b.number > a.number ? b : a));
  assert.match(latest.id ?? '', uuid);
  return latest;
}

async function upload(receipt, previousVersion) {
  const source = await inheritanceSource({
    servingVersion: previousVersion,
    latestVersion,
    read: provider,
  });
  const { id, number } = source;
  // The candidate must directly follow this version; see publish().
  receipt.inheritedFrom = { id, number };
  if (source.superseded) receipt.supersededLeftover = id;
  save(receipt);
  const latest = await provider(`/workers/scripts/${worker}/versions/${id}`);
  // A leftover candidate's vars were never verified; take them from the
  // serving version instead. Secrets inherit from the latest version.
  const varBindings = source.superseded
    ? (await provider(`/workers/scripts/${worker}/versions/${previousVersion}`))
        .resources?.bindings
    : latest.resources?.bindings;
  const publishOutput =
    fence &&
    tasksGuardedUpload({
      directory,
      env: process.env,
      gate: {
        account,
        token,
        reserve: fence.lease,
        revalidate: fence.forward,
        verifyDeployment: async () =>
          assert.equal(
            (await activeDeployment()).id,
            receipt.previousDeployment,
            'Active Tasks deployment changed before upload'
          ),
      },
    });
  try {
    return await uploadTasksVersion(
      {
        destination: join(directory, 'cf-output'),
        servingVersion: previousVersion,
        latestBindings: latest.resources?.bindings,
        varBindings,
        sourceSha,
      },
      {
        publishOutput,
        beforeWrite: assertTasksNotStopped,
        onUploaded(version) {
          created.add(version);
          receipt.uploadedVersion = version;
          save(receipt);
        },
      }
    );
  } catch (error) {
    // An uploaded version that failed verification never received traffic.
    // Removal is best effort and only for the version this run uploaded.
    if (receipt.uploadedVersion)
      discardCandidate(receipt, receipt.uploadedVersion);
    throw error;
  }
}

/**
 * Best effort, and only for a version this run uploaded. The just-uploaded
 * version is the Worker's latest, which Cloudflare refuses to delete; the next
 * upload supersedes it.
 */
function discardCandidate(receipt, version) {
  try {
    assertTasksNotStopped();
    const result = deleteTasksVersion(version, { created });
    if (result.deleted) receipt.deletedCandidate = version;
    else receipt.supersededCandidate = version;
  } catch (error) {
    console.error(
      `Could not delete Tasks candidate ${version}: ${error.message}`
    );
    receipt.undeletedCandidate = version;
  }
  save(receipt);
}

async function publish() {
  // Reserve the rest of the 22-minute step for activation, observation and recovery.
  const qualificationDeadline = performance.now() + 8 * 60_000;
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  // Reserve this operation before an upload. An interrupted operation is
  // reconciled from its existing receipt before a new directory is used.
  const active = await activeDeployment();
  const previousVersion = active.versions?.[0]?.version_id;
  assert.ok(
    servesOnly(active, previousVersion),
    'Tasks needs one rollback version at 100%'
  );
  assert.match(previousVersion, uuid);
  const previousSha = await buildSha(previousVersion);
  await requireTasksForward({ previousSha, sourceSha });
  const receipt = {
    sourceSha,
    previousSha,
    previousVersion,
    previousDeployment: active.id,
    operation: `tasks:${randomUUID()}`,
  };
  writeFileSync(receiptPath, JSON.stringify(receipt, null, 2) + '\n', {
    flag: 'wx',
    mode: 0o600,
  });
  const baseline = await smoke();
  receipt.baseline = baseline.results;
  save(receipt);

  if (
    previousSha === sourceSha &&
    matchesTasksPublicationSmoke(baseline, baseline)
  ) {
    assert.equal((await activeDeployment()).id, active.id);
    assert.equal(await buildSha(), sourceSha);
    console.log(`Tasks already serves qualified version ${previousVersion}`);
    return;
  }

  // The candidate is strictly the version this run uploaded for the pinned
  // source; there is no override and "latest" is never a candidate.
  const candidate = await upload(receipt, previousVersion);
  assert.match(candidate, uuid);
  assert.ok(created.has(candidate), 'Tasks candidate was not uploaded here');
  receipt.candidateVersion = candidate;
  save(receipt);
  const version = await provider(
    `/workers/scripts/${worker}/versions/${candidate}`
  );
  try {
    assertExactCandidate(version, {
      uploadedId: candidate,
      sourceSha,
      servingVersion: previousVersion,
      inheritedFrom: receipt.inheritedFrom,
    });
  } catch (error) {
    // Another upload or secret change may have come in between, so this
    // candidate's carried-forward vars and inherited secrets may not belong
    // together. Try to remove it; it is never left as a candidate.
    if (error.code === 'TASKS_INTERLEAVED_UPLOAD')
      discardCandidate(receipt, candidate);
    throw error;
  }
  assertRequiredBindings(version);

  const preview = await setTraffic(
    receipt,
    'preview',
    [
      [previousVersion, 100],
      [candidate, 0],
    ],
    active.id
  );
  const stagedAt = performance.now();
  assert.match(preview.id ?? '', uuid);
  receipt.previewDeployment = preview.id;
  save(receipt);
  receipt.previewEvidence = [];
  const preflight = await qualifyTasksPreview({
    origin,
    worker,
    sourceSha,
    previousSha,
    version: candidate,
    previousVersion,
    stagedAt,
    endsAt: Math.min(
      qualificationDeadline,
      performance.now() + (fence?.previewTimeRemaining() ?? Infinity)
    ),
    fetchIdentity: request(candidate, freshIdentityFetch),
    fetchSmoke: request(candidate),
    runSmoke: smoke,
    smokeMatches: (report) => matchesTasksPublicationSmoke(report, baseline),
    record(entry) {
      receipt.previewEvidence.push(entry);
      save(receipt);
    },
  });
  receipt.preview = preflight.results;
  save(receipt);

  const deployed = await setTraffic(
    receipt,
    'activate',
    [[candidate, 100]],
    preview.id
  );
  assert.match(deployed.id ?? '', uuid);
  receipt.deployment = deployed.id;
  receipt.observations = [];
  save(receipt);
  await waitForSha(sourceSha);

  const start = performance.now();
  let consecutiveSlow = 0;
  for (let minute = 0; minute <= 10; minute++) {
    await delay(Math.max(0, start + minute * 60_000 - performance.now()));
    const report = await smoke();
    assert.equal((await activeDeployment()).id, deployed.id);
    assert.equal(await buildSha(), sourceSha);
    receipt.observations.push(report.results);
    save(receipt);
    assert.ok(
      matchesTasksPublicationSmoke(report, baseline),
      'Canonical Tasks smoke failed'
    );
    const slow = report.results.some(
      ({ ttfbMs }, index) =>
        ttfbMs > Math.max(2000, 3 * (baseline.results[index].ttfbMs ?? 0))
    );
    consecutiveSlow = slow ? consecutiveSlow + 1 : 0;
    assert.ok(
      consecutiveSlow < 2,
      'Tasks route latency regressed in consecutive probes'
    );
  }
  console.log(`Tasks ${sourceSha} is serving version ${candidate}`);
}

const operation = process.argv[2];
if (operation === 'publish') {
  try {
    await publish();
  } catch (error) {
    console.error(error.message);
    await rollback('publish');
    process.exitCode = 1;
  }
} else if (operation === 'rollback') {
  await rollback('reconcile');
} else {
  throw new Error('Expected publish or rollback');
}
