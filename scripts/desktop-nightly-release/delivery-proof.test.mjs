import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { promotionProof, standingDecision } from './delivery-proof.mjs';

const now = Date.parse('2027-01-02T01:00:00.000Z');
const policy = JSON.parse(
  readFileSync(new URL('./standing-policy.json', import.meta.url))
);
const decision = (action, reviewPR) => ({
  id: action + '-review',
  action,
  reviewPR,
  approvedBy: 'release-owner',
  inputs: Object.fromEntries(
    ['engine', 'release', 'signing', 'workflow'].map((key) => [
      key,
      'a'.repeat(64),
    ])
  ),
  validFrom: new Date(now - 1000).toISOString(),
  until: new Date(now + 1000).toISOString(),
});

test('standing authority defaults off and needs separate expiring reviews', () => {
  assert.throws(() => standingDecision(policy, 'sign', now), /disabled/u);
  const enabled = {
    ...policy,
    enabled: true,
    sign: decision('sign', 12),
    publish: decision('publish', 13),
  };
  assert.equal(standingDecision(enabled, 'sign', now).id, 'sign-review');
  assert.throws(
    () => standingDecision(enabled, 'publish', now + 1000),
    /inactive/u
  );
  assert.equal(
    standingDecision({ ...enabled, publish: null }, 'sign', now).id,
    'sign-review'
  );
  assert.throws(
    () => standingDecision({ ...enabled, publish: null }, 'publish', now),
    /missing/iu
  );
  enabled.publish.reviewPR = enabled.sign.reviewPR;
  assert.throws(() => standingDecision(enabled, 'sign', now), /separate/u);
});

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

test('the standing ceiling is fourteen days and does not lengthen the decision', () => {
  const sign = decision('sign', 12);
  const enabled = { ...policy, enabled: true, sign };
  sign.until = new Date(now - 1000 + 14 * 86_400_000).toISOString();
  assert.equal(standingDecision(enabled, 'sign', now).id, sign.id);
  sign.until = new Date(now - 999 + 14 * 86_400_000).toISOString();
  assert.throws(() => standingDecision(enabled, 'sign', now), /window/u);
  sign.until = new Date(now + 1000).toISOString();
  sign.approvedBy = 'self';
  assert.throws(() => standingDecision(enabled, 'sign', now), /approver/u);
});

test('two separate approval PRs cannot reuse the same decision ID', () => {
  const sign = decision('sign', 12);
  const publish = { ...decision('publish', 13), id: sign.id };
  assert.throws(
    () =>
      standingDecision(
        { ...policy, enabled: true, sign, publish },
        'sign',
        now
      ),
    /separate/u
  );
});
