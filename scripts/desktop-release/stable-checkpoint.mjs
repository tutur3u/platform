import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const checkpointSha256 =
  '391e15ff2e5a23d4e4223f52159d989d5d0a0dc6b9b461ef8cc1db353fcac6e6';
const devReceiptSha256 =
  'a15aa823c4162dbd22caf8d54ac6d946348be6b1f4a892cd7a762fa6ff9eeeba';
export const release = Object.freeze({
  releaseBuild: '1047',
  releaseVersion: '1.1.2.270101.0005',
  builtAt: '2027-01-01T14:40:35Z',
});
export const digest = (bytes) =>
  createHash('sha256').update(bytes).digest('hex');

export function checkpoint(directory) {
  const read = (file, expected) => {
    const raw = readFileSync(join(directory, file + '.json'));
    assert.equal(digest(raw), expected);
    return JSON.parse(raw);
  };
  const target = read('macos-arm64', checkpointSha256);
  const dev = read('dev-receipt', devReceiptSha256);
  const identity = read(
    'release-identity',
    '8b8cdd888ea691e42328550df57b0b85498b8f3b9347045abe638de7bf1b2059'
  );
  const speech = read(
    'speech-inputs',
    'ef1e38e09d182963a569070c66b5057fe620f803d21c52cef85f7e50cba5e7c7'
  );
  for (const item of [identity, speech]) {
    assert.equal(item.checkpointSha256, checkpointSha256);
    assert.equal(item.devReceiptSha256, devReceiptSha256);
  }
  for (const [key, value] of Object.entries(release))
    assert.equal(identity[key], value);
  assert.equal(identity.appAsarSha256, dev.appAsarSha256);
  assert.equal(dev.checkpointSha256, checkpointSha256);
  assert.equal(dev.requiredEngineStamp, target.engineSource);
  assert.notEqual(dev.staleDevStamp, target.engineSource);
  assert.equal(dev.redistributable, false);
  for (const key of ['sha', 'os', 'arch', 'engineSha256', 'engineSource'])
    assert.equal(dev[key], target[key]);
  return { target, dev, speech };
}
