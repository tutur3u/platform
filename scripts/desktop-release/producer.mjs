import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { frameService } from '../desktop-canary/shared-input.mjs';
import { digest } from './stable-checkpoint.mjs';
import { selectCanary } from './checkpoint-selection.mjs';

// Test only. In-memory storage has no persistence guarantee.
export function memoryStore() {
  const objects = new Map();
  return Object.freeze({
    create(key, { metadata, ciphertext }) {
      assert.equal(key, 'sha256/' + digest(ciphertext));
      assert.equal(metadata.objectKey, key);
      assert.equal(metadata.size, ciphertext.length);
      assert.equal(metadata.sha256, digest(ciphertext));
      assert(!objects.has(key), 'duplicate');
      objects.set(key, {
        metadata: structuredClone(metadata),
        ciphertext: Buffer.from(ciphertext),
      });
    },
    read(key) {
      const { metadata, ciphertext } = objects.get(key);
      return {
        metadata: structuredClone(metadata),
        ciphertext: Buffer.from(ciphertext),
      };
    },
  });
}
export function offlineProducer({ dir, repo, ...policy }, store) {
  return produceFixture(selectCanary(dir, repo), policy, store);
}
// Test only. Synthetic harness supplies the expected selection in place of private inputs.
export function produceFixture(
  selection,
  { folder, recipient, recipientSha256, agePath, ageDigest },
  store
) {
  assert(
    typeof recipient === 'string' &&
      !/[^a-z0-9]/u.test(recipient) &&
      /^(?:age1[a-z0-9]{58}|age1pq1[a-z0-9]{1952})$/u.test(recipient),
    'invalid recipient'
  );
  assert.equal(
    digest(Buffer.from(recipient, 'ascii')),
    recipientSha256,
    'recipient mismatch'
  );
  const frame = frameService(folder, selection.engine);
  assert.equal(digest(readFileSync(agePath)), ageDigest, 'tool mismatch');
  const ciphertext = execFileSync(agePath, ['-r', recipient], {
    input: frame,
    env: { PATH: '/usr/bin:/bin' },
    stdio: ['pipe', 'pipe', 'pipe'],
    timeout: 30000,
    maxBuffer: selection.engine.size + 1048576,
  });
  const size = ciphertext.length;
  assert(
    size > selection.engine.size && size <= selection.engine.size + 1048576
  );
  const sha256 = digest(ciphertext);
  const objectKey = 'sha256/' + sha256;
  const metadata = {
    selection,
    size,
    sha256,
    objectKey,
    recipientSha256,
    ageDigest,
  };
  store.create(objectKey, {
    metadata: structuredClone(metadata),
    ciphertext: Buffer.from(ciphertext),
  });
  const read = store.read(objectKey);
  assert.deepEqual(read.metadata, metadata);
  assert(
    Buffer.isBuffer(read.ciphertext) && read.ciphertext.equals(ciphertext),
    'readback'
  );
  return metadata;
}
