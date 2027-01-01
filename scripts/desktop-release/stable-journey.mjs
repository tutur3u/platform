import assert from 'node:assert/strict';
import { lstatSync } from 'node:fs';
import { describeFile } from '../desktop-nightly/release-files.mjs';
import { checkpoint, checkpointSha256, release } from './stable-checkpoint.mjs';

export const previousStable = Object.freeze({
  version: '1.1.1',
  build: '10101',
  size: 177698607,
  sha256: '9b0e65177e6ac929a57a396dd534a3058e6c1d98f4c690fc94878d38fa85ea3a',
});

export function checkJourney(
  { selection: { stable }, previous, artifact },
  facts
) {
  assert.deepEqual(previous, previousStable);
  assert.deepEqual(facts.previous, previousStable);
  const prior = facts.history.lastPublished;
  for (const [key, value] of Object.entries({
    os: 'macos',
    arch: 'arm64',
    channel: 'stable',
  })) {
    assert.equal(prior[key], value);
    assert.equal(stable[key], value);
  }
  assert.equal(prior.version, previous.version);
  assert.equal(prior.build, previous.build);
  assert.equal(prior.artifactSha256, previous.sha256);
  for (const [key, value] of Object.entries({
    ...release,
    checkpointSha256,
    version: '1.1.2',
    build: '10102',
  }))
    assert.equal(stable[key], value);
  assert.match(stable.sha, /^[a-f0-9]{40}$/u);
  assert.match(stable.engineSha256, /^[a-f0-9]{64}$/u);
  assert.match(artifact.sha256, /^[a-f0-9]{64}$/u);
  assert.notEqual(artifact.sha256, previous.sha256);
  assert.ok(Number.isSafeInteger(artifact.size) && artifact.size > 0);
  const signed = facts.artifact;
  assert.equal(signed.stage, 'signed');
  assert.equal(signed.signatureVerified, true);
  assert.equal(signed.sha256, artifact.sha256);
  assert.deepEqual(signed.engineReceipt, artifact.engineReceipt);
  const engine = artifact.engineReceipt;
  assert.equal(engine.source, stable.sha);
  assert.equal(engine.build, stable.build);
  assert.equal(engine.inputSha256, stable.engineSha256);
  assert.match(engine.sha256, /^[a-f0-9]{64}$/u);
  assert.match(engine.cdHash, /^[a-f0-9]{40}$/u);
  assert.equal(engine.sha256, signed.signedEngineSha256);
  assert.equal(engine.cdHash, signed.engineCDHash);
}

export async function checkZip(file, { size, sha256 }) {
  assert.ok(lstatSync(file).isFile());
  assert.deepEqual(await describeFile(file), { size, sha256 });
}

export async function runCheckedJourney({ recheck, exercise, cleanup }) {
  try {
    await recheck();
    await exercise();
  } finally {
    const result = await cleanup();
    assert.ok(
      result === undefined || result === true,
      'Incomplete Stable cleanup'
    );
  }
}

export async function verifyStableJourney(input) {
  const { refresh, cleanup, inspect, zip, previousZip } = input;
  assert.equal(process.platform, 'darwin');
  assert.equal(process.arch, 'arm64');
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
  assert.equal(typeof cleanup, 'function');
  const pins = structuredClone({
    selection: input.selection,
    previous: input.previous,
    artifact: input.artifact,
  });
  const {
    selection: { stable },
    previous,
    artifact,
  } = pins;
  const recheck = async () => {
    const { target } = checkpoint(process.env.STABLE_CHECKPOINT_DIR);
    assert.equal(stable.sha, target.sha);
    assert.equal(stable.engineSha256, target.engineSha256);
    assert.equal(target.engineFormat, 23);
    checkJourney(pins, await refresh());
    await checkZip(previousZip, previous);
    await checkZip(zip, artifact);
  };
  await runCheckedJourney({
    recheck,
    cleanup,
    exercise: async () => {
      const { exercise } = await import('./stable-journey-mac.mjs');
      await exercise({
        stable,
        previous,
        artifact,
        zip,
        previousZip,
        inspect,
        recheck,
      });
    },
  });
  checkJourney(pins, await refresh());
  return {
    installedUpdate: true,
    rollbackTested: true,
    sha256: artifact.sha256,
    previousSha256: previous.sha256,
    engineReceipt: artifact.engineReceipt,
    version: stable.version,
    build: stable.build,
  };
}
