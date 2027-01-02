import assert from 'node:assert/strict';
import { IDENTIFIER, versionOf } from './contract.mjs';
import { DAILY_ATTEMPTS } from './daily-slot.mjs';

const SHA = /^[a-f0-9]{40}$/u;
const DIGEST = /^[a-f0-9]{64}$/u;
const RUN_ID = /^[1-9]\d*$/u;
const HOUR = 3_600_000;
const checks = [
  'security-checks.yaml',
  'type-check.yaml',
  'oxc-check.yaml',
  'turbo-unit-tests.yaml',
];
const stages = ['signed', 'readBack', 'chat', 'installedUpdate'];
const timestamp = (value) => {
  const time = Date.parse(value);
  assert.ok(
    Number.isFinite(time) && new Date(time).toISOString() === value,
    'Invalid decision time'
  );
  return time;
};

/** Use a fresh protected-main read for each decision. */
export function standingDecision(policy, action, now) {
  assert.ok(['sign', 'publish'].includes(action), 'Unknown Nightly decision');
  assert.ok(Number.isSafeInteger(now) && now > 0, 'Invalid clock');
  assert.equal(policy.enabled, true, 'Standing Nightly approval is disabled');
  assert.equal(policy.schema, 1);
  assert.equal(policy.channel, 'nightly');
  assert.equal(policy.app, IDENTIFIER);
  assert.equal(policy.target, 'macos-arm64');
  assert.equal(policy.maxValidityHours, 14 * 24);
  assert.equal(policy.signedBuildsPerDay, 1);
  assert.equal(policy.attemptsPerDay, DAILY_ATTEMPTS);
  assert.deepEqual(policy.requiredChecks, checks);
  const decision = policy[action];
  assert.equal(decision?.action, action, 'Missing Nightly decision');
  assert.ok(
    Number.isSafeInteger(decision.reviewPR) && decision.reviewPR > 0,
    'Missing decision pull request'
  );
  assert.match(decision.approvedBy ?? '', /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/u);
  assert.notEqual(
    decision.approvedBy.toLowerCase(),
    'self',
    'Missing decision approver'
  );
  assert.deepEqual(Object.keys(decision.inputs ?? {}).sort(), [
    'engine',
    'release',
    'signing',
    'workflow',
  ]);
  for (const hash of Object.values(decision.inputs)) assert.match(hash, DIGEST);
  assert.match(decision.id ?? '', /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/u);
  const from = timestamp(decision.validFrom);
  const until = timestamp(decision.until);
  assert.ok(
    until > from && until - from <= policy.maxValidityHours * HOUR,
    'Invalid Nightly approval window'
  );
  assert.ok(from <= now && now < until, 'Nightly approval is inactive');
  const other = policy[action === 'sign' ? 'publish' : 'sign'];
  if (other) {
    assert.notEqual(decision.id, other.id, 'Decisions must be separate');
    assert.notEqual(
      decision.reviewPR,
      other.reviewPR,
      'Reviews must be separate'
    );
  }
  return policy[action];
}

/** Verify fixed file identity and time order across independently read job receipts. */
export function promotionProof(candidate, proofs) {
  const {
    source,
    build,
    version,
    engineSha256,
    zipSha256,
    dmgSha256,
    cipherSha256,
  } = candidate;
  assert.match(source, SHA);
  assert.match(build, /^\d{8}$/u);
  assert.equal(version, versionOf({ build }));
  for (const value of [engineSha256, zipSha256, dmgSha256, cipherSha256])
    assert.match(value, DIGEST);
  let finished = 0;
  const seen = new Set();
  const bound = {};
  for (const stage of stages) {
    const proof = proofs[stage];
    assert.equal(proof?.stage, stage, 'Missing Nightly stage');
    assert.equal(proof.passed, true, 'Nightly stage failed');
    assert.match(String(proof.run), RUN_ID);
    assert.match(String(proof.job), RUN_ID);
    assert.ok(!seen.has(proof.job), 'Nightly stages need distinct jobs');
    seen.add(proof.job);
    for (const field of [
      'source',
      'build',
      'version',
      'engineSha256',
      'zipSha256',
      'dmgSha256',
      'cipherSha256',
    ])
      assert.equal(
        proof[field],
        candidate[field],
        'Different Nightly ' + field
      );
    const started = timestamp(proof.started);
    const ended = timestamp(proof.finished);
    assert.ok(
      finished <= started && started < ended,
      'Nightly stages ran out of order'
    );
    finished = ended;
    bound[stage] = { run: proof.run, job: proof.job, finished: proof.finished };
  }
  assert.deepEqual(proofs.chat.cases, ['new', 'replaced']);
  assert.equal(proofs.installedUpdate.download, true);
  assert.match(proofs.installedUpdate.fromVersion, /^1\.1\.\d{8}$/u);
  assert.ok(
    proofs.installedUpdate.fromVersion < version,
    'Update did not start from an earlier Nightly'
  );
  assert.match(proofs.installedUpdate.fromZipSha256, DIGEST);
  return {
    app: IDENTIFIER,
    source,
    build,
    version,
    engineSha256,
    zipSha256,
    dmgSha256,
    cipherSha256,
    tests: bound,
    fromVersion: proofs.installedUpdate.fromVersion,
    fromZipSha256: proofs.installedUpdate.fromZipSha256,
  };
}
