import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import test from 'node:test';
import { issueFixture } from './issuer.mjs';
import { authenticate } from './checkpoint-receipt.mjs';
import { digest } from './stable-checkpoint.mjs';

test('offline fixture verifies independent read and records exact spend tuple', async () => {
  const { publicKey: issuer, privateKey } = generateKeyPairSync('ed25519');
  const selection = { engine: { size: 1 } };
  const ciphertext = Buffer.from('synthetic');
  const sha256 = digest(ciphertext);
  const proposal = {
    selection,
    size: ciphertext.length,
    sha256,
    objectKey: 'sha256/' + sha256,
    recipientSha256: 'a'.repeat(64),
    ageDigest: 'b'.repeat(64),
  };
  let now = 20;
  const rows = [];
  const policy = {
    issuer,
    ageDigest: proposal.ageDigest,
    recipientSha256: proposal.recipientSha256,
    clock: () => now,
    sign: (bytes) => sign(null, bytes, privateKey),
    read: (key) => {
      assert.equal(key, proposal.objectKey);
      return { metadata: structuredClone(proposal), ciphertext };
    },
    issue: (...args) => {
      rows.push(args);
      return true;
    },
  };
  for (const change of [
    { objectKey: 'other' },
    { selection: {} },
    { size: 1 },
    { recipientSha256: 'c'.repeat(64) },
    { ageDigest: 'd'.repeat(64) },
  ]) {
    await assert.rejects(
      issueFixture(selection, { ...proposal, ...change }, policy)
    );
  }
  for (const change of [
    { read: () => ({ metadata: {}, ciphertext }) },
    {
      read: () => ({
        metadata: proposal,
        ciphertext: Buffer.alloc(ciphertext.length),
      }),
    },
    { sign: () => Buffer.alloc(64) },
    { issue: () => false },
  ])
    await assert.rejects(
      issueFixture(selection, proposal, { ...policy, ...change })
    );
  assert.equal(rows.length, 0);
  const { challenge, packet } = await issueFixture(selection, proposal, policy);
  const { item } = authenticate(
    packet.raw,
    packet.signature,
    issuer,
    challenge,
    policy.clock
  );
  assert.equal(item.sha256, digest(packet.ciphertext));
  assert.deepEqual(rows, [[challenge, digest(packet.raw), 20, 300020]]);
  await assert.rejects(
    issueFixture(selection, proposal, {
      ...policy,
      issue: () => {
        now += 300000;
        return true;
      },
    })
  );
});
