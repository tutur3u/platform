import assert from 'node:assert/strict';
import { randomBytes, verify } from 'node:crypto';
import { digest } from './stable-checkpoint.mjs';
import { selectCanary } from './checkpoint-selection.mjs';

// Offline only. The issuer owns selection, read, clock, pins and issue capability.
export async function offlineIssuer(proposal, policy) {
  return issueFixture(selectCanary(policy.dir, policy.repo), proposal, policy);
}

// Test only. Never supply a production signing capability.
export async function issueFixture(expected, proposal, policy) {
  const selection = structuredClone(expected);
  const { recipientSha256, ageDigest, clock, read, issue, sign, issuer } =
    policy;
  const { size, sha256 } = proposal;
  for (const pin of [recipientSha256, ageDigest, sha256]) {
    assert.match(pin, /^[0-9a-f]{64}$/u);
  }
  assert.equal(issuer.type, 'public');
  assert.equal(issuer.asymmetricKeyType, 'ed25519');
  assert.ok(
    Number.isSafeInteger(size) &&
      size > selection.engine.size &&
      size <= selection.engine.size + 1048576
  );
  const objectKey = 'sha256/' + sha256;
  const metadata = {
    selection,
    size,
    sha256,
    objectKey,
    recipientSha256,
    ageDigest,
  };
  assert.deepEqual(proposal, metadata);
  const stored = await read(objectKey);
  assert.deepEqual(stored.metadata, metadata);
  assert.ok(Buffer.isBuffer(stored.ciphertext));
  assert.equal(stored.ciphertext.length, size);
  const ciphertext = Buffer.from(stored.ciphertext);
  assert.equal(digest(ciphertext), sha256);

  const challenge = randomBytes(32).toString('hex');
  const start = clock();
  assert.ok(Number.isSafeInteger(start) && start >= 0);
  const end = start + 300000;
  assert.ok(Number.isSafeInteger(end));
  const raw = Buffer.from(
    JSON.stringify({
      selection,
      challenge,
      purpose: 'canary-offline-v1',
      start,
      end,
      size,
      sha256,
    })
  );
  assert.ok(raw.length <= 16384);
  const signature = Buffer.from(await sign(Buffer.from(raw)));
  assert.ok(verify(null, raw, issuer, signature));
  function fresh() {
    const now = clock();
    assert.ok(Number.isSafeInteger(now) && start <= now && now < end);
  }
  fresh();
  assert.equal(await issue(challenge, digest(raw), start, end), true);
  fresh();
  return { challenge, packet: { raw, signature, ciphertext } };
}
