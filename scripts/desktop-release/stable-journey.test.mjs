import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkpointSha256, release, digest } from './stable-checkpoint.mjs';
import {
  checkJourney,
  checkZip,
  previousStable,
  runCheckedJourney,
  verifyStableJourney,
} from './stable-journey.mjs';

function fixture() {
  const target = { channel: 'stable', os: 'macos', arch: 'arm64' };
  const stable = {
    ...target,
    ...release,
    checkpointSha256,
    version: '1.1.2',
    build: '10102',
    sha: 'a'.repeat(40),
    engineSha256: 'b'.repeat(64),
  };
  const engineReceipt = {
    source: stable.sha,
    build: stable.build,
    inputSha256: stable.engineSha256,
    sha256: 'c'.repeat(64),
    cdHash: 'd'.repeat(40),
  };
  const artifact = { size: 123, sha256: 'e'.repeat(64), engineReceipt };
  const input = {
    selection: { stable },
    previous: { ...previousStable },
    artifact,
  };
  const facts = structuredClone({
    previous: previousStable,
    history: {
      lastPublished: {
        ...target,
        ...previousStable,
        artifactSha256: previousStable.sha256,
      },
    },
    artifact: {
      ...artifact,
      stage: 'signed',
      signatureVerified: true,
      signedEngineSha256: engineReceipt.sha256,
      engineCDHash: engineReceipt.cdHash,
    },
  });
  return { input, facts };
}
test('bind the published rollback ZIP, native target, signed candidate and signed engine', () => {
  const { input, facts } = fixture();
  checkJourney(input, facts);
  for (const change of [
    (f) => (f.previous.sha256 = '0'.repeat(64)),
    (f) => f.previous.size++,
    (f) => (f.history.lastPublished.build = '10100'),
    (f) => (f.history.lastPublished.channel = 'nightly'),
    (f) => (f.artifact.stage = 'built'),
    (f) => (f.artifact.signatureVerified = false),
    (f) => (f.artifact.sha256 = '1'.repeat(64)),
    (f) => (f.artifact.engineReceipt.source = 'b'.repeat(40)),
    (f) => (f.artifact.engineCDHash = 'f'.repeat(40)),
    (f) => (f.artifact.signedEngineSha256 = '0'.repeat(64)),
  ]) {
    const changed = structuredClone(facts);
    change(changed);
    assert.throws(() => checkJourney(input, changed));
  }
  for (const key of Object.keys(input.selection.stable)) {
    const changed = structuredClone(input);
    delete changed.selection.stable[key];
    assert.throws(() => checkJourney(changed, facts), key);
  }
});
test('refuse changed bytes, size and symlink substitutions', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'stable-proof-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'app.zip');
  const pin = { sha256: digest('abc'), size: 3 };
  writeFileSync(file, 'abc');
  await checkZip(file, pin);
  symlinkSync(file, file + '.link');
  await assert.rejects(checkZip(file + '.link', pin));
  await assert.rejects(checkZip(file, { ...pin, size: 2 }));
  writeFileSync(file, 'abd');
  await assert.rejects(checkZip(file, pin));
});
test('failure at any stage cannot skip cleanup or permit a receipt', async () => {
  for (const failure of ['recheck', 'exercise', 'cleanup', 'dirty', 'none']) {
    const seen = [];
    const op = (name) => async () => {
      seen.push(name);
      if (name === failure) throw Error(name);
      if (name === 'cleanup' && failure === 'dirty') return false;
    };
    const run = runCheckedJourney({
      recheck: op('recheck'),
      exercise: op('exercise'),
      cleanup: op('cleanup'),
    });
    if (failure === 'none') await run;
    else await assert.rejects(run);
    assert.deepEqual(
      seen,
      failure === 'recheck'
        ? ['recheck', 'cleanup']
        : ['recheck', 'exercise', 'cleanup']
    );
  }
});
test(
  'ordinary machines stop before inspecting or installing an app',
  {
    skip:
      process.env.RUNNER_ENVIRONMENT === 'github-hosted' &&
      process.platform === 'darwin' &&
      process.arch === 'arm64',
  },
  async () => {
    let touched = false;
    const action = () => {
      touched = true;
    };
    await assert.rejects(
      verifyStableJourney({ cleanup: action, refresh: action, inspect: action })
    );
    assert.equal(touched, false);
  }
);

test('published history must identify the exact rollback ZIP', () => {
  const { input, facts } = fixture();
  const prior = facts.history.lastPublished;
  delete prior.artifactSha256;
  assert.throws(() => checkJourney(input, facts));
  prior.artifactSha256 = '0'.repeat(64);
  assert.throws(() => checkJourney(input, facts));
  prior.artifactSha256 = previousStable.sha256;
  checkJourney(input, facts);
});
