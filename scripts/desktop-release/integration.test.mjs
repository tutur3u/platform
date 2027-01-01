import { fixtureTools } from './fixture-tools.mjs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { issueFixture } from './issuer.mjs';
import { ledger } from './ledger.mjs';
import { generateKeyPairSync, sign } from 'node:crypto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { nativeContract } from '../../apps/desktop/app/src/main/engine/contract.ts';
import { digest } from './stable-checkpoint.mjs';
import { memoryStore, produceFixture } from './producer.mjs';
import { authenticate } from './checkpoint-receipt.mjs';
test('producer to issuer to exact SQLite spend', async (t) => {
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
  const independentSelection = structuredClone(selection);
  const proposal = produceFixture(selection, policy, store);
  const { publicKey: issuer, privateKey } = generateKeyPairSync('ed25519');
  const clock = () => 1000;
  const file = folder + '/spent.db';
  const writer = ledger(file, clock);
  const issuance = {
    issuer,
    clock,
    issue: writer.issue,
    read: store.read,
    sign: (b) => sign(null, b, privateKey),
    ageDigest: policy.ageDigest,
    recipientSha256: policy.recipientSha256,
  };
  const { packet, challenge } = await issueFixture(
    independentSelection,
    proposal,
    issuance
  );
  writer.close();
  const { item } = authenticate(
    packet.raw,
    packet.signature,
    issuer,
    challenge,
    clock
  );
  assert.deepEqual(item.selection, independentSelection);
  assert.equal(item.sha256, digest(packet.ciphertext));
  assert.equal(item.size, packet.ciphertext.length);
  const hash = digest(packet.raw);
  const reader = ledger(file, clock);
  const check = ({ consume }) => {
    assert.equal(consume(challenge, item.end, digest('wrong')), false);
    assert.equal(consume(challenge, item.end - 1, hash), false);
    assert.equal(consume(digest('wrong'), item.end, hash), false);
    assert.equal(consume(challenge, item.end, hash), true);
    assert.equal(consume(challenge, item.end, hash), false);
  };
  check({ consume: reader.consume });
  reader.close();
  const restart = ledger(file, clock);
  assert.equal(restart.consume(challenge, item.end, hash), false);
  restart.close();
});
