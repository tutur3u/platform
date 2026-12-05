import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertNoEarlierUpload,
  runPageSize,
  uploadStepName,
} from './wave1-native-production-history.mjs';

// GitHub run listings must fit the 1 MiB control-plane response budget even
// when each run object is as large as the real ones (12-18 KB: head commit
// plus two full repository objects).
const budget = 1024 * 1024;
const runBytes = 17_800;
const sha = 'a'.repeat(40);
const earlierSha = 'b'.repeat(40);
const versionId = 'a1111111-1111-1111-1111-111111111111';
const currentRun = 500_000;
// The 31st dispatch run, on the second dispatch page.
const acceptedRun = currentRun - 2 - 30 * 4;

function githubRun(id, headSha = earlierSha) {
  const run = {
    id,
    head_sha: headSha,
    head_branch: 'production',
    run_attempt: 1,
    repository: { description: '' },
  };
  run.repository.description = 'x'.repeat(
    runBytes - JSON.stringify(run).length
  );
  return run;
}

// Planner and dispatch runs interleave by id; the accepted baseline lies past
// the first page of both sources.
const plannerRuns = Array.from({ length: 150 }, (_, index) =>
  githubRun(currentRun - index * 4, index === 0 ? sha : earlierSha)
);
const dispatchRuns = Array.from({ length: 80 }, (_, index) =>
  githubRun(currentRun - 2 - index * 4)
);

function fixture({ ignorePageSize = false } = {}) {
  const runListings = [];
  let largest = 0;
  const respond = (body) => {
    const text = JSON.stringify(body);
    largest = Math.max(largest, Buffer.byteLength(text));
    return new Response(text, {
      headers: { 'Content-Type': 'application/json' },
    });
  };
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
          : run === acceptedRun
            ? [
                {
                  name: 'publish-mail',
                  run_id: run,
                  run_attempt: 1,
                  status: 'completed',
                  conclusion: 'success',
                  steps: [
                    {
                      name: uploadStepName,
                      status: 'completed',
                      conclusion: 'success',
                      started_at: '2026-12-01T00:00:00Z',
                    },
                  ],
                },
              ]
            : [];
      return respond({ total_count: jobs.length, jobs });
    }
    if (url.includes('/artifacts?'))
      return respond({
        total_count: 1,
        artifacts: [
          {
            id: 9,
            name: `wave1-mail-production-publication-${earlierSha}-${acceptedRun}-1`,
            expired: false,
          },
        ],
      });
    runListings.push(url);
    const runs = url.includes('vercel-production.yaml')
      ? plannerRuns
      : dispatchRuns;
    const query = new URL(url).searchParams;
    const size = ignorePageSize ? 100 : Number(query.get('per_page'));
    const start = (Number(query.get('page')) - 1) * size;
    return respond({
      total_count: runs.length,
      workflow_runs: runs.slice(start, start + size),
    });
  };
  return {
    runListings,
    largest: () => largest,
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
        readReceipt: async () => ({
          app: 'mail',
          worker: 'tuturuuu-mail',
          sha: earlierSha,
          digest: 'c'.repeat(64),
          runId: String(acceptedRun),
          runAttempt: '1',
          versionId,
          state: 'accepted-private',
        }),
      }),
  };
}

test('a full-size run history walks in pages that fit the response budget', async () => {
  // One unpaged listing of these runs would exceed the budget.
  assert.ok(
    Buffer.byteLength(JSON.stringify({ workflow_runs: plannerRuns })) > budget
  );
  const history = fixture();
  const baseline = await history.run();
  assert.equal(baseline.state, 'accepted-private');
  assert.equal(baseline.runId, String(acceptedRun));
  assert.ok(history.largest() < budget / 2);
  assert.ok(history.runListings.length > 2);
  for (const url of history.runListings)
    assert.equal(
      new URL(url).searchParams.get('per_page'),
      String(runPageSize)
    );
  // The walk reached the baseline on a later page of the dispatch listing.
  assert.ok(
    history.runListings.some(
      (url) =>
        url.includes('wave1-native-production.yaml') &&
        Number(new URL(url).searchParams.get('page')) > 1
    )
  );
});

test('a listing that ignores the page size is refused, never truncated', async () => {
  await assert.rejects(
    fixture({ ignorePageSize: true }).run(),
    /Control-plane response exceeded budget/
  );
});

test('a page longer than the requested page size fails closed', async () => {
  const small = (id) => ({
    id,
    head_sha: id === currentRun ? sha : earlierSha,
    head_branch: 'production',
    run_attempt: 1,
  });
  const fetcher = async (url) => {
    if (url.includes('/jobs?'))
      return Response.json({ total_count: 0, jobs: [] });
    const runs = Array.from({ length: runPageSize + 1 }, (_, index) =>
      small(currentRun - index)
    );
    return Response.json({ total_count: runs.length, workflow_runs: runs });
  };
  await assert.rejects(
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
    }),
    /Unbounded or incomplete publication history/
  );
});
