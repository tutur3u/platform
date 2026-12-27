import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import {
  isWave1PublisherBranch,
  wave1RunBranch,
} from './wave1-independent-publication.mjs';
import {
  historyReadCapMs,
  historyReader,
  originalExecutions,
  runJobs,
} from './wave1-native-history-reads.mjs';
import {
  canPublishApp,
  dispatchOwner,
  dispatchWorkflow,
} from './wave1-native-history-app.mjs';
import {
  noPriorPublicationHistory,
  PublicationHistoryBudgetError,
} from './wave1-native-history-outcomes.mjs';
import {
  assertCoveredRun,
  baselineServingProof,
  markerAuditKey,
  PublicationHistoryBaselineError,
  readOwnerBaseline,
} from './wave1-native-history-baseline.mjs';
import { historyConcurrency } from './wave1-native-history-transport.mjs';
import {
  isResolvedFailedNoWrite,
  matchedReconciledRefusal,
  reconciledRefusalBaseline,
  uploadStepName,
} from './wave1-native-production-resolution.mjs';
import {
  isMinimizedReceipt,
  receiptMatchesSplit,
  receiptVersionKey,
  restoredStates,
} from './wave1-native-publication-receipt.mjs';

import { publicationReceipt } from './wave1-native-receipt-download.mjs';
import { secretReleaseFor } from './wave1-secret-baseline.mjs';

export { publicationReceipt, uploadStepName };

const confirmedRestore = Symbol('confirmed restore without source proof');

// Production uploads come from manual dispatches of the publisher and from
// Production Deployment Planner runs that call it. Run ids grow across every
// workflow in a repository, so a merged newest-first walk meets the latest
// started upload before any older one. Planner runs created before the
// planner first called the publisher hold no upload job, so the walk skips
// them. A walk that needs more than maxRunPages of either source fails closed.
export const plannerPublicationSince = '2026-11-25T00:00:00Z';
export const publicationRunSources = [
  {
    workflow: dispatchWorkflow,
    filter: 'event=workflow_dispatch',
  },
  {
    workflow: 'vercel-production.yaml',
    filter: `branch=production&created=${encodeURIComponent(`>=${plannerPublicationSince}`)}`,
  },
];
// Every listing must fit the 1 MiB control-plane response budget. A GitHub
// run object carries its head commit and two full repository objects, so one
// run is 12-18 KB and 66 planner runs already exceed 1 MiB. Pages of 25 runs
// stay near 450 KB and still fit runs twice the largest size observed; a page
// that outgrows the budget refuses instead of truncating.
export const runPageSize = 25;
// 40 pages of 25 runs bound each source at 1,000 runs.
export const maxRunPages = 40;
// GitHub caps each filtered workflow-run search at 1,000 results.
const filteredRunLimit = 1_000;
// The walk ends at the newest proven upload. Reaching this many runs without
// one means the history cannot be proven, so it fails closed.
export const maxRunsWalked = 200;
const incompleteHistory = 'Unbounded or incomplete publication history';
const changedHistory =
  'Publication history changed during the walk; start a fresh preflight';

function runReader({ base, source, read, ownerBaseline }) {
  let page = 0;
  let total;
  // The ordered run ids of each page read, indexed by page number minus one.
  const pageIds = [];
  const listed = new Set();
  let buffer = [];
  const snapshotOf = (runs) =>
    runs.workflow_runs.map((run) =>
      ownerBaseline && run.id <= ownerBaseline.cutoffRun
        ? markerAuditKey(run)
        : run.id
    );
  const readPage = async (number) => {
    const runs = await read(
      `${base}/workflows/${source.workflow}/runs?${source.filter}&per_page=${runPageSize}&page=${number}`
    );
    assert.ok(
      Array.isArray(runs.workflow_runs) &&
        Number.isSafeInteger(runs.total_count) &&
        runs.total_count >= 0 &&
        runs.workflow_runs.length <= runPageSize,
      incompleteHistory
    );
    return runs;
  };
  // Pages are read by offset, so a run that leaves or joins the listing
  // mid-walk moves runs across a page boundary: a run not yet read can slide
  // onto a page already read and never be seen, even when a deletion and a new
  // run keep the total flat. Before a new page is used, the page before it is
  // read again and must list the same runs in the same order under the same
  // total; any change refuses the walk.
  const assertUnchanged = async (runs) => {
    assert.ok(
      total === undefined || runs.total_count === total,
      changedHistory
    );
    if (page === 1) return;
    const again = await readPage(page - 1);
    assert.ok(
      again.total_count === total &&
        isDeepStrictEqual(snapshotOf(again), pageIds[page - 2]),
      changedHistory
    );
  };
  return async function next() {
    if (!buffer.length) {
      if (total !== undefined && listed.size >= total) {
        // A saturated search cannot prove that older runs are absent.
        if (listed.size >= filteredRunLimit)
          throw new PublicationHistoryBudgetError(
            'workflow-search-results',
            filteredRunLimit
          );
        return undefined;
      }
      page += 1;
      if (page > maxRunPages)
        throw new PublicationHistoryBudgetError(
          'workflow-run-pages',
          maxRunPages
        );
      const runs = await readPage(page);
      await assertUnchanged(runs);
      assert.ok(
        runs.workflow_runs.length > 0 || listed.size >= runs.total_count,
        incompleteHistory
      );
      pageIds.push(snapshotOf(runs));
      total = runs.total_count;
      // A page served twice adds no new run, so it never completes the
      // history.
      for (const run of runs.workflow_runs) listed.add(run.id);
      assert.ok(listed.size <= total, incompleteHistory);
      buffer = [...runs.workflow_runs].sort((a, b) => b.id - a.id);
      if (!buffer.length) return undefined;
    }
    const run = buffer.shift();
    return { run, endOfPage: buffer.length === 0 };
  };
}

// Newest-first merge of every source, each run once.
async function* productionRuns(context) {
  const readers = publicationRunSources.map((source) =>
    runReader({ ...context, source })
  );
  const heads = await Promise.all(readers.map((next) => next()));
  let last = Number.POSITIVE_INFINITY;
  const seen = new Set();
  for (;;) {
    let index = -1;
    for (const [candidate, head] of heads.entries())
      if (head && (index < 0 || head.run.id > heads[index].run.id))
        index = candidate;
    if (index < 0) return;
    const { run, endOfPage } = heads[index];
    assert.ok(
      Number.isSafeInteger(run.id) && run.id > 0,
      'Malformed prior run identity'
    );
    // A run listed twice is read once; any other run newer than the last one
    // means the listing is out of order.
    if (!seen.has(run.id)) {
      assert.ok(run.id < last, 'Publication history is out of order');
      seen.add(run.id);
      last = run.id;
      yield { run, endOfPage, source: publicationRunSources[index].workflow };
    }
    // Pull the next page only if the current run did not settle the walk.
    heads[index] = await readers[index]();
  }
}

/**
 * True only when the job provably never started its upload step: GitHub
 * ended it without ever assigning a runner (runner_id null, no steps), or
 * the upload step itself was skipped or never left the queue, for example
 * after a failed read-only preflight in a manual dispatch. A job with no
 * step list for any other reason, or whose upload step started, stays
 * unknown and blocks.
 */
export function uploadNeverStarted(job) {
  const terminal = ['failure', 'cancelled', 'timed_out'].includes(
    job.conclusion
  );
  if (
    terminal &&
    job.runner_id === null &&
    Array.isArray(job.steps) &&
    job.steps.length === 0
  )
    return true;
  const step = job.steps?.find((entry) => entry.name === uploadStepName);
  assert.ok(step, 'Unknown earlier upload step; never replay');
  return (
    step.conclusion === 'skipped' ||
    (['queued', 'pending'].includes(step.status) && !step.started_at)
  );
}

// A planner run names the called job `<caller> / <workflow job> / publish-<app>`.
export function isPublicationJob(name, app) {
  return (
    typeof name === 'string' &&
    (name === `publish-${app}` ||
      name === 'publish' ||
      name.endsWith(` / publish-${app}`))
  );
}

export async function assertNoEarlierUpload({
  fetcher,
  readOptions,
  preflightDeadline,
  preflightLimitMs,
  observeRead = (_url, operation) => operation(),
  ...options
}) {
  const capMs = readOptions?.capMs ?? historyReadCapMs;
  const started = performance.now();
  const historyDeadline = AbortSignal.timeout(capMs);
  const lifetime = new AbortController();
  const deadline = AbortSignal.any([
    historyDeadline,
    lifetime.signal,
    ...(preflightDeadline ? [preflightDeadline] : []),
  ]);
  const requireTimeBudget = () => {
    if (preflightDeadline?.aborted)
      throw new PublicationHistoryBudgetError(
        'preflight-time',
        preflightLimitMs
      );
    if (historyDeadline.aborted || performance.now() - started >= capMs)
      throw new PublicationHistoryBudgetError('time', capMs);
  };
  let lastRead;
  const observe = (url, operation, expected, coordinates) => {
    lastRead = { url, expected, coordinates };
    return observeRead(
      url,
      async () => {
        try {
          requireTimeBudget();
          const value = await operation();
          requireTimeBudget();
          return value;
        } catch (error) {
          if (!(error instanceof PublicationHistoryBudgetError))
            requireTimeBudget();
          throw error;
        }
      },
      expected,
      coordinates
    );
  };
  const history = historyReader({
    ...readOptions,
    env: options.env,
    fetcher,
    cap: deadline,
    observeRead: observe,
  });
  try {
    const result = await walkPublicationHistory({
      ...options,
      fetcher,
      read: history.read,
      readCompare: history.readCompare,
      runRead: history.run,
      deadline,
      observeRead: observe,
    });
    requireTimeBudget();
    history.requireBudget();
    return result;
  } catch (error) {
    if (error instanceof PublicationHistoryBudgetError && lastRead)
      await observeRead(
        lastRead.url,
        () => {
          throw error;
        },
        lastRead.expected,
        lastRead.coordinates
      );
    throw error;
  } finally {
    lifetime.abort();
    history.close();
  }
}

async function walkPublicationHistory({
  env,
  sha,
  app,
  worker,
  rollback,
  fetcher,
  read,
  readCompare,
  runRead,
  deadline,
  readReceipt = publicationReceipt,
  observeRead,
  onRestoredReceipt,
  onReconciledRecord,
  baselinePins,
  requireOwnerBaseline,
  servingSourceSha,
  secretRelease,
}) {
  const base =
    'https://api.github.com/repos/' + env.GITHUB_REPOSITORY + '/actions';
  const ownerBaseline = await readOwnerBaseline({
    env,
    app,
    worker,
    sha,
    read,
    readCompare,
    observeRead,
    baselinePins,
    requireOwnerBaseline,
  });
  let walked = 0;
  let sawCurrent = false;
  const assertCurrentSeen = () =>
    assert.ok(sawCurrent, 'Current production run missing from history');

  const prepare = async ({ run, source }) => {
    const currentRun = String(run.id) === env.GITHUB_RUN_ID;
    if (currentRun)
      assert.ok(
        run.head_sha === sha && run.head_branch === wave1RunBranch(env),
        'Current production run missing from history'
      );
    if (!isWave1PublisherBranch(run.head_branch)) return;
    if (!currentRun && !(await canPublishApp({ app, source, run, base, read })))
      return;
    return { currentRun, run };
  };

  async function inspect({ currentRun, run, jobs }) {
    const publishers = jobs.filter((job) => isPublicationJob(job.name, app));
    // The walk trusts job names only after it recognizes this attempt's own
    // publish job: a renamed caller or job would otherwise hide every
    // earlier upload.
    if (currentRun) {
      assert.ok(
        publishers.some(
          (job) => String(job.run_attempt) === env.GITHUB_RUN_ATTEMPT
        ),
        'This run has no recognized publish job; never trust the history walk'
      );
      sawCurrent = true;
    }
    for (const job of originalExecutions(publishers)) {
      assert.equal(job.run_id, run.id, 'Malformed publication job run');
      assert.ok(
        Number.isSafeInteger(job.run_attempt) && job.run_attempt > 0,
        'Unknown publication attempt'
      );
      if (
        String(job.run_id) === env.GITHUB_RUN_ID &&
        String(job.run_attempt) === env.GITHUB_RUN_ATTEMPT
      )
        continue;
      if (job.conclusion === 'skipped' || job.status === 'queued') continue;
      if (uploadNeverStarted(job)) continue;
      const name = `wave1-${app}-production-publication-${run.head_sha}-${run.id}-${job.run_attempt}`;
      const artifacts = await read(
        `${base}/runs/${run.id}/artifacts?name=${name}&per_page=100`
      );
      assert.ok(
        Array.isArray(artifacts.artifacts) &&
          artifacts.total_count < 100 &&
          artifacts.total_count === artifacts.artifacts.length,
        'Incomplete publication receipt inventory'
      );
      const receipts = artifacts.artifacts.filter(
        (artifact) => artifact.name === name && !artifact.expired
      );
      assert.equal(
        receipts.length,
        1,
        'Earlier production upload started or is unknown; owner reconciliation required, never replay'
      );
      assert.ok(Number.isSafeInteger(receipts[0].id) && receipts[0].id > 0);
      const receipt = await readReceipt({
        url: `${base}/artifacts/${receipts[0].id}/zip`,
        env,
        fetcher,
        runRead,
        app,
        deadline,
        observeRead: (url, operation, expected) =>
          observeRead(url, operation, expected, {
            run: run.id,
            attempt: job.run_attempt,
          }),
      });
      assert.ok(
        receipt && [undefined, 1, 2].includes(receipt.schema),
        'Unsupported publication receipt schema'
      );
      const minimized = isMinimizedReceipt(receipt);
      if (
        minimized ||
        restoredStates.has(receipt.state) ||
        receipt.state === 'accepted-private'
      ) {
        assert.equal(receipt.app, app);
        assert.equal(receipt.worker, worker);
        assert.equal(receipt.sha, run.head_sha);
        assert.equal(receipt.runId, String(run.id));
        assert.equal(receipt.runAttempt, String(job.run_attempt));
      }
      // A superseded attempt stopped in its read-only preflight because a
      // newer production SHA already served; it never reached the upload.
      if (
        receipt.state === 'superseded' &&
        (minimized
          ? receipt.versionRecorded === false
          : receipt.versionId === undefined)
      )
        continue;
      // A failed stage, smoke, switch or health gate restored this baseline
      // and confirmed it; that run's own preflight already cleared
      // everything older. An unconfirmed restore is `uncertain` and blocks.
      if (restoredStates.has(receipt.state)) {
        assert.match(receipt.digest ?? '', /^[a-f0-9]{64}$/u);
        assert.ok(
          receiptMatchesSplit(receipt, rollback.versions),
          'Earlier rolled-back upload no longer matches the serving baseline; owner reconciliation required'
        );
        assertCurrentSeen();
        onRestoredReceipt?.(receipt, { run, job });
        // The restored serving version, with the SHA that attempt proved for
        // it in its preflight, identifies the baseline for the next attempt.
        const [serving] = rollback.versions;
        return rollback.versions.length === 1 &&
          /^[a-f0-9]{40}$/.test(receipt.servingSha ?? '')
          ? { versionId: serving.version_id, sha: receipt.servingSha }
          : confirmedRestore;
      }
      // A refused or unconfirmed restore that a release owner settled under
      // a per-Worker Desk ACK: the reviewed record pins what serves now, so
      // that attempt's own preflight cleared everything older.
      const settlement = {
        env,
        app,
        worker,
        run,
        job,
        receipt,
        rollback,
      };
      const reconciledRecord = matchedReconciledRefusal(settlement);
      if (reconciledRecord !== undefined) {
        assertCurrentSeen();
        // The candidate gate admits only this record's candidate.
        onReconciledRecord?.(reconciledRecord);
        const reconciled = reconciledRefusalBaseline(
          reconciledRecord,
          settlement
        );
        return reconciled.sha === undefined ? confirmedRestore : reconciled;
      }
      if (
        isResolvedFailedNoWrite({
          env,
          app,
          worker,
          run,
          job,
          receipt,
          rollback,
        })
      )
        continue;
      assert.equal(
        receipt.state,
        'accepted-private',
        'Earlier upload is not accepted; never replay'
      );
      assert.match(receipt.digest ?? '', /^[a-f0-9]{64}$/);
      const versionKey = minimized
        ? receipt.versionFingerprint
        : receiptVersionKey(receipt, receipt.versionId);
      // A secret-write serving version matches through its walked release
      // (minimized receipts only: their result carries the serving id);
      // the serving version itself stays the accepted baseline.
      const release = secretReleaseFor(secretRelease, rollback);
      const accepted =
        versionKey !== undefined &&
        (rollback.versions.find(
          ({ version_id }) =>
            receiptVersionKey(receipt, version_id) === versionKey
        ) ||
          (minimized &&
            release &&
            receipt.sha === release.sha &&
            receiptVersionKey(receipt, release.releaseId) === versionKey &&
            rollback.versions[0]));
      assert.ok(
        accepted,
        'Earlier accepted version is not the rollback baseline; owner reconciliation required'
      );
      // This accepted baseline already cleared all older app history before
      // its upload; the caller uses it to prove the serving SHA.
      assertCurrentSeen();
      return minimized
        ? { versionId: accepted.version_id, sha: receipt.sha }
        : receipt;
    }
  }

  let batch = [];
  const settle = (operation) =>
    operation.then(
      (value) => ({ value }),
      (error) => ({ error })
    );

  async function inspectBatch() {
    const candidates = batch.map((item) => settle(prepare(item)));
    batch = [];
    let previous = Promise.resolve();
    const jobs = candidates.map((candidate) => {
      // Allocate the candidate budget in id order. A slow ownership response
      // for a newer run cannot let an older run take its slot.
      const admit = previous.then(async () => {
        const { value, error } = await candidate;
        if (error) throw error;
        if (!value) return;
        walked += 1;
        if (walked > maxRunsWalked)
          throw new PublicationHistoryBudgetError(
            'candidate-runs',
            maxRunsWalked
          );
        return value;
      });
      previous = settle(admit);
      return settle(
        admit.then(
          async (value) =>
            value && {
              ...value,
              jobs: await runJobs({ base, run: value.run, read, observeRead }),
            }
        )
      );
    });
    // Consume in id order without waiting for an older response when the
    // newer prefix already settles publication.
    for (const loaded of jobs) {
      const { value, error } = await loaded;
      if (error) throw error;
      if (!value) continue;
      const result = await inspect(value);
      if (result !== undefined) return result;
    }
  }

  const runs = productionRuns({ base, read, ownerBaseline });
  for await (const item of runs) {
    const { run, endOfPage } = item;
    const atCutoff = ownerBaseline && run.id <= ownerBaseline.cutoffRun;
    if (!atCutoff) batch.push(item);
    // Flush before paging so a settled walk never needs another page of jobs.
    if (atCutoff || endOfPage || batch.length === historyConcurrency) {
      const result = await inspectBatch();
      if (result !== undefined)
        return result === confirmedRestore ? undefined : result;
    }
    if (!atCutoff) continue;
    assertCurrentSeen();
    return await proveOwnerCutoff({
      item,
      runs,
      ownerBaseline,
      app,
      base,
      rollback,
      servingSourceSha,
      secretRelease,
      observeRead,
    });
  }
  const result = await inspectBatch();
  if (result !== undefined)
    return result === confirmedRestore ? undefined : result;
  assertCurrentSeen();
  if (ownerBaseline)
    throw new PublicationHistoryBaselineError('cutoff-missing-from-history');
  return noPriorPublicationHistory;
}

async function proveOwnerCutoff({
  item,
  runs,
  ownerBaseline,
  app,
  base,
  rollback,
  servingSourceSha,
  secretRelease,
  observeRead,
}) {
  if (item.run.id !== ownerBaseline.cutoffRun)
    throw new PublicationHistoryBaselineError('cutoff-missing-from-history');

  // Only metadata behind the cutoff is read. A run id predates all its
  // reruns, so an older id alone cannot establish that it was covered.
  const check = ({ run, source }) => {
    const owner = dispatchOwner(source, run);
    if (run.id !== ownerBaseline.cutoffRun && owner && owner !== app) return;
    return observeRead(
      base + '/runs/' + run.id,
      () => assertCoveredRun(run, ownerBaseline),
      'covered run completed before the owner observation',
      { run: run.id, attempt: run.run_attempt }
    );
  };
  await check(item);
  for await (const covered of runs) await check(covered);
  await ownerBaseline.checkRef();
  return observeRead(
    base + '/runs/' + ownerBaseline.cutoffRun,
    () =>
      baselineServingProof(
        ownerBaseline,
        rollback,
        servingSourceSha,
        secretRelease
      ),
    'reviewed version fingerprint matches the single serving version',
    { run: ownerBaseline.cutoffRun, attempt: ownerBaseline.cutoffAttempt }
  );
}
