import assert from 'node:assert/strict';
import {
  CHECKS,
  OLDER,
  RELEASE,
  WITHDRAWN,
} from '../desktop-stable/contract.mjs';
import { receiptFrom } from '../desktop-stable/receipt.mjs';
import { SEALED } from '../desktop-stable/transport.mjs';
import { verifyFindings } from '../desktop-idle/visibility.mjs';
import {
  assertSigned,
  assertRechecked,
  assertRecord,
  earlierThan,
} from '../desktop-stable/signed-run.mjs';
import { digest, source } from './approval.mjs';

export function checkReceipt(bytes, value, checked, pin) {
  const { licence, signing_claim, signing_sha, signing_approval } = value;
  assert.equal(digest(bytes), licence.receipt_sha256);
  const receipt = JSON.parse(bytes);
  const sums = receipt.sha256;
  const expected = receiptFrom(
    {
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
    },
    { repeat: Boolean(value.checked_run) }
  );
  if (value.checked_run) {
    assert.equal(checked?.run, value.checked_run);
    const { release, successor } = receipt.signing_artifacts;
    assertRecord(
      source,
      {
        run: licence.run_id,
        dispatch_sha: value.dispatch_sha,
        tools_sha: signing_sha,
        claim_id: signing_claim,
        approval_id: signing_approval,
        files: {
          release: { id: release, tar: sums.release_tar, sealed: sums[SEALED] },
          successor: {
            id: successor,
            tar: sums.successor_tar,
            sealed: sums.successor_sealed,
          },
        },
      },
      pin
    );
    expected.signing_artifacts = { release, successor };
    expected.checked_again = checked;
    expected.idle_findings = verifyFindings(receipt.idle_findings);
  }
  assert.deepEqual(receipt, expected);
  return sums;
}

export async function readBuild(value, read) {
  const path = 'actions/runs/' + value.licence.run_id;
  const origin = await read(path);
  assert.equal(origin.repository.full_name, 'tutur3u/platform');
  const jobs = await read(path + '/jobs?per_page=100');
  if (!value.checked_run) return checkBuild(origin, jobs, value);
  const repeat = 'actions/runs/' + value.checked_run;
  const checked = checkBuild(origin, jobs, value, {
    run: await read(repeat),
    jobs: await read(repeat + '/jobs?per_page=100'),
  });
  const earlier = await earlierThan(
    value.checked_run,
    value.licence.run_id,
    read
  );
  return { ...checked, earlier };
}

export function checkBuild(run, report, value, repeat) {
  const { licence, signing_claim } = value;
  assert.notEqual(
    String(licence.run_id),
    WITHDRAWN.signing,
    'These files are withdrawn'
  );
  if (value.checked_run) {
    const { deadline } = assertSigned(run, report, {
      id: licence.run_id,
      dispatch: value.dispatch_sha,
      ...RELEASE,
      claim: signing_claim,
      source,
    });
    const { head_sha: dispatch, display_title } = repeat.run;
    const [, , , claim, tools, approval] = display_title.split(' ');
    assert.match(dispatch, /^[a-f0-9]{40}$/u);
    assert.match(claim, /^[a-z0-9][a-z0-9-]{6,62}[a-z0-9]$/u);
    assert.notEqual(claim, signing_claim);
    assert.match(tools, /^[a-f0-9]{40}$/u);
    assert.match(approval, /^[a-f0-9]{64}$/u);
    assertRechecked(repeat.run, repeat.jobs, {
      id: value.checked_run,
      dispatch,
      deadline,
      ...RELEASE,
      claim,
      tools,
      approval,
      signing: licence.run_id,
    });
    return {
      run: value.checked_run,
      dispatch_sha: dispatch,
      tools_sha: tools,
      claim_id: claim,
      approval_id: approval,
    };
  }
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
    ...[...Object.keys(OLDER), RELEASE.version].map(
      (v) => 'From ' + v + ' to the next version'
    ),
    ...['draft', 'answer', 'clean'].map((s) => 'Idle update with ' + s),
  ];
  assert.deepEqual(names.sort(), expected.sort());
}
