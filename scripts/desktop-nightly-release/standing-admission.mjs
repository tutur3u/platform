import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promotionProof, standingDecision } from './delivery-proof.mjs';

const day = 86_400_000;
const digest = /^[a-f0-9]{64}$/u;
const gitSha = /^[a-f0-9]{40}$/u;
const name = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/u;
const scanners = [
  'bun-audit',
  'gitleaks',
  'dependabot',
  'code-scanning',
  'risk-acceptances',
];
const exactDate = (value) => {
  const time = Date.parse(value);
  assert.ok(Number.isFinite(time), 'Missing or invalid evidence time');
  return time;
};

function accepted(finding, source, acceptances, now) {
  return acceptances.some(
    (entry) =>
      entry.status === 'accepted' &&
      entry.findingId === finding.id &&
      entry.sourceSha === source &&
      name.test(entry.approvedBy ?? '') &&
      Number.isFinite(Date.parse(entry.approvedAt)) &&
      Date.parse(entry.proposedAt) <= Date.parse(entry.approvedAt) &&
      Date.parse(entry.approvedAt) <= now &&
      now < Date.parse(entry.expiresAt) &&
      Date.parse(entry.expiresAt) - Date.parse(entry.proposedAt) <= 90 * day
  );
}

export function requireFindings(
  { run, job, register, acceptances },
  source,
  now
) {
  assert.equal(run?.repository?.full_name, 'tutur3u/platform');
  assert.equal(run.head_branch, 'main');
  assert.ok(
    ['schedule', 'workflow_dispatch'].includes(run.event),
    'Untrusted Findings register trigger'
  );
  assert.equal(run.path, '.github/workflows/security-checks.yaml');
  assert.equal(run.status, 'completed');
  assert.equal(run.head_sha, source, 'Other Findings register source');
  assert.equal(job?.name, 'Findings register');
  assert.equal(job.run_id, run.id);
  assert.equal(job.run_attempt, run.run_attempt);
  assert.equal(job.head_sha, source);
  assert.equal(job.status, 'completed');
  assert.equal(job.conclusion, 'success', 'Findings register job is red');
  for (const name of [
    'Build findings register',
    'Keep redacted findings register',
  ]) {
    const matched = job.steps.filter((step) => step.name === name);
    assert.equal(matched.length, 1, 'Missing Findings register step');
    assert.equal(
      matched[0].conclusion,
      'success',
      'Findings register step failed'
    );
  }
  assert.equal(register?.format, 'tuturuuu-security-register/v1');
  assert.equal(register.sha, source);
  const generated = exactDate(register.generatedAt);
  assert.ok(
    generated <= now && now - generated <= day,
    'Findings register is stale'
  );
  assert.ok(
    generated >= exactDate(job.started_at) &&
      generated <= exactDate(job.completed_at),
    'Findings register is outside its job'
  );
  for (const scanner of scanners) {
    const matched = register.coverage.filter(
      ({ source }) => source === scanner
    );
    assert.equal(matched.length, 1, 'Missing Findings register coverage');
    assert.equal(
      matched[0].status,
      'scanned',
      'Findings register coverage unavailable'
    );
  }
  const entries = new Map(register.entries.map((entry) => [entry.id, entry]));
  assert.equal(entries.size, register.entries.length, 'Duplicate finding ID');
  for (const id of register.blockers)
    assert.ok(entries.has(id), 'Unknown Findings register blocker');
  for (const entry of entries.values()) {
    if (
      !register.blockers.includes(entry.id) &&
      ['low', 'medium', 'info'].includes(entry.severity)
    )
      continue;
    if (entry.status === 'fixed' && !register.blockers.includes(entry.id))
      continue;
    assert.ok(
      accepted(entry, source, acceptances, now),
      'Open or unaccepted high or critical finding'
    );
  }
}

function requireNews(words, reviews) {
  assert.ok(
    Array.isArray(words) && words.length > 0,
    'No reviewed Nightly news'
  );
  for (const { id, source, sha256 } of words) {
    assert.match(source, gitSha);
    assert.match(sha256, digest);
    assert.ok(
      reviews.some(
        (review) =>
          review.id === id &&
          review.source === source &&
          review.sha256 === sha256 &&
          review.approved === true &&
          review.onMain === true &&
          name.test(review.reviewer ?? '')
      ),
      'Nightly news lacks its source review'
    );
  }
}

export function requireDecisionReview(proof, bytes, decision, protectedHead) {
  const digest = createHash('sha256').update(bytes).digest('hex');
  assert.equal(proof?.repository, 'tutur3u/platform');
  assert.equal(proof.base, 'main');
  assert.equal(proof.merged, true);
  assert.equal(proof.onMainAt, protectedHead);
  assert.equal(
    proof.number,
    decision.reviewPR,
    'Decision came from another pull request'
  );
  assert.equal(
    proof.path,
    `scripts/desktop-nightly-release/standing-${decision.action}.json`
  );
  assert.equal(proof.reviewedSha256, digest, 'Reviewed decision bytes differ');
  assert.ok(
    Number.isSafeInteger(proof.number) && proof.number > 0,
    'Missing decision pull request'
  );
  assert.match(proof.headSha, gitSha);
  assert.match(proof.mergeSha, gitSha);
  assert.match(proof.author, name);
  const independent = proof.reviews?.some(
    (review) =>
      review.state === 'APPROVED' &&
      review.commit === proof.headSha &&
      review.reviewer === decision.approvedBy &&
      review.reviewer.toLowerCase() !== proof.author.toLowerCase()
  );
  assert.ok(independent, 'Independent decision review missing');
}

function protectedStop(record) {
  assert.equal(record?.protectedMain, true, 'Unreadable Nightly stop switch');
  assert.match(record.head, gitSha);
  assert.equal(record.stop, false, 'Nightly release is stopped');
  return record.head;
}

/**
 * Readers resolve immutable GitHub run, job and review evidence. The protected
 * reader must obtain fresh main; network or malformed responses refuse.
 */
export async function authorizeStanding(
  action,
  candidate,
  readers,
  now = Date.now
) {
  const main = await readers.readProtected();
  const head = protectedStop(main);
  const policy = JSON.parse(main.policyBytes);
  const other = action === 'sign' ? 'publish' : 'sign';
  assert.ok(
    Object.hasOwn(main, 'otherDecisionBytes'),
    'Other standing decision was not read'
  );
  policy[other] =
    main.otherDecisionBytes === null
      ? null
      : JSON.parse(main.otherDecisionBytes);
  if (action === 'publish')
    assert.ok(policy[other], 'Missing signing decision');
  policy[action] = JSON.parse(main.decisionBytes);
  const decision = standingDecision(policy, action, now());
  assert.deepEqual(
    candidate.inputs,
    decision.inputs,
    'Nightly input hashes changed'
  );
  const [checks, findings, reviews, decisionReview, inputs] = await Promise.all(
    [
      readers.readChecks(candidate.source, head),
      readers.readFindings(candidate.source, head),
      readers.readNewsReviews(candidate.words, head),
      readers.readDecisionReview(decision, head),
      readers.readInputHashes(candidate.source, head),
    ]
  );
  assert.deepEqual(
    inputs,
    decision.inputs,
    'Computed Nightly input hashes changed'
  );
  assert.equal(checks.ok, true, 'Required checks failed');
  assert.equal(
    checks.source,
    candidate.source,
    'Required checks are on another source'
  );
  for (const gate of policy.requiredChecks) {
    const proof = checks.gates?.[gate];
    assert.ok(
      Number.isSafeInteger(proof?.runId) &&
        proof.runId > 0 &&
        Number.isSafeInteger(proof.attempt) &&
        proof.attempt > 0,
      'Required check is missing'
    );
  }
  requireNews(candidate.words, reviews);
  const final = await readers.readProtected();
  assert.equal(
    protectedStop(final),
    head,
    'Protected main changed during Nightly admission'
  );
  assert.equal(
    final.policyBytes,
    main.policyBytes,
    'Standing decision file changed'
  );
  assert.equal(
    final.decisionBytes,
    main.decisionBytes,
    'Standing decision file changed'
  );
  assert.equal(
    final.otherDecisionBytes,
    main.otherDecisionBytes,
    'Other standing decision changed'
  );
  if (
    !Array.isArray(policy.approvers) ||
    !policy.approvers.includes(decision.approvedBy)
  )
    throw new Error('Decision approver is untrusted');
  requireDecisionReview(decisionReview, final.decisionBytes, decision, head);
  const finalTime = now();
  standingDecision(policy, action, finalTime);
  requireFindings(findings, candidate.source, finalTime);
  if (action === 'sign') return decision;
  const evidence = promotionProof(candidate, candidate.proofs);
  assert.ok(
    Date.parse(evidence.tests.installedUpdate.finished) <= finalTime,
    'Nightly delivery proof is from the future'
  );
  return { ...decision, ...evidence, authorized: true };
}
