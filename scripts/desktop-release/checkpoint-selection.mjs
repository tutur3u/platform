import assert from 'node:assert/strict';
import {
  checkpoint,
  checkpointSha256,
  digest,
  release,
} from './stable-checkpoint.mjs';
import { verifyTrees } from './stable-source.mjs';
import { serviceBytes } from '../desktop-canary/shared-input.mjs';

// Offline only. The caller supplies a protected bare repository and evidence
// directory. Never select a working tree, branch tip or installed Dev app.
export function selectCanary(directory, repository) {
  const { target, dev } = checkpoint(directory);
  assert.equal(dev.build, release.releaseBuild);
  assert.equal(dev.channel, 'dev');
  assert.equal(target.target, 'darwin-arm64');
  verifyTrees(repository, target);
  return Object.freeze({
    channel: 'canary',
    checkpointSha256,
    source: target.sha,
    tree: target.tree,
    parentSha256: dev.appAsarSha256,
    engine: Object.freeze({
      commit: target.engineSource,
      target: target.target,
      size: target.engineBytes,
      sha256: target.engineSha256,
      lumenFormat: String(target.engineFormat),
    }),
  });
}

// The authenticated receipt must come from independent protected storage.
// Decryption is supplied by the offline harness, never by the receipt.
export async function validateTransport(
  directory,
  repository,
  receipt,
  ciphertext,
  decode
) {
  const selection = selectCanary(directory, repository);
  assert.deepEqual(receipt.selection, selection);
  assert.ok(Buffer.isBuffer(ciphertext));
  assert.ok(
    ciphertext.length > selection.engine.size &&
      ciphertext.length <= selection.engine.size + 1048576
  );
  assert.equal(ciphertext.length, receipt.size);
  const bytes = Buffer.from(ciphertext);
  const pin = digest(bytes);
  assert.equal(pin, receipt.sha256);
  const frame = await decode(bytes);
  assert.ok(Buffer.isBuffer(frame));
  assert.ok(frame.length <= selection.engine.size + 16384);
  const engineBytes = Buffer.from(serviceBytes(frame, selection.engine));
  return { selection, transportSha256: pin, engineBytes };
}
