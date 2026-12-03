// Post-publish health gate for wave-1 production uploads. After an upload
// activates a version, public probes must show that version serving: every
// build-info origin reports the uploaded commit and no probe answers 5xx or
// fails, across N consecutive confirmation rounds within a bounded
// propagation window. Edge propagation flips to the known previous commit or
// transient transport errors reset the confirmation counter and retry with
// exponential backoff until the deadline; an unexpected third commit, 5xx,
// or post-deadline mismatch fails closed and rolls back. The gate reads
// public endpoints only and needs no credential.
import assert from 'node:assert/strict';
import {
  ProductionPublicationError,
  PUBLICATION_FAILURE_REASONS,
} from './wave1-native-upload-error.mjs';
import {
  ConcurrentDeploymentError,
  guardedDeploy,
} from './wave1-production-deployments.mjs';

// The public mounts each app serves today: its canonical host and, where the
// apex gateway mounts it, tuturuuu.com/<app>. Pages are probed without
// following redirects; Apps has no login page, so its home page stands in.
// `mount` is the signed-out answer of the apex mount root: a 307 into
// https://tuturuuu.com/login, or 200 for the public Apps catalog. Drive has
// no apex mount. `runtimeHeader` marks apps whose source emits
// `x-tuturuuu-runtime: native`; the staged smoke requires it there and
// records it elsewhere (wave1-production-health.test.mjs checks the source).
export const HEALTH_TARGETS = {
  mail: {
    buildInfo: ['https://mail.tuturuuu.com', 'https://tuturuuu.com/mail'],
    pages: ['https://mail.tuturuuu.com/login'],
    mount: { url: 'https://tuturuuu.com/mail', status: 307, login: true },
    runtimeHeader: false,
  },
  calendar: {
    buildInfo: [
      'https://calendar.tuturuuu.com',
      'https://tuturuuu.com/calendar',
    ],
    pages: ['https://calendar.tuturuuu.com/login'],
    mount: { url: 'https://tuturuuu.com/calendar', status: 307, login: true },
    runtimeHeader: false,
  },
  apps: {
    buildInfo: ['https://apps.tuturuuu.com', 'https://tuturuuu.com/apps'],
    pages: ['https://apps.tuturuuu.com/'],
    mount: { url: 'https://tuturuuu.com/apps', status: 200, login: false },
    runtimeHeader: false,
  },
  finance: {
    buildInfo: ['https://finance.tuturuuu.com', 'https://tuturuuu.com/finance'],
    pages: ['https://finance.tuturuuu.com/login'],
    mount: { url: 'https://tuturuuu.com/finance', status: 307, login: true },
    runtimeHeader: true,
  },
  drive: {
    buildInfo: ['https://drive.tuturuuu.com'],
    pages: ['https://drive.tuturuuu.com/login'],
    mount: null,
    runtimeHeader: false,
  },
};

export const HEALTH_DEFAULTS = {
  // Consecutive healthy rounds required across every build-info and page probe.
  consecutiveConfirmations: 3,
  // Kept for callers that configure `rounds`; defaults to consecutiveConfirmations.
  rounds: 3,
  // Fixed interval between consecutive confirmation rounds once matching.
  intervalMs: 10_000,
  // Initial backoff delay while waiting for edge propagation or recovering
  // from a transient fetch error.
  initialIntervalMs: 5_000,
  // Maximum backoff delay between retries.
  maxIntervalMs: 30_000,
  // Exponential backoff multiplier for non-converged probes.
  backoffFactor: 1.5,
  // Total propagation and confirmation window before failing closed (7 min).
  windowMs: 7 * 60_000,
  // Hard cap on probe attempts in a single gate run.
  maxAttempts: 40,
  probeTimeoutMs: 10_000,
};

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const HEX_SHA_RE = /^[a-f0-9]{40}$/u;
const SAFE_APP_NAME_RE = /^[a-z0-9-]{1,32}$/u;

function assertFiniteBound(value, predicate, message) {
  assert.ok(predicate(value), message);
  return value;
}

function resolveHealthConfig(options = {}) {
  const requiredConfirmations = assertFiniteBound(
    options.consecutiveConfirmations ??
      options.rounds ??
      HEALTH_DEFAULTS.consecutiveConfirmations,
    (v) => Number.isSafeInteger(v) && v >= 1,
    'Health gate consecutiveConfirmations must be a positive integer'
  );
  const nonNeg = (v) => Number.isFinite(v) && v >= 0;
  const confirmIntervalMs = assertFiniteBound(
    options.intervalMs ?? HEALTH_DEFAULTS.intervalMs,
    nonNeg,
    'Health gate intervalMs must be a non-negative finite number'
  );
  const retryInitialMs = assertFiniteBound(
    options.initialIntervalMs ??
      (options.intervalMs !== undefined
        ? options.intervalMs
        : HEALTH_DEFAULTS.initialIntervalMs),
    nonNeg,
    'Health gate initialIntervalMs must be a non-negative finite number'
  );
  const retryMaxMs = Math.max(
    assertFiniteBound(
      options.maxIntervalMs ?? HEALTH_DEFAULTS.maxIntervalMs,
      nonNeg,
      'Health gate maxIntervalMs must be a non-negative finite number'
    ),
    retryInitialMs
  );
  const backoffFactor = assertFiniteBound(
    options.backoffFactor ?? HEALTH_DEFAULTS.backoffFactor,
    (v) => Number.isFinite(v) && v >= 1,
    'Health gate backoffFactor must be a finite number >= 1'
  );
  const probeTimeoutMs = assertFiniteBound(
    options.probeTimeoutMs ?? HEALTH_DEFAULTS.probeTimeoutMs,
    (v) => Number.isFinite(v) && v > 0,
    'Health gate probeTimeoutMs must be a positive finite number'
  );
  const windowMs = assertFiniteBound(
    options.windowMs ?? HEALTH_DEFAULTS.windowMs,
    (v) => (Number.isFinite(v) && v > 0) || v === Number.POSITIVE_INFINITY,
    'Health gate windowMs must be a positive number'
  );
  const attemptLimit = assertFiniteBound(
    options.maxAttempts ??
      (options.propagationRounds !== undefined
        ? options.propagationRounds + requiredConfirmations
        : HEALTH_DEFAULTS.maxAttempts),
    (v) => Number.isSafeInteger(v) && v >= requiredConfirmations,
    'Health gate maxAttempts must be at least consecutiveConfirmations'
  );
  return {
    requiredConfirmations,
    confirmIntervalMs,
    retryInitialMs,
    retryMaxMs,
    backoffFactor,
    probeTimeoutMs,
    windowMs,
    attemptLimit,
  };
}

export function backoffDelayMs(initialMs, maxMs, factor, step) {
  return Math.min(maxMs, Math.round(initialMs * factor ** step));
}

/**
 * The longest a health gate run can take: bounded by the configured window
 * plus one in-flight probe timeout, or the sum of all scheduled attempts
 * when a tighter attempt cap is configured. A switch needs this much of the
 * budget left, or the gate would stop at once and roll back.
 */
export function minimumGateMs(options = {}) {
  const {
    confirmIntervalMs,
    retryInitialMs,
    retryMaxMs,
    backoffFactor,
    probeTimeoutMs,
    windowMs,
    attemptLimit,
  } = resolveHealthConfig(options);
  let scheduleMs = attemptLimit * probeTimeoutMs;
  for (let step = 0; step < attemptLimit - 1; step += 1) {
    scheduleMs += Math.max(
      confirmIntervalMs,
      backoffDelayMs(retryInitialMs, retryMaxMs, backoffFactor, step)
    );
  }
  return Number.isFinite(windowMs)
    ? Math.min(windowMs + probeTimeoutMs, scheduleMs)
    : scheduleMs;
}

export function healthTargets(app) {
  assert.ok(Object.hasOwn(HEALTH_TARGETS, app), `No health targets for ${app}`);
  return HEALTH_TARGETS[app];
}

async function probe(url, { fetcher, timeoutMs, round }) {
  const target = new URL(url);
  target.searchParams.set('ttr-health', String(round));
  try {
    const response = await fetcher(target.href, {
      method: 'GET',
      redirect: 'manual',
      cache: 'no-store',
      headers: { 'cache-control': 'no-cache' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await response.text();
    return { url, status: response.status, text };
  } catch (error) {
    const timedOut =
      error?.name === 'TimeoutError' || error?.name === 'AbortError';
    return { url, error: timedOut ? 'timeout' : 'request failed' };
  }
}

/**
 * The commit and app a build-info body reports. appName proves which Worker
 * answered: a gateway or another app answering the same path from the same
 * commit cannot pass for the app. Build-info carries no version identity.
 */
export function buildIdentity(text) {
  try {
    const info = JSON.parse(text);
    const commit = info.commitHash ?? info.commit;
    return {
      commit: typeof commit === 'string' ? commit : null,
      appName: typeof info.appName === 'string' ? info.appName : null,
    };
  } catch {
    return { commit: null, appName: null };
  }
}

/** One probe of every build-info origin and page. */
export async function probeRound({
  app,
  fetcher,
  timeoutMs = HEALTH_DEFAULTS.probeTimeoutMs,
  round = 0,
}) {
  const { buildInfo, pages } = healthTargets(app);
  const results = await Promise.all([
    ...buildInfo.map(async (origin) => {
      const result = await probe(`${origin}/api/build-info`, {
        fetcher,
        timeoutMs,
        round,
      });
      return { ...result, kind: 'build-info', ...buildIdentity(result.text) };
    }),
    ...pages.map(async (url) => ({
      ...(await probe(url, { fetcher, timeoutMs, round })),
      kind: 'page',
    })),
  ]);
  return results.map(({ text: _text, ...rest }) => rest);
}

function fatalRoundFailure(results, app) {
  for (const result of results) {
    if (result.error) continue;
    if (result.status >= 500) return `${result.url} answered ${result.status}`;
    if (result.kind === 'build-info' && result.status !== 200)
      return `${result.url} answered ${result.status}`;
    if (result.kind === 'build-info' && !result.commit)
      return `${result.url} reported no commit`;
    if (result.kind === 'build-info' && !HEX_SHA_RE.test(result.commit))
      return `${result.url} reported invalid commit`;
    if (result.kind === 'build-info' && result.appName !== app) {
      const safeApp =
        result.appName === null || result.appName === undefined
          ? 'none'
          : SAFE_APP_NAME_RE.test(result.appName)
            ? result.appName
            : 'invalid-app';
      return `${result.url} reports app ${safeApp}, expected ${app}`;
    }
  }
  return null;
}

function transientRoundError(results) {
  return results.find((result) => Boolean(result.error)) ?? null;
}

function updateObserved(lastObserved, results, app) {
  for (const result of results) {
    if (result.kind !== 'build-info') continue;
    if (result.error) {
      lastObserved[result.url] =
        result.error === 'timeout' ? 'error:timeout' : 'error:request-failed';
    } else if (result.status !== 200) {
      lastObserved[result.url] = `status:${result.status}`;
    } else if (!result.commit) {
      lastObserved[result.url] = 'missing-commit';
    } else if (result.appName !== app) {
      lastObserved[result.url] = 'wrong-app';
    } else {
      lastObserved[result.url] = HEX_SHA_RE.test(result.commit)
        ? result.commit
        : 'invalid-commit';
    }
  }
}

/**
 * Probes until `consecutiveConfirmations` consecutive healthy rounds pass.
 * With `expected`, every build-info origin must report that commit; flips to
 * the previous commit or transient transport errors reset the confirmation
 * counter and retry with exponential backoff up to `windowMs` / `deadlineAt`
 * / `maxAttempts`. An unexpected third commit, 5xx, wrong appName, or
 * post-deadline mismatch fails closed.
 * Returns { healthy, reason?, failure?, attempts, confirmations, lastObserved, probes }.
 */
export async function healthGate({
  app,
  expected = null,
  previousSha = null,
  fetcher = fetch,
  sleep = wait,
  consecutiveConfirmations,
  rounds,
  intervalMs,
  initialIntervalMs,
  maxIntervalMs,
  backoffFactor,
  windowMs,
  maxAttempts,
  propagationRounds,
  probeTimeoutMs,
  deadlineAt = Number.POSITIVE_INFINITY,
  now = Date.now,
}) {
  const config = resolveHealthConfig({
    consecutiveConfirmations,
    rounds,
    intervalMs,
    initialIntervalMs,
    maxIntervalMs,
    backoffFactor,
    windowMs,
    maxAttempts,
    propagationRounds,
    probeTimeoutMs,
  });
  assert.ok(
    previousSha === null ||
      (typeof previousSha === 'string' && HEX_SHA_RE.test(previousSha)),
    'Health gate previousSha must be null or a 40-hex commit SHA'
  );
  const startedAt = now();
  const windowDeadlineAt = Number.isFinite(config.windowMs)
    ? startedAt + config.windowMs
    : Number.POSITIVE_INFINITY;
  const gateDeadlineAt = Math.min(deadlineAt, windowDeadlineAt);
  const probes = [];
  const lastObserved = {};
  let consecutiveHealthy = 0;
  let retryStep = 0;
  let allowedPreviousSha = previousSha;
  let lastRetryable = null;

  const fail = (reason, failure) => ({
    healthy: false,
    reason,
    failure,
    attempts: probes.length,
    confirmations: consecutiveHealthy,
    lastObserved: { ...lastObserved },
    probes,
  });

  const failDeadline = (budgetHit) => {
    const reason =
      lastRetryable?.reason ??
      (expected
        ? PUBLICATION_FAILURE_REASONS.HEALTH_PROPAGATION_TIMEOUT
        : PUBLICATION_FAILURE_REASONS.HEALTH_PROBE_FAILED);
    const detail = lastRetryable?.failure;
    if (budgetHit) {
      return fail(
        reason,
        detail
          ? `time budget exhausted after ${probes.length} attempts (${detail})`
          : 'time budget exhausted'
      );
    }
    return fail(
      reason,
      detail
        ? `${detail} (propagation window exhausted after ${probes.length} attempts)`
        : `health window exhausted after ${probes.length} attempts`
    );
  };

  const retryOrFail = async (round, nextRetryable) => {
    consecutiveHealthy = 0;
    lastRetryable = nextRetryable;
    if (round + 1 >= config.attemptLimit) return 'exhausted';
    const delayMs = backoffDelayMs(
      config.retryInitialMs,
      config.retryMaxMs,
      config.backoffFactor,
      retryStep
    );
    retryStep += 1;
    if (now() >= gateDeadlineAt) return failDeadline(now() >= deadlineAt);
    if (now() + delayMs > gateDeadlineAt)
      return failDeadline(now() + delayMs > deadlineAt);
    await sleep(delayMs);
    return 'continue';
  };

  for (let round = 0; round < config.attemptLimit; round += 1) {
    if (now() >= gateDeadlineAt) return failDeadline(now() >= deadlineAt);
    const roundTimeoutMs = Number.isFinite(gateDeadlineAt)
      ? Math.min(config.probeTimeoutMs, Math.max(1, gateDeadlineAt - now()))
      : config.probeTimeoutMs;
    const results = await probeRound({
      app,
      fetcher,
      timeoutMs: roundTimeoutMs,
      round,
    });
    probes.push({ round, results });
    updateObserved(lastObserved, results, app);

    const fatal = fatalRoundFailure(results, app);
    if (fatal) {
      consecutiveHealthy = 0;
      return fail(PUBLICATION_FAILURE_REASONS.HEALTH_PROBE_FAILED, fatal);
    }

    // Fail closed immediately on any unexpected third SHA even if another
    // endpoint experienced a transient transport error in the same round.
    if (expected) {
      const mismatched = results.filter(
        ({ kind, error, commit }) =>
          kind === 'build-info' && !error && commit && commit !== expected
      );
      for (const entry of mismatched) {
        if (allowedPreviousSha === null) {
          allowedPreviousSha = entry.commit;
        } else if (entry.commit !== allowedPreviousSha) {
          consecutiveHealthy = 0;
          return fail(
            PUBLICATION_FAILURE_REASONS.HEALTH_UNEXPECTED_SHA,
            `${entry.url} reports ${entry.commit}, expected ${expected} (unexpected commit; previous ${allowedPreviousSha})`
          );
        }
      }
    }

    const transient = transientRoundError(results);
    if (transient) {
      const action = await retryOrFail(round, {
        reason: PUBLICATION_FAILURE_REASONS.HEALTH_PROBE_FAILED,
        failure: `${transient.url} ${transient.error}`,
      });
      if (action === 'exhausted') break;
      if (action !== 'continue') return action;
      continue;
    }

    if (expected) {
      const mismatched = results.filter(
        ({ kind, commit }) => kind === 'build-info' && commit !== expected
      );
      if (mismatched.length > 0) {
        const stale = mismatched[0];
        const action = await retryOrFail(round, {
          reason: PUBLICATION_FAILURE_REASONS.HEALTH_PROPAGATION_TIMEOUT,
          failure: `${stale.url} reports ${stale.commit}, expected ${expected}`,
        });
        if (action === 'exhausted') break;
        if (action !== 'continue') return action;
        continue;
      }
    }

    consecutiveHealthy += 1;
    if (consecutiveHealthy >= config.requiredConfirmations) {
      return {
        healthy: true,
        attempts: probes.length,
        confirmations: consecutiveHealthy,
        lastObserved: { ...lastObserved },
        probes,
      };
    }

    if (round + 1 >= config.attemptLimit) break;
    if (now() >= gateDeadlineAt) return failDeadline(now() >= deadlineAt);
    if (now() + config.confirmIntervalMs > gateDeadlineAt) {
      const budgetHit = now() + config.confirmIntervalMs > deadlineAt;
      return fail(
        expected
          ? PUBLICATION_FAILURE_REASONS.HEALTH_PROPAGATION_TIMEOUT
          : PUBLICATION_FAILURE_REASONS.HEALTH_PROBE_FAILED,
        budgetHit
          ? `time budget exhausted after ${probes.length} attempts (${consecutiveHealthy}/${config.requiredConfirmations} confirmations)`
          : `health window exhausted after ${probes.length} attempts (${consecutiveHealthy}/${config.requiredConfirmations} confirmations)`
      );
    }
    await sleep(config.confirmIntervalMs);
  }

  const reason =
    lastRetryable?.reason ??
    (expected
      ? PUBLICATION_FAILURE_REASONS.HEALTH_PROPAGATION_TIMEOUT
      : PUBLICATION_FAILURE_REASONS.HEALTH_PROBE_FAILED);
  const failure = lastRetryable?.failure
    ? `${lastRetryable.failure} (exhausted ${probes.length} attempts)`
    : `health rounds exhausted after ${probes.length} attempts`;
  return fail(reason, failure);
}

/**
 * The splits an attempt with `versionId` may have left active: staged at 0%
 * beside the serving split, or switched to 100%.
 */
export function attemptSplits(record) {
  const serving = (record.rollback?.versions ?? []).map(
    ({ version_id, percentage }) => ({ version_id, percentage })
  );
  return [
    [...serving, { version_id: record.versionId, percentage: 0 }],
    [{ version_id: record.versionId, percentage: 100 }],
  ];
}

/**
 * Restores the recorded rollback deployment, but only over a split this
 * attempt wrote; another writer's deployment raises
 * ConcurrentDeploymentError and nothing is written.
 */
export async function restoreRollback({
  script,
  token,
  record,
  request,
  sleep,
}) {
  assert.ok(
    Array.isArray(record.rollback?.versions) &&
      record.rollback.versions.length > 0,
    'No recorded rollback deployment'
  );
  return guardedDeploy({
    script,
    token,
    request,
    versions: record.rollback.versions,
    owned: attemptSplits(record),
    why: 'Rolling back',
    sleep,
  });
}

/**
 * Runs the health gate on a version this attempt switched traffic to. On
 * failure it restores the recorded rollback deployment with the upload
 * step's own credential, re-probes the restored state, records both outcomes
 * and throws. A rollback that cannot be confirmed marks the receipt
 * uncertain. Never call it for an attempt that did not write a version.
 */
export async function gateOrRollBack({
  app,
  sha,
  record,
  save,
  script,
  token,
  request,
  healthFetcher = fetch,
  sleep = wait,
  options = {},
  beforeRollback,
}) {
  assert.equal(
    record.state,
    'switched',
    'Health gate needs a version this attempt switched traffic to'
  );
  assert.ok(record.versionId, 'Health gate needs the uploaded version');
  const gate = await healthGate({
    app,
    expected: sha,
    previousSha: record.servingSha ?? null,
    fetcher: healthFetcher,
    sleep,
    ...options,
  });
  record.health = gate;
  if (gate.healthy) {
    record.state = 'healthy';
    save();
    return record;
  }
  record.state = 'rolling-back';
  save();
  try {
    await restoreRollback({
      script,
      token,
      record,
      request: async (url, credential, body) => {
        if (body !== undefined) await beforeRollback?.();
        return request(url, credential, body);
      },
      sleep,
    });
  } catch (error) {
    if (error instanceof ConcurrentDeploymentError) {
      record.state = 'concurrent-change';
      record.concurrent = { active: error.active };
      const failure = new ProductionPublicationError(
        `Production health gate failed (${gate.failure}); another writer changed the deployment, so nothing was rolled back`,
        {
          reason: PUBLICATION_FAILURE_REASONS.HEALTH_CONCURRENT_CHANGE,
          phase: 'health',
          healthReason: gate.reason,
          attempts: gate.attempts,
          expected: sha,
          observed: gate.lastObserved,
          rollbackState: 'concurrent-change',
        }
      );
      record.uploadFailure = failure.uploadFailure;
      save();
      throw failure;
    }
    record.state = 'uncertain';
    record.rollbackResult = {
      state: 'failed',
      error: error instanceof Error ? error.message : 'unknown rollback error',
    };
    const failure = new ProductionPublicationError(
      `Production health gate failed (${gate.failure}) and rollback to deployment ${record.rollback?.id} FAILED; receipt marked uncertain, owner must restore it`,
      {
        reason: PUBLICATION_FAILURE_REASONS.HEALTH_ROLLBACK_FAILED,
        phase: 'health',
        healthReason: gate.reason,
        attempts: gate.attempts,
        expected: sha,
        observed: gate.lastObserved,
        rollbackState: 'failed',
      }
    );
    record.uploadFailure = failure.uploadFailure;
    save();
    throw failure;
  }
  record.rollbackResult = {
    state: 'restored',
    deploymentId: record.rollback.id,
    inactiveCandidateId: record.versionId,
  };
  save();
  // Re-probe the restored version within the remaining upload step time.
  const rollbackConfirmations = Math.min(
    options.consecutiveConfirmations ??
      options.rounds ??
      HEALTH_DEFAULTS.consecutiveConfirmations,
    3
  );
  record.rollbackHealth = await healthGate({
    app,
    expected: null,
    fetcher: healthFetcher,
    sleep,
    ...options,
    // The rollback's re-probe is bounded by its own compact window and attempts.
    deadlineAt: Number.POSITIVE_INFINITY,
    windowMs: Math.min(options.windowMs ?? 3 * 60_000, 3 * 60_000),
    maxIntervalMs: Math.min(options.maxIntervalMs ?? 15_000, 15_000),
    consecutiveConfirmations: rollbackConfirmations,
    rounds: undefined,
    maxAttempts: Math.max(
      rollbackConfirmations,
      Math.min(options.maxAttempts ?? 6, 6)
    ),
  });
  record.state = 'rolled-back';
  const failure = new ProductionPublicationError(
    `Production health gate failed (${gate.failure}); rolled back to deployment ${record.rollback.id}${record.rollbackHealth.healthy ? '' : ` and the restored state is also unhealthy (${record.rollbackHealth.failure})`}`,
    {
      reason: gate.reason ?? PUBLICATION_FAILURE_REASONS.HEALTH_PROBE_FAILED,
      phase: 'health',
      attempts: gate.attempts,
      expected: sha,
      observed: gate.lastObserved,
      rollbackState: 'restored',
    }
  );
  record.uploadFailure = failure.uploadFailure;
  save();
  throw failure;
}
