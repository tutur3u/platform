import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import {
  confirmPinnedRelease,
  freshReleaseRead,
  requirePinnedPublish,
} from '../ci/pinned-source.mjs';
import { localGit, readLedger } from '../app-version/allocate.mjs';

const app = 'mobile';
const repo = 'tutur3u/platform';

// The workflow concurrency group holds one main run through both store
// readbacks. Authenticate the current attempt, then bind it to the allocation.
export function claimForRun(env, gh, entries) {
  const source = env.SOURCE_SHA;
  const dispatch = env.GITHUB_SHA;
  assert.equal(env.GITHUB_REPOSITORY, repo);
  if (env.GITHUB_ACTIONS === 'true') {
    const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
    assert.equal(event.inputs.source_sha, source);
    assert.equal(
      event.inputs.mode,
      env.TESTFLIGHT_INTERNAL_ONLY === 'true'
        ? 'release_ios_internal'
        : 'release'
    );
  }
  assert.equal(env.GITHUB_REF, 'refs/heads/main');
  assert.equal(env.GITHUB_EVENT_NAME, 'workflow_dispatch');
  assert.match(env.GITHUB_RUN_ID, /^[1-9]\d*$/u);
  const run = gh(['api', `repos/${repo}/actions/runs/${env.GITHUB_RUN_ID}`]);
  assert.equal(run.repository.full_name, repo);
  assert.equal(run.head_repository.full_name, repo);
  assert.equal(run.path, '.github/workflows/mobile-deploy-stores.yaml');
  assert.equal(run.event, 'workflow_dispatch');
  assert.equal(run.head_branch, 'main');
  assert.equal(run.head_sha, dispatch);
  assert.equal(String(run.id), env.GITHUB_RUN_ID);
  assert.equal(String(run.run_attempt), env.GITHUB_RUN_ATTEMPT);
  assert.equal(run.status, 'in_progress');
  assert.equal(
    run.display_title,
    env.TESTFLIGHT_INTERNAL_ONLY === 'true'
      ? 'Mobile Store Deployment (release_ios_internal)'
      : `Mobile Store Deployment ${source} (release)`
  );
  const build = env.PIN_BUILD;
  const entry = ledgerEntry(entries, build);
  assert.equal(entry.sha, source);
  for (const item of entries) {
    if (item.internalOnly === true && entry.internalOnly !== true) continue;
    assert.ok(
      Number.isSafeInteger(item.build) && item.build <= entry.build,
      'Superseded store allocation'
    );
  }
  assert.equal(
    entry.internalOnly === true,
    env.TESTFLIGHT_INTERNAL_ONLY === 'true'
  );
  return {
    app,
    source,
    id: `${run.id}.${run.run_attempt}.${env.PIN_PLATFORM}.${build}`,
  };
}

function ledgerEntry(entries, number) {
  assert.match(number ?? '', /^[1-9]\d*$/u);
  const matches = entries.filter((item) => String(item.build) === number);
  assert.equal(
    matches.length,
    1,
    'Store build needs one verified ledger entry'
  );
  return matches[0];
}

const bundleId = 'com.tuturuuu.app.mobile';

function entries() {
  localGit.fetchLedger();
  const ledger = readLedger();
  return [...ledger.entries, ...ledger.internalEntries];
}

export function storeReaders(env, gh, readEntries, observe) {
  async function read() {
    const observed = await observe();
    assert.equal(observed.bundleId, bundleId);
    const ledger = readEntries();
    const entry = ledgerEntry(ledger, observed.build);
    assert.equal(
      entry.internalOnly === true,
      env.TESTFLIGHT_INTERNAL_ONLY === 'true'
    );
    const claim = claimForRun(env, gh, ledger);
    return { observed, entry, claim };
  }
  return {
    async readCurrent() {
      const { entry, claim } = await read();
      assert.ok(
        entry.build < Number(env.PIN_BUILD),
        'Duplicate or newer store build'
      );
      return { claim, live: entry.sha };
    },
    async readDestination() {
      const { entry, observed, claim } = await read();
      if (env.PIN_RECEIPT) assert.equal(claim.id, boundReceipt(env).claimId);
      assert.equal(observed.build, env.PIN_BUILD);
      return { app, source: entry.sha, digest: observed.digest };
    },
  };
}

export async function assertCurrent(receipt, readCurrent) {
  const { claim, live } = await readCurrent();
  assert.equal(claim.id, receipt.claimId);
  assert.equal(claim.app, receipt.app);
  assert.equal(claim.source, receipt.source);
  assert.equal(live, receipt.liveBefore);
}

export async function prepareStore({
  env,
  gh,
  readCurrent,
  artifact,
  toolVersions,
}) {
  const { claim, live } = await readCurrent();
  const receipt = await requirePinnedPublish({
    app,
    source: env.SOURCE_SHA,
    dispatch: env.GITHUB_SHA,
    gh,
    claim,
    live,
    artifact,
    digest: env.PIN_DIGEST,
    toolVersions,
    readCurrent,
  });
  await assertCurrent(receipt, readCurrent);
  return { ...receipt, platform: env.PIN_PLATFORM, build: env.PIN_BUILD };
}

export async function confirmStore({ receipt, readDestination }) {
  const destination = await readDestination();
  assert.equal(destination.app, receipt.app);
  assert.equal(destination.digest, receipt.digest);
  assert.equal(destination.source, receipt.source);
  const result = await confirmPinnedRelease({
    receipt,
    live: destination.source,
    readDestination,
  });
  return {
    ...result,
    destination,
    bundleId,
    build: receipt.build,
    platform: receipt.platform,
  };
}

function boundReceipt(env) {
  const receipt = JSON.parse(env.PIN_RECEIPT);
  assert.equal(receipt.ok, true);
  assert.equal(receipt.app, app);
  assert.equal(receipt.platform, env.PIN_PLATFORM);
  assert.equal(receipt.build, env.PIN_BUILD);
  assert.equal(receipt.dispatch, env.GITHUB_SHA);
  assert.equal(receipt.source, env.SOURCE_SHA);
  assert.equal(receipt.digest, env.PIN_DIGEST);
  return receipt;
}

// Reading the committed release outside the write edit avoids treating a
// staged track update as live. Creating a second edit can invalidate the first.
export async function guardPlayWrite(observe, promotion, env = process.env) {
  if (env.PIN_MOBILE !== 'true') {
    assert.ok(
      !env.GITHUB_WORKFLOW_REF?.includes('/mobile-deploy-stores.yaml@')
    );
    return;
  }
  const receipt = boundReceipt(env);
  assert.equal(receipt.platform, 'android');
  const { readCurrent } = storeReaders(env, freshReleaseRead, entries, observe);
  if (!promotion) return assertCurrent(receipt, readCurrent);
  const proof = JSON.parse(env.ANDROID_PROOF);
  assert.equal(proof.claimId, receipt.claimId);
  assert.equal(proof.liveAfter, receipt.source);
  assert.equal(proof.destination.digest, receipt.digest);
  assert.equal(proof.bundleId, bundleId);
  const observed = await observe();
  assert.equal(observed.bundleId, bundleId);
  assert.equal(observed.build, env.PIN_BUILD);
  const ledger = entries();
  assert.equal(ledgerEntry(ledger, observed.build).sha, receipt.source);
  assert.equal(claimForRun(env, freshReleaseRead, ledger).id, receipt.claimId);
}

export async function runStoreGate(env, phase) {
  assert.equal(env.PIN_MOBILE, 'true');
  assert.ok(['before', 'after'].includes(phase));
  // altool does not return a verified artifact digest or a build resource
  // identifier that this adapter can match to App Store Connect.
  assert.equal(
    env.PIN_PLATFORM,
    'android',
    'TestFlight upload proof unavailable'
  );
  const { observePlay } = await import('./play-beta.mjs');
  const { readCurrent, readDestination } = storeReaders(
    env,
    freshReleaseRead,
    entries,
    observePlay
  );
  const command = (bin, args) =>
    execFileSync(bin, args, { encoding: 'utf8' }).trim();
  assert.equal(command('git', ['rev-parse', 'HEAD']), env.SOURCE_SHA);
  if (phase === 'before') {
    const toolVersions = {
      node: process.versions.node,
      flutter: JSON.parse(command('flutter', ['--version', '--machine']))
        .frameworkVersion,
    };
    const receipt = await prepareStore({
      env,
      gh: freshReleaseRead,
      readCurrent,
      artifact: readFileSync(env.PIN_PATH),
      toolVersions,
    });
    appendFileSync(
      env.GITHUB_ENV,
      'PIN_RECEIPT=' + JSON.stringify(receipt) + '\n'
    );
  } else {
    const receipt = boundReceipt(env);
    const proof = await confirmStore({ receipt, readDestination });
    appendFileSync(
      env.GITHUB_STEP_SUMMARY,
      '\n    ' + JSON.stringify(proof) + '\n'
    );
    appendFileSync(env.GITHUB_OUTPUT, 'proof=' + JSON.stringify(proof) + '\n');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await runStoreGate(process.env, process.argv[2]);
