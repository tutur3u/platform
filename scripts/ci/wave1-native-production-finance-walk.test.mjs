import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  assertNoEarlierUpload,
  uploadStepName,
} from './wave1-native-production-history.mjs';

// The next Finance dispatch walks back over all three reviewed IRI-804 runs:
// 49717240784 (refused before write), 49722631984 (uploaded #21, never
// served) and 49732032565 (cf aborted before any write). Each receipt is the
// retained one, byte for byte, and deployment 63ab6cfd still serves 07a6dca1.
const records = JSON.parse(
  readFileSync(
    new URL('./wave1-native-production-resolutions.json', import.meta.url),
    'utf8'
  )
).filter((record) => record.app === 'finance');
const recordFor = (runId) => {
  const matches = records.filter((record) => record.runId === runId);
  assert.equal(matches.length, 1, runId);
  return matches[0];
};
const refused = recordFor('49717240784');
const orphan = recordFor('49722631984');
const noWrite = recordFor('49732032565');
const rollback = {
  id: '63ab6cfd-4061-449e-b682-12ae8dd1be5c',
  versions: [
    { version_id: '07a6dca1-64dc-419c-a177-7d9f43b1e7ab', percentage: 100 },
  ],
};
const currentSha = 'a'.repeat(40);
const currentId = 49740000000;
const identity = (record) => ({
  schema: 2,
  app: 'finance',
  worker: 'tuturuuu-finance',
  sha: record.sha,
  runId: record.runId,
  runAttempt: '1',
});

function fixture() {
  const receipts = {
    [refused.runId]: { ...identity(refused), state: 'preflight' },
    [orphan.runId]: {
      ...identity(orphan),
      state: 'pending',
      digest: orphan.digest,
      versionRecorded: false,
      rollbackFingerprint:
        '748611c9fefba49d48034ef9f1e899f5488f367966f9fc3fb515a8b7cc58286c',
    },
    [noWrite.runId]: {
      ...identity(noWrite),
      state: 'pending',
      digest: noWrite.digest,
      versionRecorded: false,
      rollbackFingerprint:
        'e41fb735c3986fa22fc90aa0d8f0d6c13f13cedbbd8744a0abd521fee099d8e4',
    },
  };
  const state = { receipts, read: [], uploadConclusion: {} };
  const earlier = [noWrite, orphan, refused];
  const fetcher = async (url) => {
    if (url.includes('/jobs?')) {
      const id = Number(/\/runs\/(\d+)\//u.exec(url)[1]);
      const conclusion =
        id === currentId ? null : (state.uploadConclusion[id] ?? 'failure');
      return Response.json({
        total_count: 1,
        jobs: [
          {
            name: 'publish-finance',
            run_id: id,
            run_attempt: 1,
            status: id === currentId ? 'in_progress' : 'completed',
            conclusion: id === currentId ? null : 'failure',
            steps: [
              {
                name: uploadStepName,
                status: id === currentId ? 'queued' : 'completed',
                conclusion,
                started_at: id === currentId ? null : '2026-12-16T06:13:30Z',
              },
            ],
          },
        ],
      });
    }
    if (url.includes('/artifacts?')) {
      const id = /\/runs\/(\d+)\//u.exec(url)[1];
      const record = recordFor(id);
      return Response.json({
        total_count: 1,
        artifacts: [
          {
            id: Number(id.slice(-6)),
            expired: false,
            name: `wave1-finance-production-publication-${record.sha}-${id}-1`,
          },
        ],
      });
    }
    const runs = [
      {
        id: currentId,
        head_sha: currentSha,
        head_branch: 'production',
        run_attempt: 1,
      },
      ...earlier.map((record) => ({
        id: Number(record.runId),
        head_sha: record.sha,
        head_branch: 'production',
        run_attempt: 1,
      })),
    ];
    return Response.json({ total_count: runs.length, workflow_runs: runs });
  };
  return {
    state,
    run: () =>
      assertNoEarlierUpload({
        env: {
          GITHUB_REPOSITORY: 'tutur3u/platform',
          GITHUB_TOKEN: 'fixture',
          GITHUB_RUN_ID: String(currentId),
          GITHUB_RUN_ATTEMPT: '1',
        },
        sha: currentSha,
        app: 'finance',
        worker: 'tuturuuu-finance',
        rollback,
        fetcher,
        // The reviewed Finance owner tag is covered by its own suite.
        baselinePins: {},
        readReceipt: async ({ url }) => {
          const id = Number(/\/artifacts\/(\d+)\//u.exec(url)[1]);
          const runId = earlier
            .map((record) => record.runId)
            .find((candidate) => Number(candidate.slice(-6)) === id);
          state.read.push(runId);
          return state.receipts[runId];
        },
      }),
  };
}

test('the history walk accepts all three reviewed Finance runs together', async () => {
  const p = fixture();
  const before = JSON.stringify(p.state.receipts);
  await p.run();
  assert.deepEqual(p.state.read, [noWrite.runId, orphan.runId, refused.runId]);
  assert.equal(JSON.stringify(p.state.receipts), before);
});

for (const [name, mutate] of [
  [
    'the newest run with a recorded version',
    (s) => (s.receipts[noWrite.runId].versionRecorded = true),
  ],
  [
    'the newest run with another baseline proof',
    (s) => (s.receipts[noWrite.runId].rollbackFingerprint = 'b'.repeat(64)),
  ],
  [
    'the newest run with another digest',
    (s) => (s.receipts[noWrite.runId].digest = 'c'.repeat(64)),
  ],
  [
    'the orphan run with a recorded version',
    (s) => (s.receipts[orphan.runId].versionRecorded = true),
  ],
  [
    'the refused run with a pending receipt',
    (s) => (s.receipts[refused.runId].state = 'pending'),
  ],
  [
    'the refused run with a successful upload step',
    (s) => (s.uploadConclusion[Number(refused.runId)] = 'success'),
  ],
])
  test(`the history walk refuses ${name}`, async () => {
    const p = fixture();
    mutate(p.state);
    await assert.rejects(p.run(), /never replay/u);
  });
