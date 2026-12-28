import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import {
  comparisonFor,
  contradictions,
  refusedCompareFixtures,
} from './github-compare-test-fixtures.mjs';
import {
  markerVersionFingerprint,
  needsOwnerBaseline,
  ownerBaselineOutcome,
  readOwnerBaseline,
} from './wave1-native-history-baseline.mjs';
import {
  assertNoEarlierUpload,
  runPageSize,
  uploadStepName,
} from './wave1-native-production-history.mjs';
import committedPins from './wave1-native-history-baseline-pins.json' with { type: 'json' };
import { setup, sha } from './wave1-native-production-test-helper.mjs';

const repository = 'tutur3u/platform';
const app = 'calendar';
const worker = 'tuturuuu-calendar';
const manualWorkflow = '.github/workflows/wave1-native-production.yaml';
const plannerWorkflow = '.github/workflows/vercel-production.yaml';
const observedAt = '2026-12-01T00:00:00Z';
const completedAt = '2026-11-30T23:59:00Z';
const pin = 'c'.repeat(40);
const cutoffSha = 'd'.repeat(40);
const servingSha = 'b'.repeat(40);
const versionId = '11111111-1111-1111-1111-111111111111';
const alternateVersion = '22222222-2222-2222-2222-222222222222';
const currentRun = 1000;
const cutoff = 990;

const split = (id = versionId) => ({
  versions: [{ version_id: id, percentage: 100 }],
});

function runOf(id, extra = {}) {
  return {
    id,
    path: manualWorkflow,
    event: 'workflow_dispatch',
    head_branch: 'production',
    head_sha: id === currentRun ? sha : cutoffSha,
    run_attempt: 1,
    status: id === currentRun ? 'in_progress' : 'completed',
    display_title: 'Wave-1 production publication (calendar)',
    updated_at: completedAt,
    ...extra,
  };
}

function fixture({
  record = {},
  cutoffRun = cutoff,
  runs = [runOf(currentRun), runOf(999), runOf(cutoff), runOf(989)],
  planner = [],
  intercept,
  tagObject = pin,
  comparison = {},
  publications = {},
  jobDelay = () => 0,
  metadataDelay = 0,
} = {}) {
  const marker = {
    schema: 1,
    app,
    worker,
    repository,
    owner: 'release-owner',
    audit: 'WAVE1-14',
    observedAt,
    cutoffRun,
    cutoffAttempt: 1,
    cutoffSha,
    servingSha,
    ...record,
  };
  marker.versionFingerprint ??= markerVersionFingerprint(marker, versionId);
  const reads = [];
  const jobsCompleted = [];
  const receipts = [];
  let activeJobs = 0;
  let maxActiveJobs = 0;

  const fetcher = async (resource, options) => {
    const url = new URL(resource);
    reads.push(url.pathname + url.search);
    if (metadataDelay && !url.pathname.endsWith('/jobs'))
      await delay(metadataDelay, undefined, { signal: options.signal });
    const override = await intercept?.(url, options);
    if (override) return override;

    if (url.pathname.endsWith('/git/ref/tags/wave1-baseline/calendar'))
      return Response.json({
        ref: 'refs/tags/wave1-baseline/calendar',
        object: { type: 'tag', sha: tagObject },
      });
    if (url.pathname.endsWith('/git/tags/' + pin))
      return Response.json({
        sha: pin,
        tag: 'wave1-baseline/calendar',
        object: { type: 'commit', sha: servingSha },
        tagger: { name: marker.owner, date: observedAt },
        message: JSON.stringify(marker),
      });
    if (url.pathname.endsWith('/compare/' + sha + '...' + servingSha))
      return Response.json(
        comparisonFor(url, comparison.status ?? 'behind', {
          ...comparison,
          ...(url.searchParams.get('page') === '2'
            ? {}
            : {
                files: [
                  { filename: 'large.diff', patch: '+'.repeat(1024 * 1024) },
                ],
              }),
        })
      );
    if (url.pathname.endsWith('/actions/runs/' + cutoffRun)) {
      const original = [...runs, ...planner].find(
        (run) => run.id === cutoffRun
      );
      return Response.json(original ?? runOf(cutoffRun));
    }

    const runId = Number(/\/runs\/(\d+)\//u.exec(url.pathname)?.[1]);
    if (url.pathname.endsWith('/jobs')) {
      activeJobs += 1;
      maxActiveJobs = Math.max(maxActiveJobs, activeJobs);
      try {
        const latency = jobDelay(runId);
        if (latency)
          await delay(latency, undefined, { signal: options.signal });
        const jobs =
          runId === currentRun || Object.hasOwn(publications, runId)
            ? [
                {
                  name: 'publish-calendar',
                  run_id: runId,
                  run_attempt: 1,
                  status: runId === currentRun ? 'in_progress' : 'completed',
                  conclusion: runId === currentRun ? null : 'success',
                  steps: [{ name: uploadStepName, conclusion: 'success' }],
                },
              ]
            : [];
        jobsCompleted.push(runId);
        return Response.json({ jobs, total_count: jobs.length });
      } finally {
        activeJobs -= 1;
      }
    }
    if (url.pathname.endsWith('/artifacts')) {
      const name = url.searchParams.get('name');
      const artifacts = publications[runId]
        ? [{ name, id: runId, expired: false }]
        : [];
      return Response.json({ total_count: artifacts.length, artifacts });
    }
    const rows = url.pathname.includes('vercel-production.yaml')
      ? planner
      : runs;
    const page = Number(url.searchParams.get('page'));
    const start = (page - 1) * runPageSize;
    return Response.json({
      total_count: rows.length,
      workflow_runs: rows.slice(start, start + runPageSize),
    });
  };
  return {
    reads,
    jobsCompleted,
    receipts,
    jobReads: () => reads.filter((read) => read.includes('/jobs?')),
    maxActiveJobs: () => maxActiveJobs,
    run: (options = {}) =>
      assertNoEarlierUpload({
        env: {
          GITHUB_REPOSITORY: repository,
          GITHUB_TOKEN: 'fixture',
          GITHUB_RUN_ID: String(currentRun),
          GITHUB_RUN_ATTEMPT: '1',
        },
        app,
        worker,
        sha,
        rollback: split(),
        fetcher,
        baselinePins: { calendar: pin },
        requireOwnerBaseline: true,
        readReceipt: async ({ url }) => {
          const runId = Number(/\/artifacts\/(\d+)\//u.exec(url)[1]);
          receipts.push(runId);
          return {
            app,
            worker,
            sha: cutoffSha,
            runId: String(runId),
            runAttempt: '1',
            digest: 'a'.repeat(64),
            versionId,
            ...publications[runId],
          };
        },
        ...options,
      }),
  };
}

const baselineError = (kind) => ({
  name: 'PublicationHistoryBaselineError',
  kind,
});

test('the canonical manual-only publishers require a reviewed baseline before a new upload', async (t) => {
  const env = { GITHUB_REPOSITORY: repository };
  for (const app of ['calendar', 'drive', 'finance'])
    assert.equal(needsOwnerBaseline(env, app), true);
  for (const app of ['mail', 'apps', 'tasks'])
    assert.equal(needsOwnerBaseline(env, app), false);

  const h = fixture();
  await assert.rejects(h.run({ baselinePins: {} }), baselineError('missing'));
  assert.deepEqual(h.reads, []);

  // Every manual app is pinned in the committed file; unpin calendar here so
  // the real preflight path meets a missing pin.
  const pinned = committedPins.calendar;
  delete committedPins.calendar;
  t.after(() => {
    committedPins.calendar = pinned;
  });
  const p = setup(t);
  const release = { ...p.env, ...env };
  const summaryPath = join(release.RUNNER_TEMP, 'summary.md');
  release.GITHUB_STEP_SUMMARY = summaryPath;
  delete release.WAVE1_PRODUCTION_CLOUDFLARE_API_TOKEN;
  await assert.rejects(
    p.run({ argv: [app, sha, 'preflight'], env: release }),
    baselineError('missing')
  );
  const receipt = JSON.parse(
    readFileSync(
      join(release.RUNNER_TEMP, 'calendar-production-preflight-failure.json'),
      'utf8'
    )
  );
  assert.equal(receipt.historyOutcome, 'owner-publication-baseline-refused');
  assert.equal(receipt.check, 'GitHub owner publication baseline ref');
  assert.match(
    readFileSync(summaryPath, 'utf8'),
    /baseline refused \(missing\)/u
  );
  assert.equal(p.state.writes, 0);
});

test('committed production pins bind only the production repository', async () => {
  const reads = [];
  const read = async (url) => {
    reads.push(url);
    throw new Error('unexpected read ' + url);
  };
  const owner = (repo) =>
    readOwnerBaseline({
      env: { GITHUB_REPOSITORY: repo },
      app,
      worker,
      sha,
      read,
      readCompare: read,
      observeRead: (_url, operation) => operation(),
    });
  assert.ok(committedPins[app], 'calendar is pinned in the committed file');
  assert.equal(await owner('fixture/repo'), undefined);
  assert.deepEqual(reads, []);
  await assert.rejects(owner(repository), /unexpected read/u);
  assert.match(reads[0], /\/git\/ref\/tags\/wave1-baseline\/calendar$/u);
});

test('a matching signed-off baseline clears only the covered job history', async () => {
  const history = fixture();
  assert.deepEqual(await history.run(), {
    kind: ownerBaselineOutcome,
    versionId,
    sha: servingSha,
  });
  assert.deepEqual(history.jobsCompleted, [currentRun, 999]);
  assert.ok(
    history.reads.includes(
      `/repos/${repository}/compare/${sha}...${servingSha}?per_page=1&page=2`
    )
  );
});

test('a missing protected ref refuses even if its annotation pin is configured', async () => {
  const h = fixture({
    intercept: (url) =>
      url.pathname.includes('/git/ref/')
        ? new Response('{}', { status: 404 })
        : undefined,
  });
  await assert.rejects(
    h.run(),
    /Required control-plane observation failed \(404\)/u
  );
  assert.equal(h.jobReads().length, 0);
});

test('an invalid pin and malformed tag refuse before jobs', async () => {
  const noPin = fixture();
  await assert.rejects(
    noPin.run({ baselinePins: { calendar: 123 } }),
    baselineError('invalid-pin')
  );
  assert.deepEqual(noPin.reads, []);
  for (const record of [
    { cutoffAttempt: '1' },
    { unexpected: 'provider fields have no place in the public tag' },
  ]) {
    const malformed = fixture({ record });
    await assert.rejects(malformed.run(), baselineError('invalid-marker'));
    assert.equal(malformed.jobReads().length, 0);
  }
});

test('a forged tag from an unprivileged writer cannot replace the reviewed object', async () => {
  const h = fixture({ tagObject: 'a'.repeat(40) });
  await assert.rejects(h.run(), baselineError('untrusted-tag'));
  assert.equal(h.reads.length, 1);
});

test('a baseline ref moved during the walk cannot authorize its cutoff', async () => {
  let reads = 0;
  const h = fixture({
    intercept: (url) => {
      if (!url.pathname.includes('/git/ref/') || ++reads === 1) return;
      return Response.json({
        ref: 'refs/tags/wave1-baseline/calendar',
        object: { type: 'tag', sha: 'a'.repeat(40) },
      });
    },
  });
  await assert.rejects(h.run(), baselineError('untrusted-tag'));
  assert.equal(reads, 2);
  assert.deepEqual(h.jobsCompleted, [currentRun, 999]);
});

for (const [field, value] of [
  ['app', 'drive'],
  ['worker', 'tuturuuu-drive'],
  ['repository', 'another/repo'],
]) {
  test('the marker must bind the exact ' + field, async () => {
    const h = fixture({ record: { [field]: value } });
    await assert.rejects(h.run(), baselineError('identity-mismatch'));
    assert.equal(h.jobReads().length, 0);
  });
}

for (const [name, comparison] of [
  ['diverged', { status: 'diverged', merge_base_commit: { sha: cutoffSha } }],
  ['ahead', { status: 'ahead' }],
  ['unknown status', { status: 'unknown' }],
  ['wrong base SHA', { base_commit: { sha: cutoffSha } }],
  ['wrong merge base SHA', { merge_base_commit: { sha: cutoffSha } }],
]) {
  test(`the owner baseline refuses a comparison with ${name}`, async () => {
    const h = fixture({ comparison });
    await assert.rejects(
      h.run(),
      name === 'unknown status' || name.startsWith('wrong')
        ? /Invalid GitHub compare summary/u
        : baselineError('non-ancestor')
    );
    assert.equal(h.jobReads().length, 0);
  });
}

for (const { name, response, error } of refusedCompareFixtures) {
  test(`owner history baseline refuses ${name}`, async () => {
    const h = fixture({
      intercept: (url) =>
        url.pathname.includes('/compare/')
          ? response(comparisonFor(url, 'behind'))
          : undefined,
    });
    await assert.rejects(h.run(), error);
    assert.equal(h.jobReads().length, 0);
    assert.equal(h.reads.filter((url) => url.includes('/compare/')).length, 1);
  });
}

for (const [description, contradict] of contradictions) {
  test(`R3 owner history baseline refuses ${description}`, async () => {
    const h = fixture({
      intercept: (url) =>
        url.pathname.includes('/compare/')
          ? Response.json(contradict(comparisonFor(url, 'behind')))
          : undefined,
    });
    await assert.rejects(h.run(), /Invalid GitHub compare summary/u);
    assert.equal(h.jobReads().length, 0);
  });
}

test('a cutoff may be a release-tag run, but not a run of another branch', async () => {
  const cut = (head_branch) =>
    fixture({
      runs: [runOf(currentRun), runOf(cutoff, { head_branch })],
      intercept: (url) =>
        url.pathname.endsWith(`/actions/runs/${cutoff}`)
          ? Response.json(runOf(cutoff, { head_branch }))
          : undefined,
    });
  await cut(`release/calendar/${cutoffSha.slice(0, 12)}`).run();
  await assert.rejects(
    cut('feature').run(),
    baselineError('cutoff-identity-mismatch')
  );
});

test('a cutoff must be the exact completed run and attempt in both reads', async () => {
  const wrong = fixture({
    runs: [runOf(currentRun), runOf(cutoff, { run_attempt: 2 })],
  });
  await assert.rejects(wrong.run(), baselineError('cutoff-identity-mismatch'));
  assert.equal(wrong.jobReads().length, 0);

  const missing = fixture({ runs: [runOf(currentRun), runOf(cutoff - 1)] });
  await assert.rejects(
    missing.run(),
    baselineError('cutoff-missing-from-history')
  );
  assert.deepEqual(missing.jobsCompleted, [currentRun]);
});

test('a late rerun or a pending run behind the cutoff refuses without reading its jobs', async () => {
  for (const extra of [
    { run_attempt: 2, updated_at: observedAt },
    { run_attempt: 2, updated_at: '2026-12-02T00:00:00Z' },
    { status: 'in_progress' },
    { updated_at: undefined },
  ]) {
    const h = fixture({
      runs: [runOf(currentRun), runOf(cutoff), runOf(cutoff - 1, extra)],
    });
    await assert.rejects(h.run(), baselineError('late-or-unverifiable-run'));
    assert.deepEqual(h.jobsCompleted, [currentRun]);
  }
});

test('the baseline must match both the single serving version and known source annotation', async () => {
  for (const options of [
    { rollback: split(alternateVersion) },
    {
      rollback: {
        versions: [...split().versions, ...split(alternateVersion).versions],
      },
    },
    { servingSourceSha: cutoffSha },
  ]) {
    const h = fixture();
    await assert.rejects(
      h.run(options),
      baselineError('serving-version-mismatch')
    );
  }
});

test('newest accepted or confirmed restore wins when older jobs complete first', async () => {
  for (const publication of [
    { state: 'accepted-private', versionId: alternateVersion },
    {
      state: 'rolled-back',
      rollback: split(alternateVersion),
      servingSha: cutoffSha,
    },
  ]) {
    const h = fixture({
      runs: [runOf(currentRun), runOf(999), runOf(998), runOf(cutoff)],
      publications: {
        999: publication,
        998: { state: 'accepted-private', versionId: alternateVersion },
      },
      jobDelay: (run) => (run === 999 ? 30 : 0),
    });
    const result = await h.run({ rollback: split(alternateVersion) });
    assert.equal(result.versionId, alternateVersion);
    assert.equal(result.sha, cutoffSha);
    assert.ok(h.jobsCompleted.indexOf(998) < h.jobsCompleted.indexOf(999));
    assert.deepEqual(h.receipts, [999]);
  }
});

test('a newer uncertain upload still refuses when the older acceptance is ready first', async () => {
  const h = fixture({
    runs: [runOf(currentRun), runOf(999), runOf(998), runOf(cutoff)],
    publications: {
      999: { state: 'uncertain' },
      998: { state: 'accepted-private' },
    },
    jobDelay: (run) => (run === 999 ? 30 : 0),
  });
  await assert.rejects(h.run(), /Earlier upload is not accepted/u);
  assert.ok(h.jobsCompleted.indexOf(998) < h.jobsCompleted.indexOf(999));
  assert.deepEqual(h.receipts, [999]);
});

test('an older stalled job read cannot delay a newer accepted publication', async () => {
  const h = fixture({
    runs: [runOf(currentRun), runOf(999), runOf(998), runOf(cutoff)],
    publications: { 999: { state: 'accepted-private' } },
    jobDelay: (run) => (run === 998 ? 10_000 : 0),
  });
  const result = await h.run({ readOptions: { capMs: 1_000 } });
  assert.equal(result.runId, '999');
  assert.ok(h.jobsCompleted.includes(999));
});

test('the six-slot admission limit also covers simultaneous multi-attempt jobs', async () => {
  const h = fixture({
    runs: [
      runOf(currentRun),
      ...Array.from({ length: 8 }, (_, index) =>
        runOf(999 - index, { run_attempt: 4 })
      ),
      runOf(cutoff),
    ],
    jobDelay: () => 10,
  });
  assert.equal((await h.run()).kind, ownerBaselineOutcome);
  assert.equal(h.maxActiveJobs(), 6);
  assert.equal(h.jobReads().length, 33);
});

test(
  '148 historical GitHub runs with scaled REST reads finish below the scaled time cap',
  { timeout: 15_000 },
  async (t) => {
    // 50x proportional time scale: 20ms simulated REST read represents a 1,000ms
    // call with an exact 60x proportional cap (1,200ms for 60s) and no extra slack.
    const unitMs = 20;
    const capMs = 60 * unitMs;
    const candidates = Array.from({ length: 148 }, (_, index) =>
      runOf(currentRun - index)
    );
    const planner = candidates
      .filter((_, index) => index % 2 === 1)
      .slice(0, 69)
      .map((run) => ({ ...run, path: plannerWorkflow, event: 'push' }));
    const plannerIds = new Set(planner.map((run) => run.id));
    const cutoffRun = currentRun - candidates.length;
    const h = fixture({
      cutoffRun,
      runs: [
        ...candidates.filter((run) => !plannerIds.has(run.id)),
        runOf(cutoffRun),
      ],
      planner,
      jobDelay: () => unitMs,
      metadataDelay: unitMs,
    });
    const start = performance.now();
    const result = await h.run();
    const elapsed = Math.round(performance.now() - start);
    assert.equal(result.kind, ownerBaselineOutcome);
    assert.equal(h.jobsCompleted.length, 148);
    assert.equal(h.maxActiveJobs(), 6);
    assert.ok(
      elapsed < capMs,
      `concurrent history must finish within scaled budget (${elapsed}ms >= ${capMs}ms)`
    );
    t.diagnostic(
      JSON.stringify({
        elapsedMs: elapsed,
        unitMs,
        requests: h.reads.length,
        runsInspected: h.jobsCompleted.length,
        maxConcurrent: h.maxActiveJobs(),
      })
    );
  }
);
