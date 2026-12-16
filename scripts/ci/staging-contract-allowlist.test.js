// REV-6459-6: supabase-production.yaml accepts a staging migration marker only
// from producer revisions whose supabase-staging.yaml blob is allowlisted.
// The list holds the current blob plus blobs from main's history (and #6453,
// the base of this stack); blobs from rejected or intermediate branch heads
// must not linger, so the list is pinned exactly.
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { readStagingProof } = require('./fixtures/staging-proof-source.cjs');

const root = path.resolve(__dirname, '../..');
const read = (file) => fs.readFileSync(path.join(root, file));

function gitBlob(bytes) {
  return createHash('sha1')
    .update(`blob ${bytes.length}\0`)
    .update(bytes)
    .digest('hex');
}

test('the staging contract allowlist is exactly current plus main history', () => {
  const production = read(
    '.github/workflows/supabase-production.yaml'
  ).toString('utf8');
  const { source: proof } = readStagingProof(production);
  const match = /\[\s*workflowPath,\s*\[([^\]]*)\]\s*,?\s*\]/u.exec(proof);
  assert.ok(match, 'staging contract allowlist not found');
  const allowed = [...match[1].matchAll(/'([0-9a-f]{40})'/gu)].map(
    ([, sha]) => sha
  );
  const current = gitBlob(read('.github/workflows/supabase-staging.yaml'));
  assert.deepEqual(allowed, [
    // main: preserve pending protected workflow runs (legacy fixture)
    'c80066e1cd038fcda3bd6c1a79c0b12993b94b49',
    // main: preserve exact-target staging evidence
    '70937258932e55cf611c2896b788da0392c09717',
    // main: #6453 same-repository push for workflow_run consumers
    '68449e684d33ca9608e6c873563ca3092543ca6c',
    // main: #6459 accepts any SHA reachable from main
    'ec2f81d196eff45ba05d2b87ad5bd1bb98b194da',
    // main: before #6948 moved migration credentials into environments
    'd880c279f37b63628706b195e5397be1cf25acd5',
    // main: #6948 protected migration environments and project binding
    '40f1cc37c1b4c0ed2b9976019c95eb145311c77d',
    // main: Supabase CLI 2.121.0 push producer before the v3 --remote form
    '74fb269fcc135b0467c19d82286f1c3484c7d4f7',
    '1389bebec73ba2585dba8fcd28c143343dd78f53',
    // main: one FIFO migration lane before the read-only marker lane
    '3603d67e31b276b97bdf36d683a9b5555e751278',
    current,
  ]);
  for (const rejected of [
    '8123f16d927bcac4075f4e01b520b7d8f5eec0b2',
    '9a3488316e0d13eccf7c5978791c04e5c0e07235',
    '7510bb52a80d475f768698aa47acdb34114956d7',
    '4ef3b2d74131a57cdab234244981886cf3bd3ad8',
  ]) {
    assert.ok(!allowed.includes(rejected), rejected);
  }
});

test('direct push producers are exactly the push-era blobs plus current', () => {
  const production = read(
    '.github/workflows/supabase-production.yaml'
  ).toString('utf8');
  const { source: proof } = readStagingProof(production);
  const match = /const directPushContracts = new Set\(\[([^\]]*)\]\)/u.exec(
    proof
  );
  assert.ok(match, 'direct push producer allowlist not found');
  const allowed = [...match[1].matchAll(/'([0-9a-f]{40})'/gu)].map(
    ([, sha]) => sha
  );
  assert.deepEqual(allowed, [
    '74fb269fcc135b0467c19d82286f1c3484c7d4f7',
    '1389bebec73ba2585dba8fcd28c143343dd78f53',
    '3603d67e31b276b97bdf36d683a9b5555e751278',
    gitBlob(read('.github/workflows/supabase-staging.yaml')),
  ]);
});
