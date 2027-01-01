import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { authorizeStanding, requireFindings } from './standing-admission.mjs';

const source = 'a'.repeat(40);
const now = Date.parse('2027-01-02T01:00:00.000Z');
const inputs = Object.fromEntries(
  ['release', 'signing', 'workflow', 'engine'].map((name) => [
    name,
    'd'.repeat(64),
  ])
);
const date = (offset) => new Date(now + offset).toISOString();

function findings() {
  return {
    run: {
      id: 20,
      run_attempt: 1,
      head_sha: source,
      head_branch: 'main',
      repository: { full_name: 'tutur3u/platform' },
      event: 'schedule',
      path: '.github/workflows/security-checks.yaml',
      status: 'completed',
    },
    job: {
      name: 'Findings register',
      run_id: 20,
      run_attempt: 1,
      head_sha: source,
      status: 'completed',
      conclusion: 'success',
      started_at: date(-2000),
      completed_at: date(-500),
      steps: ['Build findings register', 'Keep redacted findings register'].map(
        (name) => ({ name, conclusion: 'success' })
      ),
    },
    register: {
      sha: source,
      format: 'tuturuuu-security-register/v1',
      generatedAt: date(-1000),
      coverage: [
        'bun-audit',
        'gitleaks',
        'dependabot',
        'code-scanning',
        'risk-acceptances',
      ].map((source) => ({ source, status: 'scanned' })),
      entries: [],
      blockers: [],
    },
    acceptances: [],
  };
}

test('a red, stale, or differently pinned register refuses even with a redacted artifact', () => {
  const evidence = findings();
  requireFindings(evidence, source, now);
  assert.throws(
    () => requireFindings(evidence, source, now + 86_400_000),
    /stale/u
  );
  assert.throws(
    () => requireFindings(evidence, 'b'.repeat(40), now),
    /Other Findings/u
  );
  evidence.job.conclusion = 'failure';
  assert.throws(() => requireFindings(evidence, source, now), /job is red/u);
});

test('an exact accepted security finding is rechecked at the point of use', () => {
  const evidence = findings();
  evidence.register.entries.push({
    id: 'finding-1',
    severity: 'critical',
    status: 'accepted',
  });
  evidence.acceptances.push({
    findingId: 'finding-1',
    sourceSha: source,
    status: 'accepted',
    approvedBy: 'release-owner',
    proposedAt: date(-3000),
    approvedAt: date(-2000),
    expiresAt: date(1),
  });
  requireFindings(evidence, source, now);
  assert.throws(
    () => requireFindings(evidence, source, now + 1),
    /unaccepted/u
  );
  evidence.acceptances[0].expiresAt = date(1000);
  evidence.acceptances[0].sourceSha = 'b'.repeat(40);
  assert.throws(() => requireFindings(evidence, source, now), /unaccepted/u);
});

function fixture() {
  const policy = JSON.parse(
    readFileSync(new URL('./standing-policy.json', import.meta.url))
  );
  policy.enabled = true;
  policy.approvers = ['release-owner'];
  for (const [action, reviewPR] of [
    ['sign', 12],
    ['publish', 13],
  ])
    policy[action] = {
      action,
      inputs,
      reviewPR,
      id: action + '-review',
      approvedBy: 'release-owner',
      validFrom: date(-1000),
      until: date(1000),
    };
  const main = {
    protectedMain: true,
    head: source,
    stop: false,
    policyBytes: JSON.stringify({ ...policy, sign: null, publish: null }),
    decisionBytes: JSON.stringify(policy.sign),
    otherDecisionBytes: null,
  };
  const word = { source, id: 'new-item', sha256: 'e'.repeat(64) };
  const candidate = { source, inputs, words: [word] };
  const readers = {
    readProtected: async () => structuredClone(main),
    readChecks: async () => ({
      source,
      ok: true,
      gates: Object.fromEntries(
        policy.requiredChecks.map((name, i) => [
          name,
          { runId: i + 1, attempt: 1 },
        ])
      ),
    }),
    readFindings: async () => findings(),
    readInputHashes: async () => inputs,
    readDecisionReview: async () => ({
      repository: 'tutur3u/platform',
      base: 'main',
      merged: true,
      onMainAt: source,
      number: 12,
      author: 'writer',
      headSha: 'b'.repeat(40),
      mergeSha: 'c'.repeat(40),
      path: 'scripts/desktop-nightly-release/standing-sign.json',
      reviewedSha256: createHash('sha256')
        .update(main.decisionBytes)
        .digest('hex'),
      reviews: [
        {
          state: 'APPROVED',
          commit: 'b'.repeat(40),
          reviewer: 'release-owner',
        },
      ],
    }),
    readNewsReviews: async () => [
      { ...word, approved: true, onMain: true, reviewer: 'reviewer' },
    ],
  };
  return { readers, candidate, main };
}

test('standing admission fails closed on changed inputs, missing review or unavailable or changed stop', async () => {
  const { readers, candidate, main } = fixture();
  const authorize = (other = candidate) =>
    authorizeStanding('sign', other, readers, () => now);
  assert.equal((await authorize()).id, 'sign-review');
  await assert.rejects(
    authorize({ ...candidate, inputs: { ...inputs, engine: 'f'.repeat(64) } }),
    /input hashes/u
  );
  const reviews = readers.readNewsReviews;
  readers.readNewsReviews = async () => [];
  await assert.rejects(authorize(), /news lacks/u);
  readers.readNewsReviews = reviews;
  let reads = 0;
  readers.readProtected = async () => ({
    ...main,
    stop: ++reads === 1 ? false : undefined,
  });
  await assert.rejects(authorize(), /stopped/u);
  assert.equal(reads, 2);
});

test('an invented, self-reviewed or different decision file cannot authorize', async () => {
  const { readers, candidate } = fixture();
  const proof = await readers.readDecisionReview();
  for (const changed of [
    { merged: false },
    { number: 314 },
    { author: 'Release-Owner' },
    { onMainAt: 'c'.repeat(40) },
    { reviews: [] },
    { reviewedSha256: 'f'.repeat(64) },
  ]) {
    readers.readDecisionReview = async () => ({ ...proof, ...changed });
    await assert.rejects(
      authorizeStanding('sign', candidate, readers, () => now)
    );
  }
});

test('the last protected read cannot outlast a decision or security report', async () => {
  for (const isFindingAge of [false, true]) {
    const { main, readers, candidate } = fixture();
    let clock = now;
    if (isFindingAge) {
      main.decisionBytes = JSON.stringify({
        ...JSON.parse(main.decisionBytes),
        until: date(2 * 86_400_000),
      });
    }
    let reads = 0;
    readers.readProtected = async () => {
      if (++reads === 2) clock = now + (isFindingAge ? 86_400_000 : 1000);
      return main;
    };
    await assert.rejects(
      authorizeStanding('sign', candidate, readers, () => clock),
      isFindingAge ? /stale/u : /inactive/u
    );
  }
});

test('missing exact-check receipts and expired or overlong acceptances refuse', async () => {
  const { readers, candidate } = fixture();
  const checks = await readers.readChecks();
  for (const change of [
    { ok: false },
    { source: 'd'.repeat(40) },
    { gates: {} },
    { gates: { ...checks.gates, 'type-check.yaml': { runId: 1, attempt: 0 } } },
  ]) {
    readers.readChecks = async () => ({ ...checks, ...change });
    await assert.rejects(
      authorizeStanding('sign', candidate, readers, () => now)
    );
  }
  const evidence = findings();
  evidence.register.entries = [
    { id: 'unknown-blocker', severity: 'unknown', status: 'open' },
  ];
  evidence.register.blockers = ['unknown-blocker'];
  assert.throws(() => requireFindings(evidence, source, now), /unaccepted/u);
  evidence.acceptances = [
    {
      findingId: 'unknown-blocker',
      sourceSha: source,
      status: 'accepted',
      approvedBy: 'reviewer',
      proposedAt: date(-1000),
      approvedAt: date(-100),
      expiresAt: date(91 * 86_400_000),
    },
  ];
  assert.throws(() => requireFindings(evidence, source, now), /unaccepted/u);
});

test('a lookalike job or incomplete scanner coverage cannot certify the register', () => {
  for (const fault of [
    (e) => {
      e.run.event = 'push';
    },
    (e) => {
      e.job.run_attempt = 2;
    },
    (e) => {
      e.job.head_sha = 'c'.repeat(40);
    },
    (e) => {
      e.job.steps.pop();
    },
    (e) => {
      e.job.steps[0].conclusion = 'skipped';
    },
    (e) => {
      e.register.coverage.pop();
    },
    (e) => {
      e.register.coverage[0].status = 'unavailable';
    },
    (e) => {
      e.register.generatedAt = date(-2500);
    },
  ]) {
    const evidence = findings();
    fault(evidence);
    assert.throws(() => requireFindings(evidence, source, now));
  }
});

test('standing publication refuses missing delivery evidence at admission', async () => {
  const { main, candidate, readers } = fixture();
  const sign = JSON.parse(main.decisionBytes);
  const publish = {
    ...sign,
    action: 'publish',
    id: 'publish-approval',
    reviewPR: 13,
  };
  main.otherDecisionBytes = main.decisionBytes;
  main.decisionBytes = JSON.stringify(publish);
  const proof = await readers.readDecisionReview();
  readers.readDecisionReview = async () => ({
    ...proof,
    number: 13,
    path: 'scripts/desktop-nightly-release/standing-publish.json',
  });
  const exact = {
    ...candidate,
    version: '1.1.27010201',
    build: '27010201',
    engineSha256: 'e'.repeat(64),
    zipSha256: 'e'.repeat(64),
    dmgSha256: 'e'.repeat(64),
    cipherSha256: 'e'.repeat(64),
    proofs: {},
  };
  await assert.rejects(
    authorizeStanding('publish', exact, readers, () => now),
    /Missing Nightly stage/u
  );
});

test('open findings with unknown severity hold even when omitted from blockers', () => {
  const evidence = findings();
  evidence.register.entries.push({
    id: 'unrated',
    status: 'open',
    severity: 'unknown',
  });
  assert.throws(() => requireFindings(evidence, source, now), /unaccepted/u);
});

test('a changed main tip or lost branch protection after qualification refuses', async () => {
  const { main, candidate, readers } = fixture();
  for (const change of [
    { head: 'f'.repeat(40) },
    { protectedMain: false },
    { otherDecisionBytes: '{}' },
  ]) {
    let reads = 0;
    readers.readProtected = async () =>
      ++reads === 1 ? main : { ...main, ...change };
    await assert.rejects(
      authorizeStanding('sign', candidate, readers, () => now)
    );
  }
});

test('the runner hashes must match the independently read approved input hashes', async () => {
  const { readers, candidate } = fixture();
  readers.readInputHashes = async () => ({
    ...inputs,
    signing: 'f'.repeat(64),
  });
  await assert.rejects(
    authorizeStanding('sign', candidate, readers, () => now),
    /Computed Nightly input hashes changed/u
  );
});

test('register hash, approver list, companion read and final bytes are independently required', async () => {
  const evidence = findings();
  evidence.register.sha = 'b'.repeat(40);
  assert.throws(() => requireFindings(evidence, source, now));
  for (const fault of [
    { policyBytes: '{}' },
    { decisionBytes: '{}' },
    { otherDecisionBytes: undefined },
  ]) {
    const { main, candidate, readers } = fixture();
    let reads = 0;
    readers.readProtected = async () =>
      ++reads === 1 ? main : { ...main, ...fault };
    await assert.rejects(
      authorizeStanding('sign', candidate, readers, () => now),
      /Standing decision file changed|Other standing decision changed/u
    );
  }
  const { main, candidate, readers } = fixture();
  main.policyBytes = JSON.stringify({
    ...JSON.parse(main.policyBytes),
    approvers: ['someone-else'],
  });
  await assert.rejects(
    authorizeStanding('sign', candidate, readers, () => now),
    /approver/u
  );
  delete main.otherDecisionBytes;
  await assert.rejects(
    authorizeStanding('sign', candidate, readers, () => now),
    /was not read/u
  );
});
