import assert from 'node:assert/strict';

import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkpoint, checkpointSha256, release } from './stable-checkpoint.mjs';
import { stableCronUtc } from './policy.mjs';
import { authorize, plan, stage, releaseEntry } from './stable-package.mjs';
import { verifyRecord } from './stable-signer.mjs';

const now = Date.UTC(2027, 0, 6, 3);
const root = join(import.meta.dirname, '../..');
const directory = process.env.STABLE_CHECKPOINT_DIR;
const protectedTest = directory ? test : test.skip;
const evidence = directory ? checkpoint(directory) : null;
const sha = evidence?.target.sha ?? '1'.repeat(40);
const engine = {
  sha256: evidence?.target.engineSha256 ?? '2'.repeat(64),
  commit: evidence?.target.engineSource,
};
const devAsarSha256 = evidence?.dev.appAsarSha256;
const devSignedEngineSha256 = evidence?.dev.signedEngineSha256;
const receipt = {
  verified: true,
  checkpointSha256,
  signedEngineSha256: '4'.repeat(64),
  engineCDHash: '5'.repeat(40),
};
const stable = {
  ...release,
  checkpointSha256,
  os: 'macos',
  arch: 'arm64',
  channel: 'stable',
  version: '1.1.2',
  build: '10102',
  sha,
  engineSha256: engine.sha256,
};
const nightly = {
  ...stable,
  channel: 'nightly',
  version: '1.1.27010501',
  build: '27010501',
  artifactSha256: 'a'.repeat(64),
  verified: true,
  published: true,
  feed: true,
  download: true,
  available: true,
  installedUpdate: true,
};
const approval = (action) => ({
  ...stable,
  action,
  approved: true,
  validFrom: now,
  until: now + 60000,
});
function packet() {
  return {
    stable,
    facts: {
      checkpoint: { ...stable, verified: true },
      scheduledAt: now,
      clockOwner: true,
      enabled: true,
      pinVerified: true,
      identityVerified: true,
      targetReady: true,
      history: {
        target: 'stable/macos/arm64',
        complete: true,
        openRuns: [],
        lastBuild: null,
        lastPublished: null,
        versionUnused: true,
        advances: true,
        lastScheduledAt: null,
      },
      catalog: { complete: true, items: [{ ...nightly }] },
      checks: {
        ...stable,
        eligible: true,
        changed: true,
        requiredPassed: true,
        independentReview: true,
      },
      promotion: {
        ...approval('promote'),
        nightlyVersion: nightly.version,
        nightlyBuild: nightly.build,
        nightlyArtifactSha256: nightly.artifactSha256,
      },
      manifest: {
        verified: true,
        devBuild: '1047',

        devAsarSha256,
        devSignedEngineSha256,
        dev: {
          ...receipt,
          engineCDHash: evidence?.dev.engineCDHash,
          artifactSha256: devAsarSha256,
          signedEngineSha256: devSignedEngineSha256,
        },
        canary: {
          ...receipt,
          parentSha256: devAsarSha256,
          artifactSha256: 'd'.repeat(64),
        },
        nightly: {
          ...receipt,
          parentSha256: 'd'.repeat(64),
          artifactSha256: nightly.artifactSha256,
          signedEngineSha256: '6'.repeat(64),
          engineCDHash: '7'.repeat(40),
        },
        engineCommit: engine.commit,
        sha,
        engineSha256: engine.sha256,
        target: 'darwin-arm64',
        canaryVerified: true,
        canaryArtifactSha256: 'd'.repeat(64),
        nightlyArtifactSha256: nightly.artifactSha256,
        compatible: true,
      },
    },
  };
}

protectedTest(
  'Wednesday preparation keeps repository access read only and skips empty or unchanged selections',
  () => {
    const yaml = readFileSync(
      join(root, '.github/workflows/desktop-stable-promotion.yaml'),
      'utf8'
    );
    assert.ok(yaml.includes("cron: '" + stableCronUtc + "'"));
    assert.doesNotMatch(
      yaml,
      /workflow_dispatch|contents: write|secrets\.GITHUB_TOKEN/u
    );
    assert.match(yaml, /STABLE_CHECKPOINT_DIR/u);
    const p = packet();
    assert.equal(plan(p, now).sha, sha);
    assert.throws(() => plan(p, now + 14 * 3600000));
    p.facts.history.lastPublished = stable;
    assert.equal(plan(p, now).reason, 'unchanged');
    p.facts.catalog.items = [];
    assert.equal(plan(p, now).reason, 'no-nightly');
  }
);

test('no floating Dev, engine, source, channel or partial lineage', () => {
  for (const key of Object.keys(packet().facts.manifest)) {
    const p = packet();
    delete p.facts.manifest[key];
    assert.throws(() => plan(p, now), key);
  }
  const p = packet();
  for (const key of ['dev', 'canary', 'nightly']) {
    const copy = packet();
    copy.facts.manifest[key].checkpointSha256 = '0'.repeat(64);
    assert.throws(() => plan(copy, now));
  }
  p.facts.manifest.devBuild = '1048';
  assert.throws(() => plan(p, now));
});

protectedTest(
  'both privileged boundaries recheck reservation, channel and fresh catalog',
  () => {
    for (const action of ['sign', 'publish']) {
      const p = packet();
      const selected = plan(p, now);
      const { slot, sourceKey, versionKey } = selected;
      const sha256 = 'b'.repeat(64);
      const currentPointerSha256 = 'c'.repeat(64);
      const facts = {
        ...p.facts,
        currentPointerSha256,
        reservation: { active: true, slot, sourceKey, versionKey },
        approval: {
          ...approval(action),
          signedEngineSha256: '8'.repeat(64),
          engineCDHash: '9'.repeat(40),
          artifactSha256: sha256,
          currentPointerSha256,
        },
        artifact: {
          ...stable,
          sha256,
          signedEngineSha256: '8'.repeat(64),
          engineCDHash: '9'.repeat(40),
          engineReceipt: { sha256: '8'.repeat(64), cdHash: '9'.repeat(40) },
          identityVerified: true,
          pinVerified: true,
          encryptedInTransit: true,
          stage: action === 'sign' ? 'built' : 'signed',
          buildChecks: true,
          signatureVerified: true,
          channelTests: true,
          installedUpdate: true,
          rollbackTested: true,
          notarized: true,
          launchPinVerified: true,
          bundleId: 'com.tuturuuu.desktop',
          engineIdentifier: 'com.tuturuuu.desktop.lumen',
          feedUrl: 'https://tuturuuu.com/desktop/download/native/releases.json',
        },
      };
      assert.equal(authorize(action, selected, facts, now), sha256);
      for (const mutate of [
        (f) => (f.reservation.active = false),
        (f) => (f.manifest.engineCommit = '0'.repeat(40)),
        (f) => (f.artifact.bundleId += '.nightly'),
        (f) => (f.artifact.feedUrl = 'nightly'),
        (f) => (f.catalog.items[0].available = false),
        (f) =>
          f.catalog.items.push({
            ...nightly,
            version: '1.1.27010502',
            build: '27010502',
          }),
        (f) =>
          (f.artifact.sha256 = f.approval.artifactSha256 =
            nightly.artifactSha256),
      ]) {
        const changed = structuredClone(facts);
        mutate(changed);
        assert.throws(() => authorize(action, selected, changed, now));
      }
    }
  }
);

protectedTest(
  'signed engine SHA and CDHash must match sealed plist and independent receipt',
  () => {
    const signed = { sha256: '1'.repeat(64), cdHash: '2'.repeat(40) };
    const receipt = {
      source: sha,
      build: stable.build,
      inputSha256: engine.sha256,
      ...signed,
    };
    const info = {
      CFBundleIdentifier: 'com.tuturuuu.desktop',
      CFBundleShortVersionString: stable.version,
      CFBundleVersion: stable.build,
      TuturuuuBuild: stable.build,
      TuturuuuReleaseBuild: release.releaseBuild,
      TuturuuuReleaseVersion: release.releaseVersion,
      TuturuuuBuiltAt: release.builtAt,
      TuturuuuEngineSource: engine.commit,
      TuturuuuSourceCommit: sha,
      TuturuuuEngineSHA256: signed.sha256,
      TuturuuuEngineCDHash: signed.cdHash,
    };
    verifyRecord(info, stable, signed, receipt);
    for (const field of Object.keys(info))
      assert.throws(() =>
        verifyRecord({ ...info, [field]: 'wrong' }, stable, signed, receipt)
      );
    for (const field of Object.keys(receipt))
      assert.throws(() =>
        verifyRecord(info, stable, signed, { ...receipt, [field]: 'wrong' })
      );
  }
);

test(
  'stage the pinned checkout without a patch or bundled private engine',
  { skip: !process.env.STABLE_SOURCE_DIR },
  async (t) => {
    const temp = mkdtempSync(join(tmpdir(), 'stable-input-'));
    t.after(() => rmSync(temp, { recursive: true, force: true }));
    const dest = join(temp, 'stage');
    const selected = plan(packet(), now);
    await assert.rejects(
      stage(root, dest, {
        ...selected,
        stable: { ...stable, sha: '0'.repeat(40) },
      })
    );
    await stage(process.env.STABLE_SOURCE_DIR, dest, selected);
    const read = (file) =>
      readFileSync(join(dest, 'apps/desktop/app', file), 'utf8');
    const builder = JSON.parse(read('packaging/electron-builder.json'));
    assert.equal(builder.appId, 'com.tuturuuu.desktop');
    assert.equal(builder.mac.extendInfo.TuturuuuSourceCommit, sha);
    assert.equal(builder.mac.extendInfo.TuturuuuBuild, stable.build);
    for (const value of [stable.build, ...Object.values(release)])
      assert.ok(read('src/shared/news/built.ts').includes(value));
    assert.ok(read('src/shared/build.ts').includes(engine.commit));
    assert.match(
      read('src/shared/news/entries.ts'),
      /CHANNEL: Channel = 'stable'/u
    );
    assert.match(read('src/main/config.ts'), /native\/releases.json/u);
    assert.equal(
      JSON.parse(read('packaging/engine.json')).sha256['lumen-darwin-arm64'],
      engine.sha256
    );
  }
);

test('native numbering stays independent of the signed release identity', () => {
  assert.deepEqual(releaseEntry(stable, now), {
    version: '1.1.2',
    number: 10102,
    at: '2027-01-06T03:00:00Z',
    releaseVersion: '1.1.2.270101.0005',
    releaseBuild: '1047',
    builtAt: '2027-01-01T14:40:35Z',
    changes: [],
  });
  assert.throws(() => releaseEntry({ ...stable, releaseBuild: '1048' }, now));
  assert.throws(() =>
    releaseEntry({ ...stable, releaseVersion: '1.1.2' }, now)
  );
});
