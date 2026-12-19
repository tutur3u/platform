// Run only by wave1-native-reconciled-refusal-wiring.test.mjs, whose load hook
// replaces the reviewed resolution list with synthetic records.
import assert from 'node:assert/strict';
import test from 'node:test';
import { assertInactiveCandidatesSafe } from './wave1-native-candidate.mjs';
import {
  assertNoEarlierUpload,
  uploadStepName,
} from './wave1-native-production-history.mjs';
import { minimizePublicationReceipt } from './wave1-native-publication-receipt.mjs';

const sha = 'a'.repeat(40);
const earlierSha = 'c'.repeat(40);
const SERVING_SHA = '5'.repeat(40);
const DIGEST = 'd'.repeat(64);
const CANDIDATE = 'c0000000-0000-4000-8000-000000000002';
const BASELINE = 'b0000000-0000-4000-8000-000000000001';
const BASELINE_DEPLOYMENT = 'e0000000-0000-4000-8000-000000000001';
const SWITCH_DEPLOYMENT = 'e0000000-0000-4000-8000-000000000002';
const RESTORE_DEPLOYMENT = 'e0000000-0000-4000-8000-000000000003';
const OTHER = 'f0000000-0000-4000-8000-000000000009';
const FOREIGN = 'd0000000-0000-4000-8000-000000000004';
const SECRET_WRITE = 'a0000000-0000-4000-8000-000000000005';
const SECRET_DEPLOYMENT = 'e0000000-0000-4000-8000-000000000005';
const records = JSON.parse(process.env.WAVE1_RECONCILED_RECORDS);
const entry = (version_id, percentage = 100) => ({ version_id, percentage });

assert.equal(
  JSON.parse(process.env.WAVE1_RECONCILED_RECORDS).length,
  3,
  'The wiring hook must serve the three synthetic records'
);

function receipt(overrides = {}) {
  return minimizePublicationReceipt({
    schema: 1,
    app: 'calendar',
    worker: 'tuturuuu-calendar',
    sha: earlierSha,
    digest: DIGEST,
    runId: '122',
    runAttempt: '1',
    versionId: CANDIDATE,
    servingSha: SERVING_SHA,
    rollback: { id: BASELINE_DEPLOYMENT, versions: [entry(BASELINE)] },
    state: 'rollback-refused',
    ...overrides,
  });
}

function walk({
  live,
  refused = receipt(),
  seen = [],
  listCurrent = true,
  proof = {},
}) {
  const env = {
    GITHUB_REPOSITORY: 'fixture/repo',
    GITHUB_TOKEN: 'fixture',
    GITHUB_RUN_ID: '123',
    GITHUB_RUN_ATTEMPT: '2',
  };
  const current = {
    name: 'publish-calendar',
    run_id: 123,
    run_attempt: 2,
    status: 'in_progress',
    steps: [{ name: uploadStepName, status: 'in_progress' }],
  };
  const previous = {
    name: 'publish-calendar',
    run_id: 122,
    run_attempt: 1,
    status: 'completed',
    conclusion: 'failure',
    steps: [
      {
        name: uploadStepName,
        status: 'completed',
        conclusion: 'failure',
        started_at: '2026-10-27T00:00:00Z',
      },
    ],
  };
  const fetcher = async (url) => {
    if (url.includes('/jobs?')) {
      const jobs = url.includes('/123/') ? [current] : [previous];
      return Response.json({ total_count: jobs.length, jobs });
    }
    if (url.includes('/artifacts?'))
      return Response.json({
        total_count: 1,
        artifacts: [
          {
            id: 9,
            name: `wave1-calendar-production-publication-${earlierSha}-122-1`,
            expired: false,
          },
        ],
      });
    return Response.json({
      total_count: listCurrent ? 2 : 1,
      workflow_runs: [
        ...(listCurrent
          ? [
              {
                id: 123,
                head_sha: sha,
                head_branch: 'production',
                run_attempt: 1,
              },
            ]
          : []),
        {
          id: 122,
          head_sha: earlierSha,
          head_branch: 'production',
          run_attempt: 1,
        },
      ],
    });
  };
  return assertNoEarlierUpload({
    env,
    sha,
    app: 'calendar',
    worker: 'tuturuuu-calendar',
    rollback: live,
    fetcher,
    readReceipt: async () => refused,
    onReconciledRecord: (resolution) => seen.push(resolution),
    // What servingProof hands the walk in production.
    ...proof,
  });
}

const kept = { id: SWITCH_DEPLOYMENT, versions: [entry(CANDIDATE)] };
const restored = { id: RESTORE_DEPLOYMENT, versions: [entry(BASELINE)] };

test('wiring history: a reviewed kept candidate ends the walk with its own SHA', async () => {
  const seen = [];
  assert.deepEqual(await walk({ live: kept, seen }), {
    versionId: CANDIDATE,
    sha: earlierSha,
  });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].serving, 'candidate');
});

test('wiring history: the walk reports exactly the record it matched', async () => {
  const seen = [];
  await walk({ live: restored, seen });
  assert.deepEqual(seen, [records[1]]);
});

test('wiring history: an unmatched walk reports no record', async () => {
  const seen = [];
  await assert.rejects(walk({ live: { ...restored, id: OTHER }, seen }));
  assert.deepEqual(seen, []);
});

test('wiring history: a reviewed restored rollback ends the walk with its proven SHA', async () => {
  assert.deepEqual(await walk({ live: restored }), {
    versionId: BASELINE,
    sha: SERVING_SHA,
  });
});

test('wiring history: a restored rollback without a proven SHA ends the walk unnamed', async () => {
  const refused = receipt();
  delete refused.servingSha;
  assert.equal(await walk({ live: restored, refused }), undefined);
});

test('wiring history: an unreviewed live deployment still blocks', async () => {
  await assert.rejects(
    walk({ live: { ...restored, id: OTHER } }),
    /never replay/u
  );
});

test('wiring history: a concurrent-change receipt still blocks', async () => {
  await assert.rejects(
    walk({
      live: restored,
      refused: receipt({ state: 'concurrent-change' }),
    }),
    /never replay/u
  );
});

const foreignVersion = {
  id: FOREIGN,
  number: 43,
  annotations: {
    'workers/message': '9'.repeat(40),
    'workers/tag': '8'.repeat(64),
    'workers/triggered_by': 'version_upload',
  },
};

async function matchedRecord() {
  const seen = [];
  await walk({ live: restored, seen });
  assert.equal(seen.length, 1);
  return seen[0];
}

function gate(deployments, reconciledRecord, extra = []) {
  return assertInactiveCandidatesSafe({
    deployments,
    observedVersions: [
      { id: BASELINE, number: 41, annotations: {} },
      {
        id: CANDIDATE,
        number: 42,
        annotations: {
          'workers/message': earlierSha,
          'workers/tag': DIGEST,
          'workers/triggered_by': 'version_upload',
        },
      },
      ...extra,
    ],
    matches: [],
    sha,
    digest: 'e'.repeat(64),
    repository: 'fixture/repo',
    app: 'calendar',
    worker: 'tuturuuu-calendar',
    rollback: restored,
    restoredContext: null,
    reconciledRecord,
  });
}

const history = [
  restored,
  kept,
  { id: BASELINE_DEPLOYMENT, versions: [entry(BASELINE)] },
];

test('wiring candidate gate: the restored-away candidate is admitted', async () => {
  assert.deepEqual(gate(history, await matchedRecord()), []);
});

test('wiring candidate gate: a later deployment re-blocks the candidate', async () => {
  const record = await matchedRecord();
  assert.throws(
    () => gate([{ ...restored, id: OTHER }, kept], record),
    /Unexpected inactive version newer than active deployment/u
  );
});

test('wiring candidate gate: without a matched record the candidate blocks', () => {
  assert.throws(
    () => gate(history, undefined),
    /Unexpected inactive version newer than active deployment/u
  );
});

test('wiring candidate gate: a copy of the matched record pins nothing', async () => {
  const record = await matchedRecord();
  assert.throws(
    () => gate(history, { ...record }),
    /Unexpected inactive version newer than active deployment/u
  );
});

test('wiring candidate gate: another record on the same deployment pins nothing', async () => {
  const record = await matchedRecord();
  assert.throws(
    () => gate(history, record, [foreignVersion]),
    /Unexpected inactive version newer than active deployment/u
  );
});

test('wiring history: a matching record never ends a walk that missed this run', async () => {
  const seen = [];
  await assert.rejects(
    walk({ live: restored, seen, listCurrent: false }),
    /Current production run missing from history/u
  );
  assert.deepEqual(seen, []);
});

// servingProof can admit a secret-write version through its release chain.
// That proof only serves the owner-baseline cutoff; it never widens a record.
test('wiring history: a secret-write proof never replaces the record SHA', async () => {
  const seen = [];
  const proof = {
    servingSourceSha: null,
    secretRelease: {
      servingId: BASELINE,
      releaseId: OTHER,
      sha: '7'.repeat(40),
    },
  };
  assert.deepEqual(await walk({ live: restored, seen, proof }), {
    versionId: BASELINE,
    sha: SERVING_SHA,
  });
  assert.deepEqual(seen, [records[1]]);
});

test('wiring history: a secret write after reconciliation leaves the record unmatched', async () => {
  const seen = [];
  const live = { id: SECRET_DEPLOYMENT, versions: [entry(SECRET_WRITE)] };
  const proof = {
    servingSourceSha: null,
    secretRelease: {
      servingId: SECRET_WRITE,
      releaseId: BASELINE,
      sha: SERVING_SHA,
    },
  };
  await assert.rejects(walk({ live, seen, proof }), /never replay/u);
  assert.deepEqual(seen, []);
});
