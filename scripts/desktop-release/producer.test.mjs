import { fixtureTools } from './fixture-tools.mjs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { nativeContract } from '../../apps/desktop/app/src/main/engine/contract.ts';
import { digest } from './stable-checkpoint.mjs';
import { memoryStore, produceFixture } from './producer.mjs';
import { authenticate } from './checkpoint-receipt.mjs';
test('synthetic frame and independent read', (t) => {
  const tools = fixtureTools(t);
  if (!tools) return;
  assert.equal(typeof authenticate, 'function');
  const folder = mkdtempSync(join(tmpdir(), 'canary-fixture-'));
  t.after(() => rmSync(folder, { recursive: true }));
  const bytes = Buffer.from('synthetic-only');
  const record = {
    commit: 'a'.repeat(40),
    target: 'darwin-arm64',
    size: bytes.length,
    sha256: digest(bytes),
    contract: nativeContract,
  };
  const path = folder + '/lumen-darwin-arm64';
  writeFileSync(path, bytes);
  writeFileSync(path + '.json', JSON.stringify(record));
  const { contract, ...pin } = record;
  const selection = {
    channel: 'canary',
    checkpointSha256: 'b'.repeat(64),
    source: 'c'.repeat(40),
    tree: 'd'.repeat(40),
    parentSha256: 'e'.repeat(64),
    engine: { ...pin, lumenFormat: '23' },
  };
  const recipient =
    'age1hpxuc022kc5ac2jhtf6qqzqenf8hcgl07t7zg79unmnh0dvxd8qs8du86v';
  const policy = {
    folder,
    recipient,
    recipientSha256: digest(recipient),
    agePath: tools.agePath,
    ageDigest: tools.ageDigest,
  };
  const store = memoryStore();
  const run = (p = {}, s = store) =>
    produceFixture(selection, { ...policy, ...p }, s);
  const m = run(),
    k = m.objectKey;
  const obj = store.read(k);
  assert.deepEqual(obj.metadata, m);
  assert.equal(digest(obj.ciphertext), m.sha256);
  assert.equal(obj.ciphertext.length, m.size);
  assert.throws(() => store.create(k, obj), /duplicate/);
  obj.metadata.selection.source = 'bad';
  obj.ciphertext.fill(0);
  assert.deepEqual(store.read(k).metadata, m);
  assert.equal(digest(store.read(k).ciphertext), m.sha256);
  assert.throws(() => run({ ageDigest: 'bad' }), /tool mismatch/);
  assert.throws(
    () => run({ recipientSha256: digest(recipient + '\n') }),
    /recipient mismatch/
  );
  assert.throws(() => run({ recipient: recipient + '\n' }));
  assert.throws(
    () =>
      run(
        {},
        {
          ...store,
          read: (key) => ({ ...store.read(key), ciphertext: Buffer.alloc(1) }),
        }
      ),
    /readback/
  );
  assert.throws(
    () =>
      run(
        {},
        { ...store, read: (key) => ({ ...store.read(key), metadata: {} }) }
      ),
    assert.AssertionError
  );
  writeFileSync(path, Buffer.alloc(bytes.length));
  assert.throws(() => run(), /Unexpected shared engine/);
});
