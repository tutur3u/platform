import assert from 'node:assert/strict';
import { CHECKS, RELEASE } from '../desktop-stable/contract.mjs';
import { receiptFrom } from '../desktop-stable/receipt.mjs';
import { SEALED } from '../desktop-stable/transport.mjs';
import { digest, source } from './approval.mjs';

export function checkReceipt(bytes, value) {
  const { licence, signing_claim, signing_sha, signing_approval } = value;
  assert.equal(digest(bytes), licence.receipt_sha256);
  const receipt = JSON.parse(bytes);
  const sums = receipt.sha256;
  const expected = receiptFrom({
    RELEASE_CHANNEL: 'stable',
    RELEASE_EXPECTED_SHA: signing_sha,
    RELEASE_SOURCE_SHA: source,
    RELEASE_VERSION: RELEASE.version,
    RELEASE_BUILD: RELEASE.build,
    RELEASE_APPROVAL_ID: signing_approval,
    RELEASE_CLAIM_ID: signing_claim,
    GITHUB_RUN_ID: licence.run_id,
    RELEASE_TAR_SHA256: sums.release_tar,
    RELEASE_SEALED_SHA256: sums[SEALED],
    SUCCESSOR_TAR_SHA256: sums.successor_tar,
    SUCCESSOR_SEALED_SHA256: sums.successor_sealed,
    // The separate job read checks actual results before accepting these fields.
    JOB_RESULTS: JSON.stringify(
      Object.fromEntries(CHECKS.map((name) => [name, 'success']))
    ),
  });
  assert.deepEqual(receipt, expected);
  return sums;
}

export function checkBuild(run, report, value) {
  const { licence, signing_claim } = value;
  assert.equal(String(run.id), licence.run_id);
  assert.equal(run.path, '.github/workflows/desktop-stable-one-off.yaml');
  assert.equal(
    run.display_title,
    [
      'stable-one-off',
      RELEASE.version,
      RELEASE.build,
      signing_claim,
      source,
    ].join(' ')
  );
  assert.equal(run.head_branch, 'main');
  assert.equal(run.head_sha, value.dispatch_sha);
  assert.equal(run.head_repository.full_name, 'tutur3u/platform');
  assert.equal(run.event, 'workflow_dispatch');
  assert.equal(run.actor.login, 'vhpx');
  assert.equal(run.triggering_actor.login, 'vhpx');
  assert.equal(run.run_attempt, 1);
  assert.equal(run.status, 'completed');
  assert.equal(run.conclusion, 'success');
  const { jobs, total_count } = report;
  assert.equal(jobs.length, total_count);
  for (const job of jobs) {
    assert.equal(job.run_id, run.id);
    assert.equal(job.status, 'completed');
    assert.equal(job.run_attempt, 1);
    assert.equal(job.head_sha, run.head_sha);
    assert.equal(job.conclusion, 'success');
  }
  const names = jobs.map((job) => job.name);
  const expected = [
    'Build without credentials (release)',
    'Build without credentials (successor)',
    'Sign and notarize (release)',
    'Sign and notarize (successor)',
    'Admit this run',
    'Find the approval',
    'Confirm the approval before the signing',
    'Confirm the approval before the checks',
    'Write the receipt',
    'Delete the private files',
    ...['1.0.0', '1.0.3', '1.1.0'].map(
      (v) => 'From ' + v + ' to the next version'
    ),
    ...['draft', 'answer', 'clean'].map((s) => 'Idle update with ' + s),
  ];
  assert.deepEqual(names.sort(), expected.sort());
}
