// The protected workflow supplies verified facts, never dispatch inputs as evidence.
// Selection is pure. The caller reserves the returned keys atomically and rechecks
// the source and approval before every privileged job.
import assert from 'node:assert/strict';

export const stableCronUtc = '0 3 * * 3';

// 10:00 Wednesday in Vietnam. Late runners may catch up that same local day.
export function stableSlot(now) {
  assert.ok(Number.isSafeInteger(now) && now > 0);
  const day = new Date(now);
  const slot = day.setUTCHours(3, 0, 0, 0);
  if (day.getUTCDay() !== 3 || now < slot || now >= slot + 14 * hour)
    return null;
  return slot;
}

export const cadenceHours = Object.freeze({ canary: 2, nightly: 24 });
const targets = ['macos-arm64', 'macos-x64', 'linux-x64', 'windows-x64'];
const channels = ['dev', 'canary', 'nightly', 'stable'];
const sha = /^[a-f0-9]{40}$/u;
const digest = /^[a-f0-9]{64}$/u;
const version = /^\d+(?:\.\d+){1,4}$/u;
const hour = 3_600_000;

function checkIdentity(build, historical = false) {
  assert.ok(channels.includes(build.channel), 'Unknown channel');
  assert.ok(
    typeof build.os === 'string' &&
      typeof build.arch === 'string' &&
      targets.includes(build.os + '-' + build.arch),
    'Unknown target'
  );
  assert.match(build.sha, sha);
  assert.match(
    build.version,
    build.channel === 'dev' ? /^[1-9][0-9]*$/u : version
  );
  assert.match(build.engineSha256, digest);
  assert.match(build.build, /^[1-9][0-9]{0,15}$/u);
  assert.ok(
    historical ||
      (build.build !== '27010101' &&
        !build.version.split('.').includes('27010101')),
    'Withdrawn Nightly'
  );
}

function key(build) {
  return [build.channel, build.os, build.arch].join('/');
}

function sameSource(build, proof) {
  for (const field of [
    'sha',
    'os',
    'arch',
    'engineSha256',
    'checkpointSha256',
    'releaseBuild',
    'releaseVersion',
  ]) {
    assert.equal(proof[field], build[field], 'Wrong ' + field);
  }
}

// The protected caller verifies the content digest of the target manifest
// (Dev source, engine source, runtime, toolchain and neutral inputs). The
// pre-sign engine digest is common. Re-signing can change the installed bytes.
function requireCheckpoint(build, checkpoint) {
  // Public identity follows Dev. Native updater counters remain channel-local.
  assert.match(build.releaseBuild, /^[1-9][0-9]{0,15}$/u);
  assert.match(build.releaseVersion, /^\d+\.\d+\.\d+\.\d{6}\.\d{4}$/u);
  if (build.channel === 'dev') assert.equal(build.build, build.releaseBuild);
  if (build.channel === 'stable') {
    assert.equal(
      build.version,
      build.releaseVersion.split('.').slice(0, 3).join('.'),
      'Stable version must match the Dev release'
    );
  }
  assert.match(build.checkpointSha256, digest);
  assert.equal(checkpoint.verified, true, 'Unverified Dev checkpoint');
  sameSource(build, checkpoint);
}

function sameBuild(build, proof) {
  sameSource(build, proof);
  assert.equal(proof.channel, build.channel, 'Wrong channel');
  assert.equal(proof.version, build.version, 'Wrong version');
  assert.equal(proof.build, build.build, 'Wrong build');
}

function requireApproval(build, approval, action, now) {
  sameBuild(build, approval);
  assert.equal(approval.action, action, 'Wrong approval');
  assert.equal(approval.approved, true);
  assert.ok(
    Number.isSafeInteger(approval.validFrom) &&
      Number.isSafeInteger(approval.until) &&
      approval.validFrom <= now &&
      now < approval.until,
    'Inactive approval'
  );
}

function compareVersions(a, b) {
  const parts = (v) => {
    assert.match(v, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/u);
    return v.split('.').map(BigInt);
  };
  const left = parts(a);
  const right = parts(b);
  for (let i = 0; i < 3; i++) {
    if (left[i] !== right[i]) return left[i] > right[i] ? 1 : -1;
  }
  return 0;
}

// Protected caller supplies all published versions for one platform, including
// withdrawn ones. Never silently fall back when the newest is unavailable.
export function latestNightly(target, catalog) {
  assert.equal(catalog.complete, true, 'Incomplete Nightly catalog');
  assert.ok(Array.isArray(catalog.items));
  let latest = null;
  const versions = new Set();
  const builds = new Set();
  for (const item of catalog.items) {
    checkIdentity(item, true);
    assert.equal(item.os, target.os);
    assert.equal(item.arch, target.arch);
    assert.equal(item.channel, 'nightly');
    assert.equal(item.published, true);
    assert.equal(item.version.split('.')[2], item.build);
    compareVersions(item.version, '0.0.0');
    assert.ok(
      !versions.has(item.version) && !builds.has(item.build),
      'Duplicate Nightly'
    );
    versions.add(item.version);
    builds.add(item.build);
    if (!latest || compareVersions(item.version, latest.version) > 0)
      latest = item;
  }
  if (!latest) return null;
  checkIdentity(latest);
  assert.match(latest.artifactSha256, digest);
  requireNightlyProof(latest);
  return latest;
}

// Only a verified, available Nightly of the same app source and pinned engine
// can be promoted. Stable is repackaged and verified under its own identity.
function requirePromotion(build, facts) {
  const { nightly, promotion } = facts;
  requireApproval(build, promotion, 'promote', facts.now);
  checkIdentity(nightly);
  sameSource(build, nightly);
  assert.equal(nightly.channel, 'nightly');
  assert.equal(nightly.version, promotion.nightlyVersion);
  assert.equal(nightly.build, promotion.nightlyBuild);
  assert.match(nightly.artifactSha256, digest);
  assert.equal(nightly.artifactSha256, promotion.nightlyArtifactSha256);
  requireNightlyProof(nightly);
  if (facts.trigger === 'promotion') {
    const slot = stableSlot(facts.now);
    assert.ok(
      slot && slot === facts.scheduledAt,
      'Outside Wednesday release slot'
    );
    assert.equal(facts.clockOwner, true, 'Inactive scheduler');
    assert.equal(facts.enabled, true, 'Release disabled');
    const latest = latestNightly(build, facts.catalog);
    assert.ok(latest, 'No published Nightly');
    sameBuild(nightly, latest);
    assert.equal(nightly.artifactSha256, latest.artifactSha256);
    assert.equal(nightly.published, true);
    assert.ok(compareVersions(build.version, '0.0.0') > 0);
    const prior = facts.history.lastPublished;
    if (prior) {
      assert.ok(
        compareVersions(build.version, prior.version) > 0,
        'Stable must advance'
      );
    }
  }
}

function requireNightlyProof(nightly) {
  for (const field of [
    'verified',
    'download',
    'feed',
    'installedUpdate',
    'available',
  ]) {
    assert.equal(nightly[field], true, 'Missing Nightly proof: ' + field);
  }
}

// All timestamps are epoch milliseconds. scheduledAt is the nominal tick,
// never runner start time. previous values are null only for a known first run.
function evaluate(build, facts) {
  checkIdentity(build);
  requireCheckpoint(build, facts.checkpoint);
  const { channel } = build;
  const { now, trigger, history, checks } = facts;
  assert.ok(Number.isSafeInteger(now) && now > 0, 'Invalid time');
  assert.equal(facts.targetReady, true, 'Target unavailable');
  assert.equal(facts.identityVerified, true, 'App identity unverified');
  assert.equal(facts.pinVerified, true, 'Engine pin unverified');
  assert.equal(facts.enabled, true, 'Release disabled');
  assert.ok(
    ['manual', 'clock', 'urgent', 'promotion'].includes(trigger),
    'Unknown trigger'
  );
  if (trigger === 'clock') {
    assert.ok(Object.hasOwn(cadenceHours, channel), 'Manual only');
    assert.equal(facts.clockOwner, true, 'Inactive scheduler');
  }
  if (channel === 'nightly') {
    assert.equal(facts.optIn, true, 'Nightly requires opt-in');
    if (trigger !== 'clock')
      requireApproval(build, facts.extra, 'extra-nightly', now);
  }
  if (trigger === 'promotion') assert.equal(channel, 'stable', 'Stable only');
  if (trigger === 'urgent') assert.equal(channel, 'nightly', 'Nightly only');
  if (trigger === 'promotion') {
    const slot = stableSlot(now);
    assert.ok(
      slot && slot === facts.scheduledAt,
      'Outside Wednesday release slot'
    );
    assert.equal(facts.clockOwner, true, 'Inactive scheduler');
    const candidate = latestNightly(build, facts.catalog);
    if (!candidate) return { decision: 'skip', reason: 'no-nightly' };
    if (history.lastPublished?.sha === candidate.sha) {
      checkIdentity(history.lastPublished, true);
      assert.equal(
        key(history.lastPublished),
        key(build),
        'Wrong previous target'
      );
      return { decision: 'skip', reason: 'unchanged' };
    }
  }
  if (channel === 'stable') requirePromotion(build, facts);
  assert.equal(history.complete, true, 'Incomplete history');
  assert.equal(history.target, key(build), 'Wrong history');
  assert.ok(Array.isArray(history.openRuns), 'Missing run history');
  assert.equal(history.openRuns.length, 0, 'Reconcile current run first');
  for (const previous of [history.lastBuild, history.lastPublished]) {
    if (previous === null) continue;
    checkIdentity(previous, true);
    assert.equal(key(previous), key(build), 'Wrong previous target');
    assert.notEqual(previous.sha, build.sha, 'Source already used');
    assert.ok(
      BigInt(build.build) > BigInt(previous.build),
      'Build must advance'
    );
    assert.notEqual(build.version, previous.version, 'Version already used');
  }
  assert.equal(history.versionUnused, true, 'Version already reserved');
  assert.equal(history.advances, true, 'Source does not advance');
  sameBuild(build, checks);
  assert.equal(checks.eligible, true, 'Unreviewed release inputs');
  if (checks.pending === true) {
    assert.ok(trigger === 'clock' || trigger === 'promotion', 'Checks pending');
    return { decision: 'skip', reason: 'checks-pending' };
  }
  assert.equal(checks.requiredPassed, true, 'Checks not green');
  assert.equal(checks.independentReview, true, 'Review missing');
  let slot;
  if (trigger === 'clock' || trigger === 'promotion') {
    const interval =
      trigger === 'promotion' ? 168 * hour : cadenceHours[channel] * hour;
    const { scheduledAt } = facts;
    assert.ok(
      Number.isSafeInteger(scheduledAt) &&
        scheduledAt > 0 &&
        scheduledAt <= now &&
        now - scheduledAt < interval,
      'Stale schedule'
    );
    slot = key(build) + '/' + scheduledAt;
    if (history.lastScheduledAt !== null) {
      assert.ok(
        Number.isSafeInteger(history.lastScheduledAt) &&
          history.lastScheduledAt > 0 &&
          history.lastScheduledAt <= now,
        'Invalid last slot'
      );
      if (scheduledAt - history.lastScheduledAt < interval)
        return { decision: 'skip', reason: 'not-due' };
    }
    if (checks.changed === false)
      return { decision: 'skip', reason: 'unchanged' };
    assert.equal(checks.changed, true, 'Unknown change set');
  }
  return {
    decision: 'build',
    reason: 'eligible',
    sourceKey: key(build) + '/' + build.sha,
    versionKey: key(build) + '/' + build.version,
    slot,
  };
}

export function selectBuild(build, facts) {
  try {
    const result = evaluate(build, facts);
    return {
      ...result,
      sha: build.sha,
      releaseVersion: build.releaseVersion,
      releaseBuild: build.releaseBuild,
      version: build.version,
      build: build.build,
    };
  } catch (error) {
    return {
      decision: 'refuse',
      reason:
        error instanceof assert.AssertionError && !error.generatedMessage
          ? error.message
          : 'Invalid or missing release evidence',
      sha: null,
      version: null,
      build: null,
    };
  }
}

// Each step requires its own authorization. Rollback must still be possible
// when new builds are paused or a channel has no newer eligible commits.
export function checkStep(build, action, facts) {
  checkIdentity(build);
  assert.ok(['sign', 'publish', 'rollback'].includes(action));
  assert.ok(Number.isSafeInteger(facts.now) && facts.now > 0);
  if (action !== 'rollback') requireCheckpoint(build, facts.checkpoint);
  requireApproval(build, facts.approval, action, facts.now);
  const { artifact } = facts;
  sameBuild(build, artifact);
  assert.match(artifact.sha256, digest);
  assert.equal(artifact.sha256, facts.approval.artifactSha256);
  assert.equal(artifact.identityVerified, true);
  assert.equal(artifact.pinVerified, true);
  assert.equal(artifact.encryptedInTransit, true);
  if (build.channel === 'canary' || build.channel === 'dev') {
    assert.equal(artifact.privateDelivery, true);
  }
  if (build.channel === 'nightly') assert.equal(artifact.optInOnly, true);
  if (action !== 'rollback' && build.channel === 'stable')
    requirePromotion(build, facts);
  if (action === 'sign') {
    assert.equal(artifact.stage, 'built');
    assert.equal(artifact.buildChecks, true);
  } else {
    assert.equal(artifact.stage, 'signed');
    assert.equal(artifact.signatureVerified, true);
    if (action === 'publish') {
      assert.match(artifact.signedEngineSha256, digest);
      assert.equal(
        artifact.signedEngineSha256,
        facts.approval.signedEngineSha256
      );
      if (build.os === 'macos') {
        assert.match(artifact.engineCDHash, /^[a-f0-9]{40}$/u);
        assert.equal(artifact.engineCDHash, facts.approval.engineCDHash);
      }
    }
    assert.equal(artifact.channelTests, true);
    if (action === 'publish' && build.channel === 'stable') {
      assert.equal(artifact.installedUpdate, true, 'Stable upgrade unverified');
      assert.equal(artifact.rollbackTested, true, 'Stable rollback unverified');
    }
    assert.match(facts.currentPointerSha256, digest);
    assert.equal(
      facts.currentPointerSha256,
      facts.approval.currentPointerSha256
    );
    if (action === 'rollback') assert.equal(artifact.previouslyVerified, true);
  }
}
