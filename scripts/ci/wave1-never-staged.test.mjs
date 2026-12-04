// A version uploaded but never staged (its module listing could not be read)
// is reconciled as `uploaded_never_staged` only from provider evidence, and a
// later attempt qualifies it only while no deployment has ever named it.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { assertInactiveCandidatesSafe } from './wave1-native-candidate.mjs';
import {
  makeRestoredReceipt,
  orphanId,
  safeCandidateInput,
} from './wave1-native-candidate-test-helper.mjs';
import { oldId, sha } from './wave1-native-production-test-helper.mjs';
import {
  assertNeverStaged,
  isNeverStagedCandidate,
  isNeverStagedReceipt,
  NEVER_STAGED_STATE,
  reconcileNeverStaged,
} from './wave1-never-staged.mjs';
import { recoverPublication } from './wave1-production-recovery.mjs';

const serving = [{ version_id: oldId, percentage: 100 }];
const rollback = {
  id: 'a0000000-0000-0000-0000-000000000001',
  versions: serving,
};
const failedRead = {
  state: 'failed',
  error: 'Uploaded module listing failed (404) after 5 attempts',
};
const deployment = (id, versions) => ({ id, versions });
const history = [
  deployment('b0000000-0000-0000-0000-000000000002', serving),
  deployment('b0000000-0000-0000-0000-000000000001', [
    { version_id: 'c1111111-1111-1111-1111-111111111111', percentage: 100 },
  ]),
];
const failedReceipt = (overrides = {}) =>
  makeRestoredReceipt({
    state: 'module-compare-failed',
    rollback,
    moduleCompare: failedRead,
    ...overrides,
  });

test('the evidence holds while no deployment names the candidate', () => {
  const evidence = assertNeverStaged({
    deployments: history,
    versionId: orphanId.toUpperCase(),
    rollback,
  });
  assert.deepEqual(evidence, {
    candidateVersionId: orphanId,
    activeDeploymentId: history[0].id,
    activeVersionIds: [oldId],
    deploymentsChecked: 2,
  });
});

for (const [name, deployments, pattern] of [
  [
    'a candidate staged at 0% in the active deployment',
    [deployment('b3', [...serving, { version_id: orphanId, percentage: 0 }])],
    /appears in a deployment/,
  ],
  [
    'a candidate in an older deployment',
    [history[0], deployment('b0', [{ version_id: orphanId, percentage: 100 }])],
    /appears in a deployment/,
  ],
  [
    'an active split that is not the rollback',
    [
      deployment('b4', [
        { version_id: 'c1111111-1111-1111-1111-111111111111', percentage: 100 },
      ]),
    ],
    /not the recorded rollback split/,
  ],
  ['an empty listing', [], /needs the deployment listing/],
  ['a malformed deployment', [{ id: 'b5' }], /Malformed deployment/],
]) {
  test(`the evidence refuses ${name}`, () => {
    assert.throws(
      () => assertNeverStaged({ deployments, versionId: orphanId, rollback }),
      pattern
    );
  });
}

test('only a failed module read is a never-staged candidate', () => {
  assert.equal(isNeverStagedCandidate(failedReceipt()), true);
  for (const overrides of [
    {
      state: 'module-mismatch',
      moduleCompare: { state: 'mismatch', onlySealed: ['x.js'] },
    },
    { moduleCompare: { state: 'match' } },
    { moduleCompare: undefined },
    { versionId: 'not-a-version' },
    { rollback: undefined },
    { state: 'rolled-back' },
  ])
    assert.equal(isNeverStagedCandidate(failedReceipt(overrides)), false);
  // A reconciled receipt needs its proof and its original failed read.
  const reconciled = reconcileNeverStaged({
    record: failedReceipt(),
    deployments: history,
    now: () => 1,
  });
  assert.equal(reconciled.state, NEVER_STAGED_STATE);
  assert.equal(reconciled.neverStaged.state, 'proven');
  assert.equal(reconciled.neverStaged.interrupted, 'module-compare-failed');
  assert.equal(isNeverStagedReceipt(reconciled), true);
  assert.equal(
    isNeverStagedReceipt({ ...reconciled, neverStaged: { state: 'refused' } }),
    false
  );
  assert.equal(
    isNeverStagedReceipt({ ...reconciled, moduleCompare: { state: 'match' } }),
    false
  );
});

test('a failed proof leaves the receipt state unchanged', () => {
  const record = failedReceipt();
  assert.throws(
    () =>
      reconcileNeverStaged({
        record,
        deployments: [
          deployment('b3', [{ version_id: orphanId, percentage: 100 }]),
        ],
      }),
    /appears in a deployment/
  );
  assert.equal(record.state, 'module-compare-failed');
  assert.equal(record.neverStaged.state, 'refused');
});

function recovery(receipt, deployments) {
  const dir = mkdtempSync(join(tmpdir(), 'wave1-never-staged-'));
  const path = join(dir, 'mail-production-publication.json');
  writeFileSync(
    path,
    JSON.stringify({ ...receipt, sha, runId: '7', runAttempt: '1' })
  );
  const calls = [];
  const fetcher = async (url, options) => {
    calls.push({ url, method: options.method });
    assert.equal(options.headers.Authorization, 'Bearer deploy');
    assert.equal(options.method, 'GET', 'never-staged recovery never writes');
    const page = Number(new URL(url).searchParams.get('page') ?? 1);
    return Response.json({
      success: true,
      result: { deployments: page === 1 ? deployments : [] },
      result_info: { page, total_pages: 1 },
    });
  };
  return {
    calls,
    receipt: () => JSON.parse(readFileSync(path, 'utf8')),
    run: () =>
      recoverPublication({
        app: 'mail',
        sha,
        env: {
          GITHUB_REF: 'refs/heads/production',
          PUBLICATION_ENVIRONMENT: 'wave1-mail-production',
          GITHUB_SHA: sha,
          GITHUB_RUN_ID: '7',
          GITHUB_RUN_ATTEMPT: '1',
          RUNNER_TEMP: dir,
          WAVE1_PRODUCTION_CLOUDFLARE_API_TOKEN: 'deploy',
        },
        accountId: 'a'.repeat(32),
        fetcher,
        sleep: async () => {},
      }),
  };
}

test('recovery reconciles a failed module read as never staged without writing', async () => {
  const r = recovery(failedReceipt(), history);
  const result = await r.run();
  assert.equal(result.state, NEVER_STAGED_STATE);
  assert.equal(r.receipt().state, NEVER_STAGED_STATE);
  assert.equal(r.receipt().neverStaged.activeDeploymentId, history[0].id);
  assert.ok(r.calls.length > 0);
  assert.ok(r.calls.every(({ url }) => url.includes('/deployments?')));
});

test('recovery refuses a candidate that a deployment names and writes nothing', async () => {
  const staged = [
    deployment('b0000000-0000-0000-0000-000000000003', [
      ...serving,
      { version_id: orphanId, percentage: 0 },
    ]),
    ...history,
  ];
  const r = recovery(failedReceipt(), staged);
  await assert.rejects(
    r.run(),
    /could not prove .* never staged \(Candidate version appears in a deployment/
  );
  assert.equal(r.receipt().state, 'module-compare-failed');
  assert.equal(r.receipt().neverStaged.state, 'refused');
});

test('recovery leaves a module mismatch alone', async () => {
  const mismatch = failedReceipt({
    state: 'module-mismatch',
    moduleCompare: { state: 'mismatch', onlySealed: ['x.js'] },
  });
  const r = recovery(mismatch, history);
  assert.equal((await r.run()).state, 'module-mismatch');
  assert.deepEqual(r.calls, []);
});

const qualify = (receipt, deployments = history) =>
  assertInactiveCandidatesSafe(
    safeCandidateInput({
      deployments,
      rollback,
      restoredContext: {
        receipt,
        run: { id: 123, head_sha: sha },
        job: { run_attempt: 1 },
      },
    })
  );

test('qualification accepts a never-staged candidate like a verified restore', () => {
  const reconciled = reconcileNeverStaged({
    record: failedReceipt(),
    deployments: history,
  });
  assert.deepEqual(qualify(reconciled), [orphanId]);
  // A receipt recovery could not reconcile is proven here from the listing.
  assert.deepEqual(qualify(failedReceipt()), [orphanId]);
});

test('qualification refuses a never-staged candidate that any deployment names', () => {
  const reconciled = reconcileNeverStaged({
    record: failedReceipt(),
    deployments: history,
  });
  for (const receipt of [reconciled, failedReceipt()])
    assert.throws(
      () =>
        qualify(receipt, [
          history[0],
          deployment('b0', [{ version_id: orphanId, percentage: 100 }]),
        ]),
      /appears in a deployment/
    );
});

test('qualification still refuses a module mismatch or an unproven state', () => {
  for (const receipt of [
    failedReceipt({
      state: 'module-mismatch',
      moduleCompare: { state: 'mismatch', onlySealed: ['x.js'] },
    }),
    failedReceipt({ state: NEVER_STAGED_STATE }),
    failedReceipt({ moduleCompare: { state: 'match' } }),
  ])
    assert.throws(
      () => qualify(receipt),
      /verified rolled-back publish|module parity/
    );
});
