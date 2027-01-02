import { nativeContract } from '../../apps/desktop/app/src/main/engine/contract.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { digest } from './stable-checkpoint.mjs';
import { frameService, serviceBytes } from '../desktop-canary/shared-input.mjs';
import { selectCanary, validateTransport } from './checkpoint-selection.mjs';

test('reject an equal-length engine substitution', () => {
  const bytes = Buffer.from('AAAA');
  const pin = {
    sha256: digest(bytes),
    size: bytes.length,
    target: 'darwin-arm64',
    commit: 'a'.repeat(40),
    lumenFormat: '23',
  };
  const { lumenFormat, ...record } = pin;
  assert.equal(lumenFormat, '23');
  const frame = Buffer.concat([
    Buffer.from(JSON.stringify({ ...record, contract: nativeContract }) + '\n'),
    bytes,
  ]);
  assert.deepEqual(serviceBytes(frame, pin), bytes);
  frame[frame.length - 1] ^= 1;
  assert.throws(() => serviceBytes(frame, pin));
});

const {
  STABLE_CHECKPOINT_DIR: dir,
  STABLE_PRIVATE_REPO: repo,
  CANARY_OFFLINE_SERVICE: folder,
} = process.env;
test(
  'protected source and service match synthetic transport',
  { skip: !folder },
  async () => {
    const selection = selectCanary(dir, repo);
    const frame = frameService(folder, selection.engine);
    // Synthetic transport, no credentials or real ciphertext.
    const cipher = Buffer.alloc(frame.length + 16, 7);
    const receipt = { selection, size: cipher.length, sha256: digest(cipher) };
    let calls = 0;
    const run = (r) =>
      validateTransport(dir, repo, r, cipher, async () => {
        calls++;
        return frame;
      });
    for (const key of [
      'source',
      'tree',
      'checkpointSha256',
      'parentSha256',
      'channel',
    ])
      await assert.rejects(
        run({ ...receipt, selection: { ...selection, [key]: 'wrong' } })
      );
    await assert.rejects(
      run({
        ...receipt,
        selection: {
          ...selection,
          engine: { ...selection.engine, sha256: '0'.repeat(64) },
        },
      })
    );
    cipher[0] ^= 1;
    await assert.rejects(run(receipt));
    assert.equal(calls, 0);
    cipher[0] ^= 1;
    const checked = await run(receipt);
    assert.deepEqual(checked.selection, selection);
    frame[frame.length - 1] ^= 1;
    assert.equal(digest(checked.engineBytes), selection.engine.sha256);
    await assert.rejects(run(receipt));
  }
);
