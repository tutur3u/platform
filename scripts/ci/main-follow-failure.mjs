import assert from 'node:assert/strict';

const SHA = /^[0-9a-f]{40}$/u;
const RUN = /^[1-9][0-9]*$/u;

// Only the production coordinator can bind a finished, pre-write failure to
// both the driver and its publisher. A generic failed job is insufficient.
export function isolated(row) {
  const f = row.preWriteFailure;
  const result = row.lastOutcome;
  return Boolean(
    f &&
    result?.outcome === 'failed' &&
    result.reason === 'FAILED_BEFORE_WRITE' &&
    Number.isSafeInteger(f.runId) &&
    f.runId > 0 &&
    result.runId === f.runId &&
    typeof f.driverRunId === 'string' &&
    RUN.test(f.driverRunId) &&
    SHA.test(f.sha) &&
    result.sha === f.sha &&
    Number.isSafeInteger(f.at) &&
    f.at > 0 &&
    result.finishedAt === f.at &&
    row.lastPublisherFailureAt === f.at &&
    Number.isSafeInteger(f.count) &&
    f.count > 0
  );
}

export function checkFailureWindow(rows, now = Date.now()) {
  const apps = new Set();
  for (const row of rows) {
    const at = row.lastPublisherFailureAt;
    if (at == null) continue;
    assert.ok(Number.isSafeInteger(at) && at > 0);
    if (at > now - 3_600_000) apps.add(row.app);
  }
  assert.ok(
    apps.size < 2,
    'Two apps failed within one hour. Reconcile before recovery.'
  );
}

// An app is tried once more after a failure that wrote nothing. The second one
// in a row pauses it until a release started by hand succeeds.
export const PAUSE_AFTER_FAILURES = 2;

export function retryAllowed(row, sha, git) {
  if (!isolated(row)) return true;
  const failed = row.preWriteFailure;
  return (
    failed.count < PAUSE_AFTER_FAILURES &&
    sha !== failed.sha &&
    git(['merge-base', failed.sha, sha]).trim() === failed.sha
  );
}

// Confirms that this driver's own publisher failed and is settled. Returns
// 'started' if the publisher may have changed what is served: the coordinator
// recorded no success, which does not prove the live version. Otherwise nothing
// was written, and the app is 'paused' now or 'retried' once with a newer commit.
// Anything the coordinator can't confirm throws and stops every release.
export function verifyPublisherFailure(rows, env) {
  checkFailureWindow(rows);
  const matches = rows.filter((row) => row.app === env.MAIN_FOLLOW_SELECTED);
  assert.equal(matches.length, 1);
  const [row] = matches;
  assert.ok(
    row.inFlight === null &&
      row.blockedByEnv === false &&
      row.held === false &&
      row.liveDiverged === false,
    'Publisher failure is not settled'
  );
  const result = row.lastOutcome;
  if (result?.reason === 'ENV_DEPLOY_FAILED') {
    assert.ok(
      result.outcome === 'failed' &&
        result.driverRunId === env.GITHUB_RUN_ID &&
        String(result.runId) === env.PUBLISHER_RUN &&
        result.sha === env.MAIN_FOLLOW_NEWEST_GREEN_SHA &&
        row.liveSha === env.MAIN_FOLLOW_BASE &&
        SHA.test(row.liveSha ?? ''),
      'Publisher did not confirm its failure'
    );
    return 'started';
  }
  assert.ok(
    isolated(row) &&
      row.queued === null &&
      row.preWriteFailure.driverRunId === env.GITHUB_RUN_ID &&
      String(row.preWriteFailure.runId) === env.PUBLISHER_RUN &&
      row.preWriteFailure.sha === env.MAIN_FOLLOW_NEWEST_GREEN_SHA,
    'Publisher did not confirm a failure before provider writes'
  );
  return row.preWriteFailure.count >= PAUSE_AFTER_FAILURES
    ? 'paused'
    : 'retried';
}

// The GitHub interlock validates the latest failed run and the operator reason
// before planning and again before claiming. Keep unrelated incidents intact.
export function acknowledgedRows(rows, env, train) {
  return rows.map((row) => {
    if (isolated(row)) return { ...row, lastOutcome: null };
    const result = row.lastOutcome;
    const queued = row.queued;
    if (
      !result ||
      !(
        RUN.test(result.deferredBy ?? '') ||
        (env.GITHUB_EVENT_NAME === 'workflow_dispatch' &&
          train.app &&
          train.app === row.app &&
          RUN.test(env.RECOVER_RUN ?? '') &&
          RUN.test(result.driverRunId ?? '') &&
          (env.RECOVER_PUBLISHER
            ? String(result.runId) === env.RECOVER_PUBLISHER
            : result.driverRunId === env.RECOVER_RUN))
      ) ||
      result.outcome !== 'failed' ||
      result.reason !== 'ENV_DEPLOY_FAILED' ||
      !Number.isSafeInteger(result.runId) ||
      result.runId <= 0 ||
      row.inFlight !== null ||
      row.blockedByEnv !== false ||
      row.held !== false ||
      row.liveDiverged !== false ||
      queued?.sha !== result.sha ||
      queued.lastError !== 'ENV_DEPLOY_FAILED' ||
      queued.attempts !== 0
    )
      return row;
    return { ...row, lastOutcome: null, queued: null };
  });
}

// Replacing a failed queue with a new source does not replace its incident.
// Validate against the original state before acknowledging the final read.
export function finalRows(before, after, env, train, selected, sha) {
  checkFailureWindow(after);
  const prior = new Map(before.map((row) => [row.app, row]));
  assert.equal(prior.size, before.length);
  assert.equal(after.length, before.length);
  const accepted = acknowledgedRows(before, env, train);
  return after.map((row) => {
    const old = prior.get(row.app);
    assert.ok(old, 'Unexpected coordinator app');
    prior.delete(row.app);
    assert.deepEqual(
      row.lastOutcome,
      old.lastOutcome,
      'Publisher outcome changed during enqueue'
    );
    assert.deepEqual(
      row.preWriteFailure,
      old.preWriteFailure,
      'Publisher incident changed during enqueue'
    );
    const ack = accepted.find((item) => item.app === row.app);
    if (ack === old) return row;
    if (row.app !== selected?.app) {
      assert.deepEqual(row.queued, old.queued, 'Unrelated queue changed');
    } else {
      assert.equal(row.inFlight, null);
      assert.equal(row.blockedByEnv, false);
      assert.equal(row.held, false);
      assert.equal(row.liveDiverged, false);
      assert.equal(row.queued?.sha, sha);
      assert.equal(row.queued.attempts, 0);
      assert.equal(row.queued.infraRetries, 0);
      if (row.queued.sha === old.queued?.sha)
        assert.deepEqual(row.queued, old.queued);
      else assert.equal(row.queued.lastError, null);
    }
    return {
      ...row,
      lastOutcome: null,
      queued: isolated(old) ? row.queued : null,
    };
  });
}
