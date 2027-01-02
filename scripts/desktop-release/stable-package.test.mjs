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

protectedTest(
  'issuer to package receipt binds the selected host and consumes one revision',
  async () => {
    const { generateKeyPairSync } = await import('node:crypto');
    const { schedulerResponse, open, context, assemble } =
      await import('./promotion-packet.mjs');
    const { record } = await import('./promotion-receipt.mjs');
    const { binding } = await import('./stable-job.mjs');
    const { stageInput } = await import('./promotion-intake.mjs');
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const origin = 'https://scheduler.invalid';
    const env = {
      GITHUB_REPOSITORY: 'tutur3u/platform',
      GITHUB_REF: 'refs/heads/main',
      GITHUB_REF_PROTECTED: 'true',
      GITHUB_RUN_ATTEMPT: '1',
      GITHUB_EVENT_NAME: 'schedule',
      GITHUB_RUN_ID: '123',
      GITHUB_SHA: 'a'.repeat(40),
      STABLE_PHASE: 'package',
      STABLE_CHECKPOINT_DIR: directory,
      STABLE_INPUT_ORIGIN: origin,
      STABLE_SCHEDULER_ORIGIN: origin,
      STABLE_EVIDENCE_PUBLIC_KEY: publicKey.export({
        type: 'spki',
        format: 'pem',
      }),
    };
    const route = context(env);
    const p = packet(),
      f = p.facts;
    p.canary = {
      ...stable,
      ...f.manifest.canary,
      channel: 'canary',
      installedUpdate: true,
      published: true,
      compatible: true,
      privateDelivery: true,
    };
    p.nightly = {
      ...nightly,
      ...f.manifest.nightly,
      compatible: true,
      optInOnly: true,
    };
    f.catalog.items = [p.nightly];
    f.previous = {
      version: '1.1.1',
      build: '10101',
      size: 177698607,
      sha256:
        '9b0e65177e6ac929a57a396dd534a3058e6c1d98f4c690fc94878d38fa85ea3a',
    };
    f.history.lastPublished = {
      ...stable,
      ...f.previous,
      sha: 'e'.repeat(40),
      artifactSha256: f.previous.sha256,
    };
    const { slot, sourceKey, versionKey } = plan(p, now);
    f.reservation = {
      slot,
      sourceKey,
      versionKey,
      id: 'f'.repeat(64),
      active: true,
      run: route.run,
      expiresAt: now + 120000,
      signer: 'hosted',
    };
    f.inputs = {};
    for (const role of ['checkpoint', 'source'])
      f.inputs[role] = await stageInput(
        {
          context: route,
          role,
          origin,
          reservation: f.reservation,
          expiresAt: now + 60000,
        },
        {
          clock: () => now,
          readApproved: async () => Buffer.from(role),
          encrypt: async (bytes) =>
            Buffer.concat([bytes, Buffer.from('fixture')]),
          createOnly: async () => true,
        }
      );
    let claimed = false,
      recorded = false;
    const services = {
      clock: () => now,
      key: privateKey,
      verifyOidc: async () => ({
        iss: 'https://token.actions.githubusercontent.com',
        aud: origin,
        repository: route.repository,
        event_name: 'schedule',
        ref: env.GITHUB_REF,
        workflow_ref:
          route.repository +
          '/.github/workflows/desktop-stable-promotion.yaml@refs/heads/main',
        workflow_sha: route.toolsSha,
        sha: route.toolsSha,
        run_id: route.run,
        run_attempt: '1',
        environment: 'desktop-stable-check',
      }),
      readSnapshot: async () => ({
        context: route,
        at: now,
        revision: 'c'.repeat(64),
        packet: p,
      }),
      claimPhase: async (_, revision, time, pin) => {
        if (claimed) return false;
        claimed = { revision, pin, active: true, expiresAt: time + 120000 };
        return true;
      },
      readGrant: async () => claimed,
      recordOnce: async () => claimed && !recorded && (recorded = true),
    };
    const url = origin + '/v1/stable/123/package',
      headers = { authorization: 'Bearer fixture' };
    const response = await schedulerResponse(
      new Request(url, { headers }),
      env,
      services
    );
    const verified = open(
      Buffer.from(await response.arrayBuffer()),
      response.headers.get('x-stable-signature'),
      env,
      now
    );
    const { remainingInputs } = await import('./stable-intake.mjs');
    for (const delta of [110000, 5000]) {
      const freshResponse = await schedulerResponse(
        new Request(url + '/refresh', {
          headers: { ...headers, 'x-stable-grant': claimed.pin },
        }),
        env,
        {
          ...services,
          readSnapshot: async () => {
            const next = structuredClone(await services.readSnapshot());
            next.packet.facts.inputs.source.expiresAt = now + delta;
            return next;
          },
        }
      );
      const fresh = open(
        Buffer.from(await freshResponse.arrayBuffer()),
        freshResponse.headers.get('x-stable-signature'),
        env,
        now,
        claimed.pin
      );
      const receive = remainingInputs(
        fresh,
        (role, facts) => facts.inputs[role],
        () => now + (delta === 5000 ? 6000 : 61000)
      );
      if (delta === 5000) assert.throws(() => receive('source'));
      else
        assert.deepEqual(receive('source'), {
          ...verified.facts.inputs.source,
          expiresAt: now + delta,
        });
    }
    const chosen = plan(assemble(verified, env, now), now);
    const submit = (selection) => {
      const body = JSON.stringify({
        selection,
        proof: {
          artifactId: '12',
          sha256: 'a'.repeat(64),
          cipherSha256: 'b'.repeat(64),
          size: 123,
        },
      });
      return record(
        new Request(url + '/receipt', {
          method: 'POST',
          body,
          headers: {
            ...headers,
            'content-length': String(Buffer.byteLength(body)),
          },
        }),
        env,
        services
      );
    };
    for (const change of [
      { signer: 'm4' },
      { certificateSha256: 'A'.repeat(64) },
      { hostSha256: 'a'.repeat(64) },
    ]) {
      await assert.rejects(
        submit(binding(chosen, { ...f.reservation, ...change }))
      );
    }
    assert.equal(recorded, false);
    const pin = binding(chosen, f.reservation);
    assert.equal((await submit(pin)).status, 201);
    await assert.rejects(submit(pin));
  }
);
