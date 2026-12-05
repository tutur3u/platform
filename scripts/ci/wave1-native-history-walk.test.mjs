import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import {
  assertNoEarlierUpload,
  maxRunsWalked,
  runPageSize,
  uploadStepName,
} from './wave1-native-production-history.mjs';
import { oldId, setup, sha } from './wave1-native-production-test-helper.mjs';
import { minimizePublicationReceipt } from './wave1-native-publication-receipt.mjs';

const require = createRequire(import.meta.url);
const { readWorkflow } = require('./workflow-yaml-test-helper');
const previousSha = 'b'.repeat(40);
const runRow = (id, extra = {}) => ({
  id,
  head_sha: id === 123 ? sha : previousSha,
  head_branch: 'production',
  run_attempt: 1,
  status: id === 123 ? 'in_progress' : 'completed',
  path: '.github/workflows/wave1-native-production.yaml',
  event: 'workflow_dispatch',
  display_title: 'Upload private wave-1 production Worker',
  ...extra,
});

function history({
  manual = [runRow(123)],
  planner = [],
  app = 'calendar',
  accepted,
  directArtifacts = {},
  unprovenRun,
  slowJobs,
} = {}) {
  const reads = [];
  const fetcher = (resource, options) => {
    reads.push(resource);
    const url = new URL(resource);
    const run = Number(/\/runs\/(\d+)\//u.exec(url.pathname)?.[1]);
    const page = Number(url.searchParams.get('page') ?? 1);
    if (url.pathname.endsWith('/jobs')) {
      if (run === slowJobs) {
        return new Promise((_, reject) => {
          const timer = setTimeout(
            () => reject(new DOMException('timed out', 'TimeoutError')),
            400
          );
          options.signal.addEventListener(
            'abort',
            () => {
              clearTimeout(timer);
              reject(options.signal.reason);
            },
            { once: true }
          );
        });
      }
      const jobs =
        run === 123 || run === accepted || run === unprovenRun
          ? [
              {
                name: `publish-${app}`,
                run_id: run,
                run_attempt: 1,
                status: run === 123 ? 'in_progress' : 'completed',
                conclusion: run === 123 ? null : 'success',
                steps: [
                  {
                    name: uploadStepName,
                    status: 'completed',
                    conclusion: 'success',
                  },
                ],
              },
            ]
          : [];
      return Response.json({ jobs, total_count: jobs.length });
    }
    if (url.pathname.endsWith('/artifacts')) {
      const name = url.searchParams.get('name');
      const artifacts = name
        ? run === accepted
          ? [{ id: 9, name, expired: false }]
          : []
        : (directArtifacts[run] ?? []).map((artifact) => ({ name: artifact }));
      return Response.json({ artifacts, total_count: artifacts.length });
    }
    const runs = url.pathname.includes('vercel-production') ? planner : manual;
    return Response.json({
      total_count: runs.length,
      workflow_runs: runs.slice((page - 1) * runPageSize, page * runPageSize),
    });
  };
  const receipt = {
    app,
    worker: `tuturuuu-${app}`,
    versionId: oldId,
    state: 'accepted-private',
    sha: previousSha,
    digest: 'c'.repeat(64),
    runId: String(accepted),
    runAttempt: '1',
  };
  return {
    fetcher,
    reads,
    receipt,
    jobs: () => reads.filter((url) => url.includes('/jobs?')),
    walk: (options = {}) =>
      assertNoEarlierUpload({
        env: {
          GITHUB_REPOSITORY: 'fixture/repo',
          GITHUB_TOKEN: 'fixture',
          GITHUB_RUN_ID: '123',
          GITHUB_RUN_ATTEMPT: '1',
        },
        sha,
        app,
        worker: receipt.worker,
        rollback: { versions: [{ version_id: oldId, percentage: 100 }] },
        fetcher,
        readReceipt: async () => receipt,
        ...options,
      }),
  };
}

function preflight(t, h, options = {}) {
  const p = setup(t);
  const summary = join(p.env.RUNNER_TEMP, 'summary.md');
  const env = { ...p.env, GITHUB_STEP_SUMMARY: summary };
  delete env.WAVE1_PRODUCTION_CLOUDFLARE_API_TOKEN;
  return {
    ...p,
    run: () =>
      p.run({
        argv: ['calendar', sha, 'preflight'],
        env,
        fetcher: (url, request) =>
          url.startsWith('https://api.github.com/')
            ? url.includes('/compare/')
              ? p.fetcher(url, request)
              : h.fetcher(url, request)
            : p.fetcher(url, request),
        ...options,
      }),
    summary: () => readFileSync(summary, 'utf8'),
    failure: () =>
      JSON.parse(
        readFileSync(
          join(env.RUNNER_TEMP, 'calendar-production-preflight-failure.json'),
          'utf8'
        )
      ),
  };
}

test('complete empty history is typed and preflight proves the serving SHA', async (t) => {
  const h = history();
  assert.equal((await h.walk()).kind, 'no-prior-publication-history');
  const f = preflight(t, h);
  const result = await f.run();
  assert.equal(result.state, 'preflight');
  assert.equal(result.historyOutcome, 'no-prior-publication-history');
  assert.match(f.summary(), /no prior publication history/i);
  assert.equal(f.state.writes, 0);
});

test('complete empty history cannot replace an unproven serving SHA', async (t) => {
  const f = preflight(t, history());
  f.state.liveSha = null;
  await assert.rejects(f.run(), /Serving version has no source SHA/u);
  assert.equal(f.failure().historyOutcome, 'no-prior-publication-history');
  assert.equal(f.state.writes, 0);
});

function historyWithMinimizedReceipt() {
  const h = history({ accepted: 122, manual: [runRow(123), runRow(122)] });
  return {
    receipt: { schema: 1, ...h.receipt },
    walk: (record) =>
      h.walk({ readReceipt: async () => minimizePublicationReceipt(record) }),
  };
}

test('minimized accepted receipt proves the serving version and source', async () => {
  const h = historyWithMinimizedReceipt();
  h.receipt.versionId = oldId.toUpperCase();
  assert.deepEqual(await h.walk(h.receipt), {
    versionId: oldId,
    sha: previousSha,
  });
});

test('minimized pending receipt refuses replay after an unknown upload', async () => {
  const h = historyWithMinimizedReceipt();
  delete h.receipt.versionId;
  h.receipt.state = 'pending';
  await assert.rejects(
    h.walk(h.receipt),
    /Earlier upload is not accepted; never replay/u
  );
});

test('minimized accepted receipt with a different version fingerprint refuses replay', async () => {
  const h = historyWithMinimizedReceipt();
  h.receipt.versionId = '22222222-2222-2222-2222-222222222222';
  await assert.rejects(
    h.walk(h.receipt),
    /Earlier accepted version is not the rollback baseline/u
  );
});

test('minimized superseded receipt skips only after confirming no version was recorded', async () => {
  const h = historyWithMinimizedReceipt();
  h.receipt.state = 'superseded';
  await assert.rejects(h.walk(h.receipt), /never replay/u);
  delete h.receipt.versionId;
  assert.equal((await h.walk(h.receipt)).kind, 'no-prior-publication-history');
});

test('the accepted receipt on page two stops the walk before page three', async () => {
  const accepted = 123 - (2 * runPageSize - 1);
  const h = history({
    accepted,
    manual: Array.from({ length: 2 * runPageSize + 4 }, (_, i) =>
      runRow(123 - i)
    ),
  });
  assert.equal(await h.walk(), h.receipt);
  assert.ok(
    h.reads.some((url) => url.includes('/workflows/') && url.endsWith('page=2'))
  );
  assert.ok(
    !h.reads.some(
      (url) => url.includes('/workflows/') && url.endsWith('page=3')
    )
  );
  assert.ok(!h.jobs().some((url) => url.includes(`/runs/${accepted - 1}/`)));
});

test('a slow attempt jobs read leaves a typed, coordinate-bearing receipt', async (t) => {
  const f = preflight(
    t,
    history({
      manual: [runRow(123), runRow(122)],
      slowJobs: 122,
    }),
    { historyReadOptions: { capMs: 150 } }
  );
  await assert.rejects(f.run(), { name: 'PublicationHistoryBudgetError' });
  const failure = f.failure();
  assert.equal(failure.historyOutcome, 'publication-history-budget-exhausted');
  assert.deepEqual(failure.historyBudget, { kind: 'time', limit: 150 });
  assert.deepEqual(failure.lastHistoryRead, {
    check: 'GitHub publication run attempt jobs',
    target: 'tuturuuu-calendar (run 122, attempt 1) (page 1)',
  });
  assert.match(f.summary(), /publication history budget exhausted/i);
  assert.match(f.summary(), /run 122, attempt 1.*page 1/);
  assert.equal(f.state.writes, 0);
});

test('low shared GitHub quota produces a named, coordinate-bearing preflight receipt', async (t) => {
  const h = history();
  const fetcher = h.fetcher;
  h.fetcher = (url, options) => {
    if (url.includes('/runs/123/attempts/1/jobs?'))
      return Response.json(
        { jobs: [], total_count: 0 },
        { headers: { 'x-ratelimit-remaining': '0' } }
      );
    return fetcher(url, options);
  };
  const f = preflight(t, h);
  await assert.rejects(f.run(), {
    name: 'PublicationHistoryBudgetError',
    kind: 'github-rest-remaining',
  });
  const failure = f.failure();
  assert.equal(failure.historyOutcome, 'publication-history-budget-exhausted');
  assert.deepEqual(failure.lastHistoryRead, {
    check: 'GitHub publication run attempt jobs',
    target: 'tuturuuu-calendar (run 123, attempt 1) (page 1)',
  });
  assert.match(f.summary(), /github-rest-remaining/u);
  assert.equal(f.state.writes, 0);
});

test('the enclosing preflight deadline also refuses a slow history read', async () => {
  const h = history({ manual: [runRow(123), runRow(122)], slowJobs: 122 });
  await assert.rejects(
    h.walk({
      preflightDeadline: AbortSignal.timeout(150),
      preflightLimitMs: 150,
    }),
    {
      name: 'PublicationHistoryBudgetError',
      kind: 'preflight-time',
      limit: 150,
    }
  );
});

test('noncandidate runs do not consume the per-app candidate bound', async () => {
  const title = 'Wave-1 production publication (mail)';
  const h = history({
    manual: [
      ...Array.from({ length: maxRunsWalked + 2 }, (_, i) =>
        runRow(125 + maxRunsWalked - i, { display_title: title })
      ),
      runRow(123),
    ],
  });
  assert.equal((await h.walk()).kind, 'no-prior-publication-history');
  assert.equal(h.jobs().length, 1);
});

test('direct runs owned by another app are excluded before any jobs read', async () => {
  const h = history({
    accepted: 120,
    manual: [
      runRow(123),
      runRow(122, { display_title: 'Wave-1 production publication (mail)' }),
      runRow(121),
      runRow(120),
    ],
    directArtifacts: { 121: [`wave1-mail-production-${previousSha}`] },
  });
  assert.equal(await h.walk(), h.receipt);
  assert.deepEqual(
    h.jobs().map((url) => /\/runs\/(\d+)\//u.exec(url)[1]),
    ['123', '120']
  );
});

test('incomplete ownership evidence preserves candidate job and receipt checks', async () => {
  const h = history({
    unprovenRun: 122,
    manual: [runRow(123)],
    planner: [
      runRow(122, {
        path: '.github/workflows/vercel-production.yaml',
        display_title: 'Wave-1 production publication (mail)',
        event: 'push',
      }),
    ],
    directArtifacts: { 122: [`wave1-mail-production-${previousSha}`] },
  });
  await assert.rejects(h.walk(), /owner reconciliation required/u);
  assert.equal(h.jobs().length, 2);
});

test('missing or conflicting legacy artifacts cannot clear an earlier upload', async () => {
  for (const directArtifacts of [
    {},
    {
      122: [
        'wave1-mail-production-' + previousSha,
        'wave1-calendar-production-publication-' + previousSha + '-122-1',
      ],
    },
  ]) {
    const h = history({
      unprovenRun: 122,
      manual: [runRow(123), runRow(122)],
      directArtifacts,
    });
    await assert.rejects(h.walk(), /owner reconciliation required/u);
    assert.equal(h.jobs().length, 2);
  }
});

for (const [status, inventoryReads] of [
  [404, 1],
  [500, 3],
]) {
  test(`failed legacy ownership read (HTTP ${status}) keeps the earlier upload in scope`, async () => {
    const h = history({
      unprovenRun: 122,
      manual: [runRow(123), runRow(122)],
    });
    const failedReads = [];
    const fetcher = (url, options) => {
      if (url.endsWith('/runs/122/artifacts?per_page=10')) {
        failedReads.push(url);
        return new Response('{}', { status });
      }
      return h.fetcher(url, options);
    };
    await assert.rejects(
      h.walk({ fetcher, readOptions: { sleep: async () => {} } }),
      /Earlier production upload started or is unknown/u
    );
    assert.equal(failedReads.length, inventoryReads);
    assert.deepEqual(
      h.jobs().map((url) => new URL(url).pathname.split('/').at(-4)),
      ['123', '122']
    );
  });
}

test('a short workflow run listing cannot prove empty app history', async () => {
  const manual = [
    runRow(123),
    ...Array.from({ length: runPageSize }, (_, index) =>
      runRow(122 - index, {
        display_title: 'Wave-1 production publication (mail)',
      })
    ),
  ];
  const h = history({ manual });
  let emptyPages = 0;
  const fetcher = (url, options) => {
    if (
      url.includes('/workflows/wave1-native-production.yaml/') &&
      new URL(url).searchParams.get('page') === '2'
    ) {
      emptyPages += 1;
      return Response.json({ total_count: manual.length, workflow_runs: [] });
    }
    return h.fetcher(url, options);
  };
  await assert.rejects(
    h.walk({ fetcher }),
    /Unbounded or incomplete publication history/u
  );
  assert.equal(emptyPages, 1);
  assert.equal(h.jobs().length, 1);
});

test('the filtered GitHub search ceiling cannot prove empty app history', async () => {
  const title = 'Wave-1 production publication (mail)';
  const h = history({
    manual: [
      ...Array.from({ length: 999 }, (_, i) =>
        runRow(1122 - i, { display_title: title })
      ),
      runRow(123),
    ],
  });
  await assert.rejects(h.walk(), {
    name: 'PublicationHistoryBudgetError',
    kind: 'workflow-search-results',
    limit: 1000,
  });
  assert.equal(h.jobs().length, 1);
});

test('the manual workflow records the one dispatch app in its run title', () => {
  const workflow = readWorkflow('wave1-native-production.yaml');
  assert.equal(
    workflow['run-name'],
    'Wave-1 production publication (${{ inputs.app }})'
  );
});
