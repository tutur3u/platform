import assert from 'node:assert/strict';
import test from 'node:test';
import { selectBuild } from './policy.mjs';
import { validateProof } from './promotion-receipt.mjs';
import { digest } from './stable-checkpoint.mjs';

test('Wednesday uses published history, verifies the prior bytes and skips duplicates', () => {
  const week = 7 * 86400000;
  const first = Date.UTC(2027, 0, 6, 3);
  const target = 'stable/macos/arm64';
  const history = {
    target,
    complete: true,
    openRuns: [],
    lastBuild: null,
    lastPublished: null,
    lastScheduledAt: null,
    versionUnused: true,
    advances: true,
  };
  const catalog = { complete: true, items: [] };
  const candidate = (n) => ({
    os: 'macos',
    arch: 'arm64',
    channel: 'stable',
    sha: String(n).repeat(40),
    engineSha256: digest('engine' + n),
    checkpointSha256: digest('source' + n),
    releaseBuild: String(1045 + n),
    releaseVersion: '1.1.' + n + '.270101.0005',
    version: '1.1.' + n,
    build: String(10100 + n),
  });
  const publishNightly = (build) => {
    const number = String(27010500 + Number(build.releaseBuild));
    catalog.items.push({
      ...build,
      channel: 'nightly',
      version: '1.1.' + number,
      build: number,
      artifactSha256: digest(number),
      published: true,
      verified: true,
      available: true,
      installedUpdate: true,
      feed: true,
      download: true,
    });
  };
  function attempt(build, now) {
    const nightly = catalog.items.at(-1);
    const facts = {
      now,
      scheduledAt: now,
      history,
      trigger: 'promotion',
      catalog,
      nightly,
      enabled: true,
      clockOwner: true,
      targetReady: true,
      pinVerified: true,
      identityVerified: true,
      checkpoint: { ...build, verified: true },
      checks: {
        ...build,
        changed: true,
        eligible: true,
        requiredPassed: true,
        independentReview: true,
      },
      promotion: {
        ...build,
        approved: true,
        action: 'promote',
        validFrom: now,
        until: now + 10000,
        nightlyBuild: nightly.build,
        nightlyVersion: nightly.version,
        nightlyArtifactSha256: nightly.artifactSha256,
      },
    };
    return selectBuild(build, facts);
  }
  const prior = candidate(2);
  publishNightly(prior);
  assert.equal(attempt(prior, first).decision, 'build');
  const oldBytes = Buffer.from('first stable');
  history.lastPublished = { ...prior, artifactSha256: digest(oldBytes) };
  history.lastScheduledAt = first;
  assert.equal(attempt(prior, first + week).reason, 'unchanged');
  const next = candidate(3);
  const later = first + week * 2;
  publishNightly(next);
  assert.equal(attempt(next, later).decision, 'build');
  const nextBytes = Buffer.from('next stable');
  const snapshot = {
    facts: {
      artifact: { sha256: digest(nextBytes) },
      previous: { sha256: digest(oldBytes) },
      history,
    },
  };
  let installed = Buffer.from(oldBytes);
  const restore = Buffer.from(installed);
  installed = Buffer.from(nextBytes);
  const sha256 = digest(installed);
  installed = restore;
  const proof = {
    installedUpdate: sha256 === digest(nextBytes),
    rollbackTested: digest(installed) === history.lastPublished.artifactSha256,
    sha256,
    previousSha256: digest(installed),
  };
  validateProof('installed', proof, snapshot);
  for (const change of [
    { rollbackTested: false },
    { installedUpdate: false },
    { previousSha256: sha256 },
  ])
    assert.throws(() =>
      validateProof('installed', { ...proof, ...change }, snapshot)
    );
  history.lastScheduledAt = later;
  assert.equal(attempt(next, later).reason, 'not-due');
  history.lastPublished = { ...next, artifactSha256: sha256 };
  assert.equal(attempt(next, later + week).reason, 'unchanged');
});
