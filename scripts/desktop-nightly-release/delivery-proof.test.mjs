import assert from 'node:assert/strict';
import test from 'node:test';
import { promotionProof } from './delivery-proof.mjs';

const now = Date.parse('2027-01-02T01:00:00.000Z');
const candidate = {
  source: 'a'.repeat(40),
  build: '27010201',
  version: '1.1.27010201',
  engineSha256: 'b'.repeat(64),
  zipSha256: 'c'.repeat(64),
  dmgSha256: 'd'.repeat(64),
  cipherSha256: 'e'.repeat(64),
};

function proofs() {
  return Object.fromEntries(
    ['signed', 'readBack', 'chat', 'installedUpdate'].map((stage, index) => [
      stage,
      {
        ...candidate,
        stage,
        passed: true,
        run: index + 1,
        job: index + 100,
        started: new Date(now + index * 1000).toISOString(),
        finished: new Date(now + (index + 1) * 1000).toISOString(),
        cases: ['new', 'replaced'],
        download: true,
        fromVersion: '1.1.26123102',
        fromZipSha256: 'f'.repeat(64),
      },
    ])
  );
}

test('promotion binds the file sums and all stages in order', () => {
  const exact = proofs();
  assert.equal(promotionProof(candidate, exact).tests.installedUpdate.job, 103);
  exact.chat.zipSha256 = 'a'.repeat(64);
  assert.throws(
    () => promotionProof(candidate, exact),
    /Different Nightly zip/u
  );
  const stale = proofs();
  stale.installedUpdate.started = exact.signed.started;
  assert.throws(() => promotionProof(candidate, stale), /out of order/u);
});
