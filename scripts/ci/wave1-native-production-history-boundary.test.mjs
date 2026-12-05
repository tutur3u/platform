import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertNoEarlierUpload,
  runPageSize,
  uploadStepName,
} from './wave1-native-production-history.mjs';

// Pages are read by offset. When the first run past page 1 leaves the listing
// while a new run is created, the total stays flat and every run already read
// is still listed, yet the run that left slides onto page 1 unread. That run
// started an upload, so the walk must never end on the older accepted receipt
// behind it.
const sha = 'a'.repeat(40);
const earlierSha = 'b'.repeat(40);
const versionId = '11111111-1111-1111-1111-111111111111';
const currentRun = 1000;
const startedRun = currentRun - runPageSize;
const acceptedRun = startedRun - 5;
const createdRun = currentRun + 1;

const listedRun = (id) => ({
  id,
  head_sha: id === currentRun ? sha : earlierSha,
  head_branch: 'production',
  run_attempt: 1,
});

function publishJob(run, conclusion) {
  return {
    name: 'publish-mail',
    run_id: run,
    run_attempt: 1,
    status: 'completed',
    conclusion,
    runner_id: 7,
    steps: [
      {
        name: uploadStepName,
        status: 'completed',
        conclusion,
        started_at: '2026-12-05T09:00:00Z',
      },
    ],
  };
}

function history({ initial, change }) {
  const runs = initial.map(listedRun);
  let changed = false;
  let receiptReads = 0;
  const fetcher = async (url) => {
    if (url.includes('/jobs?')) {
      const run = Number(/\/runs\/(\d+)\//u.exec(url)[1]);
      const jobs =
        run === currentRun
          ? [
              {
                name: 'publish-mail',
                run_id: run,
                run_attempt: 1,
                status: 'in_progress',
                steps: [{ name: uploadStepName, status: 'in_progress' }],
              },
            ]
          : run === startedRun
            ? [publishJob(run, 'failure')]
            : run === acceptedRun
              ? [publishJob(run, 'success')]
              : [];
      return Response.json({ total_count: jobs.length, jobs });
    }
    if (url.includes('/artifacts?')) {
      // Only the accepted run left a receipt; the started upload has none.
      const name = `wave1-mail-production-publication-${earlierSha}-${acceptedRun}-1`;
      const matches = url.includes(`/runs/${acceptedRun}/`);
      return Response.json({
        total_count: matches ? 1 : 0,
        artifacts: matches ? [{ id: 9, name, expired: false }] : [],
      });
    }
    if (!url.includes('vercel-production.yaml'))
      return Response.json({ total_count: 0, workflow_runs: [] });
    const page = Number(new URL(url).searchParams.get('page'));
    const body = {
      total_count: runs.length,
      workflow_runs: runs.slice((page - 1) * runPageSize, page * runPageSize),
    };
    if (change && !changed && page === 1) {
      changed = true;
      change(runs);
    }
    return Response.json(body);
  };
  return {
    receiptReads: () => receiptReads,
    run: () =>
      assertNoEarlierUpload({
        env: {
          GITHUB_REPOSITORY: 'tutur3u/platform',
          GITHUB_TOKEN: 'fixture',
          GITHUB_RUN_ID: String(currentRun),
          GITHUB_RUN_ATTEMPT: '1',
        },
        sha,
        app: 'mail',
        worker: 'tuturuuu-mail',
        rollback: { versions: [{ version_id: versionId, percentage: 100 }] },
        fetcher,
        readReceipt: async () => {
          receiptReads += 1;
          return {
            app: 'mail',
            worker: 'tuturuuu-mail',
            sha: earlierSha,
            digest: 'c'.repeat(64),
            runId: String(acceptedRun),
            runAttempt: '1',
            versionId,
            state: 'accepted-private',
          };
        },
      }),
  };
}

const ids = (count, first = currentRun) =>
  Array.from({ length: count }, (_, index) => first - index);

test('a started upload that leaves the listing while a run is created stops the walk', async () => {
  const walk = history({
    initial: ids(60),
    change: (runs) => {
      runs.splice(
        runs.findIndex((run) => run.id === startedRun),
        1
      );
      runs.unshift(listedRun(createdRun));
    },
  });
  await assert.rejects(
    walk.run(),
    /Publication history changed during the walk/
  );
  assert.equal(walk.receiptReads(), 0);
});

test('a stable listing still shows the started upload and blocks on it', async () => {
  const walk = history({ initial: ids(60) });
  await assert.rejects(
    walk.run(),
    /Earlier production upload started or is unknown/
  );
  assert.equal(walk.receiptReads(), 0);
});

test('a stable listing walks past the page boundary to the accepted receipt', async () => {
  const walk = history({
    initial: [createdRun, ...ids(60).filter((id) => id !== startedRun)],
  });
  const baseline = await walk.run();
  assert.equal(baseline.state, 'accepted-private');
  assert.equal(baseline.runId, String(acceptedRun));
  assert.equal(walk.receiptReads(), 1);
});
