import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  assertNoEarlierUpload,
  uploadStepName,
} from './wave1-native-production-history.mjs';

// The history walk must pass the one reviewed pre-write refusal and nothing else.
const [record] = JSON.parse(
  readFileSync(
    new URL('./wave1-native-production-resolutions.json', import.meta.url),
    'utf8'
  )
).filter((entry) => entry.outcome === 'refused-before-write');
const currentSha = 'a'.repeat(40);
const rollback = {
  id: '11111111-1111-4111-8111-111111111111',
  versions: [
    { version_id: '22222222-2222-4222-8222-222222222222', percentage: 100 },
  ],
};

function fixture() {
  const originalId = Number(record.runId);
  const currentId = originalId + 6;
  const state = {
    originalId,
    originalSha: record.sha,
    jobAttempt: 1,
    artifactAttempt: 1,
    uploadConclusion: 'failure',
    receipt: {
      schema: 2,
      app: record.app,
      worker: record.worker,
      sha: record.sha,
      runId: record.runId,
      runAttempt: record.runAttempt,
      state: 'preflight',
    },
  };
  const fetcher = async (url) => {
    const original = state.originalId;
    if (url.includes('/jobs?')) {
      const id = Number(/\/runs\/(\d+)\//u.exec(url)[1]);
      return Response.json({
        total_count: 1,
        jobs: [
          {
            name: 'publish-finance',
            run_id: id,
            run_attempt: id === original ? state.jobAttempt : 1,
            status: 'completed',
            conclusion: 'failure',
            steps: [
              {
                name: uploadStepName,
                status: 'completed',
                conclusion: state.uploadConclusion,
                started_at: '2026-12-16T04:25:30Z',
              },
            ],
          },
        ],
      });
    }
    if (url.includes('/artifacts?'))
      return Response.json({
        total_count: 1,
        artifacts: [
          {
            id: 9,
            expired: false,
            name: `wave1-finance-production-publication-${state.originalSha}-${original}-${state.artifactAttempt}`,
          },
        ],
      });
    const runs = [
      {
        id: currentId,
        head_sha: currentSha,
        head_branch: 'production',
        run_attempt: 1,
      },
      {
        id: original,
        head_sha: state.originalSha,
        head_branch: 'production',
        run_attempt: 1,
      },
    ];
    return Response.json({ total_count: runs.length, workflow_runs: runs });
  };
  return {
    state,
    run: (env = {}) =>
      assertNoEarlierUpload({
        env: {
          GITHUB_REPOSITORY: 'tutur3u/platform',
          GITHUB_TOKEN: 'fixture',
          GITHUB_RUN_ID: String(currentId),
          GITHUB_RUN_ATTEMPT: '1',
          ...env,
        },
        sha: currentSha,
        app: 'finance',
        worker: 'tuturuuu-finance',
        rollback,
        fetcher,
        // The reviewed Finance owner tag is covered by its own suite.
        baselinePins: {},
        readReceipt: async () => state.receipt,
      }),
  };
}

test('history walk passes the reviewed finance pre-write refusal', async () => {
  const p = fixture();
  const before = JSON.stringify(p.state.receipt);
  await p.run();
  assert.equal(JSON.stringify(p.state.receipt), before);
});

for (const [name, mutate] of [
  ['receipt with a digest', (s) => (s.receipt.digest = record.digest)],
  ['pending receipt', (s) => (s.receipt.state = 'pending')],
  ['receipt with a version record', (s) => (s.receipt.versionRecorded = true)],
  ['schema 1 receipt', (s) => (s.receipt.schema = 1)],
  ['successful upload step', (s) => (s.uploadConclusion = 'success')],
  ['cancelled upload step', (s) => (s.uploadConclusion = 'cancelled')],
  [
    'attempt 2 across the job, artifact and receipt',
    (s) => {
      s.jobAttempt = 2;
      s.artifactAttempt = 2;
      s.receipt.runAttempt = '2';
    },
  ],
  [
    'another run across the run, artifact and receipt',
    (s) => {
      s.originalId += 1;
      s.receipt.runId = String(s.originalId);
    },
  ],
  [
    'another SHA across the run, artifact and receipt',
    (s) => {
      s.originalSha = 'd'.repeat(40);
      s.receipt.sha = s.originalSha;
    },
  ],
])
  test(`history walk fences the finance refusal with a ${name}`, async () => {
    const p = fixture();
    mutate(p.state);
    await assert.rejects(p.run(), /never replay/u);
  });
