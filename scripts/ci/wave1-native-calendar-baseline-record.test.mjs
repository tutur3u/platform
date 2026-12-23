import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { comparisonFor } from './github-compare-test-fixtures.mjs';
import {
  markerVersionFingerprint,
  ownerBaselineOutcome,
} from './wave1-native-history-baseline.mjs';
import {
  assertNoEarlierUpload,
  uploadStepName,
} from './wave1-native-production-history.mjs';
import pins from './wave1-native-history-baseline-pins.json' with { type: 'json' };

// The reviewed tag object behind the committed Calendar pin. Run 50230444828
// switched its version to 100%, then failed the script-settings readback, so
// its receipt stopped at `healthy` and names no version or digest. A pin
// refresh replaces this record.
const record = {
  schema: 1,
  repository: 'tutur3u/platform',
  app: 'calendar',
  worker: 'tuturuuu-calendar',
  owner: 'vhpx',
  audit: 'WAVE1-CAL-2',
  observedAt: '2026-12-22T16:46:35Z',
  cutoffRun: 50230444828,
  cutoffAttempt: 1,
  cutoffSha: '534e6a9a448a3b1489667249213ecfd5e421f307',
  servingSha: '534e6a9a448a3b1489667249213ecfd5e421f307',
  versionFingerprint:
    'e832ba502554bc01e95902aa0fe924d03fdff1d25bdcb30a93a2aa3c70720455',
};
const taggedAt = '2026-12-22T16:46:57Z';
const tagName = 'wave1-baseline/calendar';
const { calendar: pin } = pins;
const { app, worker, repository, cutoffRun, cutoffSha, servingSha } = record;

// The record fingerprints the run's upload. The serving version is a later
// copy of it, which preflight ties back to the upload before this proof runs.
// Audited version IDs stay in restricted custody: the replay below keeps every
// reviewed field and uses these stand-ins instead.
const uploadId = '11111111-1111-4111-8111-111111111111';
const servingId = '22222222-2222-4222-8222-222222222222';
const otherId = '33333333-3333-4333-8333-333333333333';
const walked = { servingId, releaseId: uploadId, sha: servingSha };
const standIn = {
  ...record,
  versionFingerprint: markerVersionFingerprint(record, uploadId),
};
const currentRun = 51200000000;
const refusedRun = 51107013145;
const sha = 'e'.repeat(40);

function runOf(id, extra = {}) {
  return {
    id,
    path: '.github/workflows/wave1-native-production.yaml',
    event: 'workflow_dispatch',
    head_branch: 'main',
    head_sha: cutoffSha,
    run_attempt: 1,
    status: 'completed',
    display_title: 'Wave-1 production publication (calendar)',
    updated_at: '2026-12-18T05:22:18Z',
    ...extra,
  };
}

function replay({
  marker = standIn,
  cutoff = runOf(cutoffRun),
  newer = [],
  serving = servingId,
  ...rest
} = {}) {
  const secretRelease = 'secretRelease' in rest ? rest.secretRelease : walked;
  const runs = [
    runOf(currentRun, { head_sha: sha, status: 'in_progress' }),
    // A run whose preflight refused never started its upload.
    runOf(refusedRun),
    ...newer,
    cutoff,
  ];
  const uploads = new Map([
    [currentRun, null],
    [refusedRun, 'skipped'],
  ]);
  const jobReads = [];
  const fetcher = async (resource) => {
    const url = new URL(resource);
    const path = url.pathname;
    if (path.endsWith(`/git/ref/tags/${tagName}`))
      return Response.json({
        ref: `refs/tags/${tagName}`,
        object: { type: 'tag', sha: pin },
      });
    if (path.endsWith(`/git/tags/${pin}`))
      return Response.json({
        sha: pin,
        tag: tagName,
        object: { type: 'commit', sha: marker.servingSha },
        tagger: { name: marker.owner, date: taggedAt },
        message: JSON.stringify(marker),
      });
    if (path.includes('/compare/'))
      return Response.json(comparisonFor(url, 'behind'));
    if (path.endsWith(`/actions/runs/${cutoffRun}`))
      return Response.json(cutoff);
    const id = Number(/\/runs\/(\d+)\//u.exec(path)?.[1]);
    if (path.endsWith('/jobs')) {
      jobReads.push(id);
      const conclusion = uploads.has(id) ? uploads.get(id) : 'success';
      return Response.json({
        total_count: 1,
        jobs: [
          {
            name: 'publish-calendar',
            run_id: id,
            run_attempt: 1,
            status: id === currentRun ? 'in_progress' : 'completed',
            conclusion: id === currentRun ? null : 'failure',
            steps: [{ name: uploadStepName, conclusion }],
          },
        ],
      });
    }
    if (path.endsWith('/artifacts'))
      return Response.json({
        total_count: 1,
        artifacts: [{ name: url.searchParams.get('name'), id, expired: false }],
      });
    const rows = path.includes('vercel-production.yaml') ? [] : runs;
    return Response.json({ total_count: rows.length, workflow_runs: rows });
  };
  return {
    jobReads,
    run: () =>
      assertNoEarlierUpload({
        env: {
          GITHUB_REPOSITORY: repository,
          GITHUB_TOKEN: 'fixture',
          GITHUB_RUN_ID: String(currentRun),
          GITHUB_RUN_ATTEMPT: '1',
          WAVE1_INDEPENDENT_RELEASE: 'true',
        },
        app,
        worker,
        sha,
        rollback: { versions: [{ version_id: serving, percentage: 100 }] },
        servingSourceSha: null,
        secretRelease,
        fetcher,
        requireOwnerBaseline: true,
        // The state run 50230444828 retained, for any run that is read.
        readReceipt: async ({ url }) => ({
          schema: 2,
          app,
          worker,
          sha: cutoffSha,
          runId: /\/artifacts\/(\d+)\//u.exec(url)[1],
          runAttempt: '1',
          state: 'healthy',
        }),
      }),
  };
}

const refusal = (kind) => ({ name: 'PublicationHistoryBaselineError', kind });

test('the committed Calendar pin is the hash of exactly this reviewed record', () => {
  const body = Buffer.from(
    [
      `object ${servingSha}`,
      'type commit',
      `tag ${tagName}`,
      `tagger vhpx <contact@vohoangphuc.com> ${Date.parse(taggedAt) / 1000} +0000`,
      '',
      `${JSON.stringify(record)}\n`,
    ].join('\n')
  );
  assert.equal(
    createHash('sha1')
      .update(`tag ${body.length}\0`)
      .update(body)
      .digest('hex'),
    pin
  );
});

test('the record clears run 50230444828 without reading its jobs', async () => {
  const h = replay();
  assert.deepEqual(await h.run(), {
    kind: ownerBaselineOutcome,
    versionId: servingId,
    sha: servingSha,
  });
  assert.deepEqual(h.jobReads.sort(), [refusedRun, currentRun]);
});

test('the record refuses another attempt, source or completion of the run', async () => {
  for (const [extra, kind] of [
    [{ run_attempt: 2 }, 'cutoff-identity-mismatch'],
    [{ head_sha: 'f'.repeat(40) }, 'cutoff-identity-mismatch'],
    [{ updated_at: record.observedAt }, 'late-or-unverifiable-run'],
  ])
    await assert.rejects(
      replay({ cutoff: runOf(cutoffRun, extra) }).run(),
      refusal(kind)
    );
});

test('a neighbouring run with the same healthy receipt stays blocked', async () => {
  await assert.rejects(
    replay({ newer: [runOf(cutoffRun + 1)] }).run(),
    /Earlier upload is not accepted; never replay/u
  );
});

test('the record refuses every version except the audited one', async () => {
  // The fingerprint binds one version ID. A rebuild of the same source is a
  // new upload with its own ID, whatever its digest.
  for (const changed of [
    { serving: otherId },
    { secretRelease: undefined },
    { secretRelease: { ...walked, releaseId: otherId } },
    { secretRelease: { ...walked, servingId: otherId } },
    { secretRelease: { ...walked, sha: 'f'.repeat(40) } },
    { marker: record },
  ])
    await assert.rejects(
      replay(changed).run(),
      refusal('serving-version-mismatch')
    );
});
