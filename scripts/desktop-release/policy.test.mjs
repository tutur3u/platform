import assert from 'node:assert/strict';
import test from 'node:test';
import {
  checkStep,
  selectBuild,
  latestNightly,
  stableSlot,
  stableCronUtc,
} from './policy.mjs';

const hour = 3600000;
const now = Date.UTC(2027, 0, 1, 9);
const hash = 'a'.repeat(64);
const source = '1'.repeat(40);
const build = {
  channel: 'canary',
  os: 'macos',
  arch: 'arm64',
  version: '1.1.2.270101.0001',
  build: '27010102',
  engineSha256: hash,
  releaseBuild: '1047',
  releaseVersion: '1.1.2.270101.0005',
  checkpointSha256: 'c'.repeat(64),
  sha: source,
};
function approval(item, action) {
  return {
    ...item,
    action,
    approved: true,
    validFrom: now - 1,
    until: now + 1,
  };
}
function setup(item = build) {
  return {
    now,
    checkpoint: { ...item, verified: true },
    scheduledAt: now,
    enabled: true,
    trigger: 'clock',
    clockOwner: true,
    optIn: true,
    identityVerified: true,
    pinVerified: true,
    targetReady: true,
    checks: {
      ...item,
      changed: true,
      requiredPassed: true,
      independentReview: true,
      eligible: true,
    },
    history: {
      target: [item.channel, item.os, item.arch].join('/'),
      complete: true,
      openRuns: [],
      versionUnused: true,
      advances: true,
      lastBuild: null,
      lastPublished: null,
      lastScheduledAt: null,
    },
  };
}

function refused(build, facts, reason) {
  const result = selectBuild(build, facts);
  assert.equal(result.decision, 'refuse');
  if (reason) assert.match(result.reason, reason);
  assert.equal(result.sha, null);
}

test('only eligible Canary and Nightly run on their clocks', () => {
  for (const [channel, duration] of [
    ['canary', 2],
    ['nightly', 24],
  ]) {
    const item = {
      ...build,
      channel,
      build: channel === 'dev' ? build.releaseBuild : build.build,
      version:
        channel === 'dev'
          ? build.releaseBuild
          : channel === 'stable'
            ? '1.1.2'
            : build.version,
    };
    const facts = setup(item);
    facts.history.lastScheduledAt = now - duration * hour + 1;
    assert.equal(selectBuild(item, facts).reason, 'not-due');
    facts.history.lastScheduledAt--;
    const first = selectBuild(item, facts);
    assert.equal(first.decision, 'build');
    assert.deepEqual(selectBuild(item, facts), first);
    facts.checks.changed = false;
    assert.equal(selectBuild(item, facts).reason, 'unchanged');
    facts.checks.changed = true;
    facts.scheduledAt = now - duration * hour;
    refused(item, facts, /Stale/);
  }
  for (const channel of ['dev', 'stable']) {
    const item = {
      ...build,
      channel,
      build: channel === 'dev' ? build.releaseBuild : build.build,
      version:
        channel === 'dev'
          ? build.releaseBuild
          : channel === 'stable'
            ? '1.1.2'
            : build.version,
    };
    refused(item, setup(item), /Manual only/);
  }
});

test('unknown evidence, stale checks and duplicate claims stop selection', () => {
  for (const [section, patch] of [
    ['checks', { sha: '0'.repeat(40) }],
    ['checks', { requiredPassed: 'true' }],
    ['checks', { independentReview: false }],
    ['checks', { eligible: false }],
    ['history', { openRuns: ['running'] }],
    ['history', { lastPublished: undefined }],
    ['history', { advances: false }],
    ['history', { versionUnused: false }],
    ['history', { complete: undefined }],
    ['history', { target: 'stable/macos/arm64' }],
  ]) {
    const facts = setup();
    Object.assign(facts[section], patch);
    refused(build, facts);
  }
  for (const field of [
    'clockOwner',
    'identityVerified',
    'targetReady',
    'pinVerified',
  ]) {
    refused(build, { ...setup(), [field]: false });
  }
});

test('Dev is on demand, extra Nightly needs explicit approval and opt-in', () => {
  const dev = { ...build, channel: 'dev', build: '1047', version: '1047' };
  const manual = (item) => ({ ...setup(item), trigger: 'manual' });
  assert.equal(selectBuild(dev, manual(dev)).decision, 'build');
  const item = { ...build, channel: 'nightly' };
  const facts = manual(item);
  refused(item, facts);
  facts.extra = approval(item, 'extra-nightly');
  assert.equal(selectBuild(item, facts).decision, 'build');
  refused(item, { ...facts, optIn: false });
  facts.extra.until = now;
  refused(item, facts);
});

const stable = { ...build, channel: 'stable', version: '1.1.2' };
function promotion() {
  const nightly = {
    ...stable,
    channel: 'nightly',
    version: '1.1.27010201',
    artifactSha256: hash,
    verified: true,
    download: true,
    feed: true,
    installedUpdate: true,
    available: true,
  };
  return {
    ...setup(stable),
    trigger: 'manual',
    nightly,
    promotion: {
      ...approval(stable, 'promote'),
      nightlyVersion: nightly.version,
      nightlyBuild: nightly.build,
      nightlyArtifactSha256: hash,
    },
  };
}

test('Stable pins the actual verified Nightly source, platform, engine and artifact', () => {
  assert.equal(selectBuild(stable, promotion()).decision, 'build');
  for (const field of Object.keys(promotion().nightly)) {
    const facts = promotion();
    facts.nightly[field] = undefined;
    refused(stable, facts);
  }
  const facts = promotion();
  facts.nightly.sha = '2'.repeat(40);
  refused(stable, facts, /Wrong sha/);
  facts.nightly.sha = source;
  facts.promotion.approved = false;
  refused(stable, facts);
});

function step(item, action) {
  const pointer = 'b'.repeat(64);
  const signed = {
    signedEngineSha256: 'd'.repeat(64),
    engineCDHash: 'e'.repeat(40),
  };
  return {
    ...promotion(),
    checkpoint: { ...item, verified: true },
    currentPointerSha256: pointer,
    approval: {
      ...approval(item, action),
      ...signed,
      artifactSha256: hash,
      currentPointerSha256: pointer,
    },
    artifact: {
      ...item,
      ...signed,
      sha256: hash,
      identityVerified: true,
      pinVerified: true,
      stage: action === 'sign' ? 'built' : 'signed',
      buildChecks: true,
      signatureVerified: true,
      channelTests: true,
      installedUpdate: true,
      rollbackTested: true,
      encryptedInTransit: true,
      privateDelivery: true,
      optInOnly: true,
      previouslyVerified: true,
    },
  };
}
test('separate sign, publish and rollback decisions bind the exact bytes', () => {
  for (const action of ['sign', 'publish', 'rollback']) {
    const facts = step(stable, action);
    checkStep(stable, action, facts);
    assert.throws(() =>
      checkStep(stable, action === 'sign' ? 'publish' : 'sign', facts)
    );
    facts.artifact.sha256 = 'c'.repeat(64);
    assert.throws(() => checkStep(stable, action, facts));
  }
  const facts = step(stable, 'publish');
  facts.artifact.channelTests = false;
  assert.throws(() => checkStep(stable, 'publish', facts));
  const back = step(stable, 'rollback');
  delete back.nightly;
  checkStep(stable, 'rollback', back);
  back.currentPointerSha256 = hash;
  assert.throws(() => checkStep(stable, 'rollback', back));
});

test('private channels cannot be published publicly and Nightly stays opt-in', () => {
  for (const channel of ['dev', 'canary', 'nightly']) {
    const item = {
      ...build,
      channel,
      build: channel === 'dev' ? build.releaseBuild : build.build,
      version:
        channel === 'dev'
          ? build.releaseBuild
          : channel === 'stable'
            ? '1.1.2'
            : build.version,
    };
    const facts = step(item, 'publish');
    facts.artifact.privateDelivery = false;
    facts.artifact.optInOnly = false;
    assert.throws(() => checkStep(item, 'publish', facts));
  }
});

test('pending checks skip only the clock, missing evidence refuses', () => {
  const facts = setup();
  facts.checks.pending = true;
  facts.checks.requiredPassed = false;
  assert.equal(selectBuild(build, facts).reason, 'checks-pending');
  refused(build, { ...facts, trigger: 'manual' });
  refused(build, {});
});

test('both build and publication histories block replays and regressions', () => {
  for (const field of ['lastBuild', 'lastPublished']) {
    const facts = setup();
    facts.history[field] = { ...build, build: '100', version: '1.0.0' };
    refused(build, facts, /already used/);
    facts.history[field].sha = '2'.repeat(40);
    assert.equal(selectBuild(build, facts).decision, 'build');
    facts.history[field].build = '27010103';
    refused(build, facts, /advance/);
  }
});

test('withdrawn Nightly cannot be selected, signed, offered, restored or promoted', () => {
  const bad = {
    ...build,
    channel: 'nightly',
    version: '1.1.27010101',
    build: '27010101',
  };
  refused(bad, setup(bad), /Withdrawn/);
  for (const action of ['sign', 'publish', 'rollback']) {
    assert.throws(() => checkStep(bad, action, step(bad, action)), /Withdrawn/);
  }
  const facts = promotion();
  Object.assign(facts.nightly, bad);
  refused(stable, facts, /Withdrawn/);
  const newer = {
    ...bad,
    sha: '3'.repeat(40),
    version: '1.1.27010201',
    build: '27010201',
  };
  const updated = setup(newer);
  updated.history.lastBuild = bad;
  assert.equal(selectBuild(newer, updated).decision, 'build');
});

test('targets are isolated, and urgent Nightly cannot bypass an open run', () => {
  for (const [os, arch] of [
    ['macos', 'arm64'],
    ['macos', 'x64'],
    ['windows', 'x64'],
    ['linux', 'x64'],
  ]) {
    const item = {
      ...build,
      os,
      arch,
      channel: 'nightly',
      version: '1.1.27010102',
    };
    const facts = setup(item);
    facts.trigger = 'urgent';
    facts.extra = approval(item, 'extra-nightly');
    const result = selectBuild(item, facts);
    assert.equal(result.sourceKey, 'nightly/' + os + '/' + arch + '/' + source);
    facts.history.openRuns.push('other');
    refused(item, facts, /Reconcile/);
    facts.history.openRuns = [];
    facts.checks.pending = true;
    refused(item, facts, /pending/);
  }
});

const wed = Date.UTC(2027, 0, 6, 3);
function scheduled() {
  const facts = promotion();
  facts.trigger = 'promotion';
  facts.now = wed;
  facts.scheduledAt = wed;
  facts.promotion.validFrom = wed;
  facts.promotion.until = wed + hour;
  facts.nightly.published = true;
  facts.nightly.version = '1.1.' + facts.nightly.build;
  facts.promotion.nightlyVersion = facts.nightly.version;
  facts.catalog = { complete: true, items: [{ ...facts.nightly }] };
  return facts;
}

test('Wednesday at 10 ICT, one slot through local midnight, no Thursday replay', () => {
  assert.equal(stableCronUtc, '0 3 * * 3');
  for (const t of [wed - 1, wed + 14 * hour, wed + 24 * hour])
    assert.equal(stableSlot(t), null);
  assert.equal(stableSlot(wed + 14 * hour - 1), wed);
  assert.equal(stableSlot(wed + 168 * hour), wed + 168 * hour);
  const f = scheduled();
  assert.equal(selectBuild(stable, f).slot, 'stable/macos/arm64/' + wed);
  f.history.lastScheduledAt = wed;
  assert.equal(selectBuild(stable, f).reason, 'not-due');
  f.history.lastScheduledAt -= 168 * hour;
  f.checks.changed = false;
  assert.equal(selectBuild(stable, f).reason, 'unchanged');
  f.scheduledAt--;
  refused(stable, f, /Wednesday/);
});

test('highest published version wins independent of order, no unsafe fallback', () => {
  const f = scheduled();
  assert.equal(latestNightly(stable, { complete: true, items: [] }), null);
  const newer = { ...f.nightly, version: '1.10.27010103', build: '27010103' };
  f.catalog.items.push(newer);
  assert.equal(latestNightly(stable, f.catalog), newer);
  f.catalog.items.reverse();
  assert.equal(latestNightly(stable, f.catalog), newer);
  refused(stable, f);
  newer.available = false;
  assert.throws(() => latestNightly(stable, f.catalog));
  for (const change of [
    { arch: 'x64' },
    { channel: 'dev' },
    { published: false },
    { installedUpdate: false },
    { verified: false },
    { feed: false },
    { sha: '3'.repeat(40) },
    { engineSha256: '2'.repeat(64) },
    { artifactSha256: '2'.repeat(64) },
  ]) {
    const other = scheduled();
    Object.assign(other.catalog.items[0], change);
    refused(stable, other);
  }
  const other = scheduled();
  other.catalog.items.push(other.nightly);
  refused(stable, other);
  refused(stable, { ...scheduled(), catalog: { complete: false, items: [] } });
});

test('automatic Stable publication rechecks source and installed update and rollback', () => {
  const f = { ...step(stable, 'publish'), ...scheduled() };
  f.approval.validFrom = wed;
  f.approval.until = wed + hour;
  checkStep(stable, 'publish', f);
  for (const key of ['rollbackTested', 'installedUpdate']) {
    assert.throws(() =>
      checkStep(stable, 'publish', {
        ...f,
        artifact: { ...f.artifact, [key]: false },
      })
    );
  }
  f.catalog.items[0].available = false;
  assert.throws(() => checkStep(stable, 'publish', f));
});

test('empty catalog or already published source skips without allocating a Stable version', () => {
  const f = scheduled();
  f.history.lastPublished = { ...stable, version: '1.1.1', build: '10101' };
  assert.equal(selectBuild(stable, f).reason, 'unchanged');
  f.history.lastPublished.sha = '4'.repeat(40);
  f.history.lastPublished.version = '1.2.0';
  refused(stable, f, /advance/);
  f.catalog.items = [];
  const result = selectBuild(stable, f);
  assert.equal(result.reason, 'no-nightly');
  assert.equal(result.slot, undefined);
});

test('one verified Dev checkpoint across channels without a Lumen release number', () => {
  const dev = { ...build, channel: 'dev', build: '1047', version: '1047' };
  const checkpoint = { ...dev, verified: true };
  for (const item of [dev, build, { ...build, channel: 'nightly' }, stable]) {
    const facts = item === stable ? scheduled() : setup(item);
    if (item === dev) facts.trigger = 'manual';
    facts.checkpoint = checkpoint;
    assert.equal(selectBuild(item, facts).decision, 'build');
    for (const change of [
      { sha: '2'.repeat(40) },
      { engineSha256: '3'.repeat(64) },
      { checkpointSha256: '4'.repeat(64) },
      { verified: false },
      { arch: 'x64' },
    ]) {
      refused(item, { ...facts, checkpoint: { ...checkpoint, ...change } });
    }
  }
});

test('a switched checkpoint or changed nested signature blocks release', () => {
  for (const action of ['sign', 'publish']) {
    const f = step(stable, action);
    f.checkpoint.checkpointSha256 = hash;
    assert.throws(() => checkStep(stable, action, f), /checkpointSha256/);
  }
  for (const field of ['signedEngineSha256', 'engineCDHash']) {
    const f = step(stable, 'publish');
    f.artifact[field] = '9'.repeat(f.artifact[field].length);
    assert.throws(() => checkStep(stable, 'publish', f));
  }
  const legacy = { ...stable };
  delete legacy.checkpointSha256;
  delete legacy.releaseBuild;
  delete legacy.releaseVersion;
  const f = step(legacy, 'rollback');
  delete f.checkpoint;
  checkStep(legacy, 'rollback', f);
});

test('promotions retain Dev identity even when native counters are larger', () => {
  const f = scheduled();
  f.history.lastPublished = {
    ...stable,
    sha: '4'.repeat(40),
    version: '1.1.1',
    build: '10101',
  };
  const result = selectBuild(stable, f);
  assert.equal(result.decision, 'build');
  assert.equal(result.releaseBuild, '1047');
  assert.equal(result.releaseVersion, '1.1.2.270101.0005');
  for (const change of [
    { releaseVersion: '1.1.2.270106.0001' },
    { releaseBuild: '10102' },
  ]) {
    const facts = scheduled();
    Object.assign(facts.nightly, change);
    refused(stable, facts);
    const signing = step(stable, 'sign');
    Object.assign(signing.artifact, change);
    assert.throws(() => checkStep(stable, 'sign', signing));
  }
  for (const releaseVersion of ['1.1.2', '1.1.3.270101.0005']) {
    const item = { ...stable, releaseVersion };
    refused(item, { ...scheduled(), checkpoint: { ...item, verified: true } });
  }
});
