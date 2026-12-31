// Job 1 (plan-and-enqueue) and Job 0 (schedule fast-exit) for
// .github/workflows/main-follow-driver.yaml.
// Runs WITHOUT any environment secrets (contents:read, actions:read, id-token:write).
import { execFileSync } from 'node:child_process';
import { appendFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import {
  computePerAppAffectedPlan,
  MAIN_FOLLOW_ADMITTED_APPS,
} from './main-follow-affected.mjs';
import {
  checkFailureWindow,
  retryAllowed,
  acknowledgedRows,
  finalRows,
} from './main-follow-failure.mjs';
import { CATALOG_BY_APP } from './main-follow-catalog.mjs';
import { checkAutomaticPublicationHold } from './main-follow-policy-hold.mjs';

import {
  assertNoFailure,
  checkedApps,
  executedGate,
  lateApps,
  readMigrationMarker,
  longestWaiting,
  operationalHold,
  queueAllows,
  readTrain,
  releaseRounds,
  trainCandidates,
  unsettledFailure,
  verifyMigrations,
} from './main-follow-hourly.mjs';
import { latestRun } from './independent-release-ci.mjs';
import { testEvidence } from './queue-test-proof.mjs';
import { repeatRead, repeatReadAsync } from './main-follow-interlock.mjs';

const REPOSITORY = 'tutur3u/platform';
const SHA = /^[0-9a-f]{40}$/u;
const RUN_ID = /^[1-9][0-9]{0,19}$/u;
export const MAIN_FOLLOW_AUDIENCE = 'tuturuuu-main-follow';

export const REQUIRED_GATE_WORKFLOWS = Object.freeze([
  'turbo-unit-tests.yaml',
  'security-checks.yaml',
  'type-check.yaml',
  'oxc-check.yaml',
]);

const FINAL_STOP_ERRORS = new Set([
  'MAIN_FOLLOW_OFF',
  'COORDINATOR_OFF',
  'STOPPED',
]);

const INFRA_CONCLUSIONS = new Set(['timed_out', 'stale', 'startup_failure']);
const LOOKBACK_LIMIT = 30;

export function defaultGh(args) {
  return repeatRead(() =>
    JSON.parse(
      execFileSync('gh', args, {
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
        timeout: 20_000,
        stdio: ['ignore', 'pipe', 'ignore'],
        env: {
          PATH: process.env.PATH,
          GH_TOKEN: process.env.GH_TOKEN || process.env.GITHUB_TOKEN,
        },
      })
    )
  );
}

// Repeats reads that got no answer, 429 or a server error. The last answer
// goes back to the caller, which names the failure. Writes are sent once.
export function repeatingFetch(fetchImpl, sleep) {
  return async (url, init = {}) => {
    if ((init.method ?? 'GET') !== 'GET') return fetchImpl(url, init);
    let answer;
    try {
      return await repeatReadAsync(async () => {
        answer = undefined;
        answer = await fetchImpl(url, {
          ...init,
          signal: AbortSignal.timeout(15_000),
        });
        if (answer.status !== 429 && answer.status < 500) {
          // Half an answer is no answer.
          if (answer.ok) await answer.clone().json();
          return answer;
        }
        // A coordinator that is switched off has given its answer.
        const body = await answer
          .clone()
          .json()
          .catch(() => null);
        if (FINAL_STOP_ERRORS.has(body?.error)) return answer;
        throw new Error('HTTP ' + answer.status);
      }, sleep);
    } catch (error) {
      if (answer) return answer;
      throw error;
    }
  };
}

export function defaultGit(rootDir) {
  return (args) =>
    execFileSync('git', ['-C', rootDir, ...args], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      timeout: 30_000,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
}

function isMainPushSuccess(run, sha) {
  return Boolean(
    run &&
    run.head_sha === sha &&
    run.head_branch === 'main' &&
    run.event === 'push' &&
    run.repository?.full_name === REPOSITORY &&
    run.head_repository?.full_name === REPOSITORY &&
    RUN_ID.test(String(run.id)) &&
    RUN_ID.test(String(run.run_attempt)) &&
    run.status === 'completed' &&
    run.conclusion === 'success'
  );
}

export function checkExactShaGates({ sha, gh = defaultGh }) {
  if (!SHA.test(sha ?? '')) {
    return {
      green: false,
      missing: [...REQUIRED_GATE_WORKFLOWS],
      evidence: {},
    };
  }
  const read = (path) => gh(['api', `repos/${REPOSITORY}/${path}`]);
  const missing = [];
  const evidence = {};
  for (const workflow of REQUIRED_GATE_WORKFLOWS) {
    const payload = read(
      `actions/workflows/${workflow}/runs?head_sha=${sha}&per_page=100`
    );
    const runs = Array.isArray(payload?.workflow_runs)
      ? payload.workflow_runs
      : [];
    const match = latestRun({ workflow_runs: runs }, sha);
    if (!isMainPushSuccess(match, sha)) {
      missing.push(workflow);
      continue;
    }
    const own = read(
      `actions/runs/${match.id}/attempts/${match.run_attempt}/jobs?per_page=100`
    );
    if (!executedGate(workflow, testEvidence(match, own, read).payload)) {
      missing.push(workflow);
      continue;
    }
    evidence[workflow] = { id: match.id, attempt: match.run_attempt };
  }
  return { green: missing.length === 0, missing, evidence };
}

/**
 * N1 + M8 + S0b: Bounded look-back (<=30 main commits). Picks the newest main
 * SHA where Test completed=success (cancelled strictly != green) AND Security
 * Checks + Type Check also completed=success on that exact SHA. Re-checks up to
 * 3 x 20s if the newest candidate is still settling.
 */
export async function findNewestGreenMainSha({
  targetSha,
  explicitDispatch = false,
  gh = defaultGh,
  git = defaultGit(process.cwd()),
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  recheckAttempts = 1,
  recheckDelayMs = 60_000,
  accept = async () => true,
} = {}) {
  const candidates = (() => {
    try {
      return git([
        'rev-list',
        '--first-parent',
        '-n',
        String(LOOKBACK_LIMIT),
        'HEAD',
      ])
        .split(/\r?\n/u)
        .filter((line) => SHA.test(line));
    } catch {
      return SHA.test(targetSha ?? '') ? [targetSha] : [];
    }
  })();
  if (
    explicitDispatch &&
    SHA.test(targetSha ?? '') &&
    !candidates.includes(targetSha)
  ) {
    candidates.unshift(targetSha);
  }
  const bounded = candidates.slice(0, LOOKBACK_LIMIT);

  for (let attempt = 1; attempt <= recheckAttempts; attempt += 1) {
    const greenSets = REQUIRED_GATE_WORKFLOWS.map((workflow) => {
      const payload = gh([
        'api',
        `repos/${REPOSITORY}/actions/workflows/${workflow}/runs?branch=main&event=push&status=completed&per_page=${LOOKBACK_LIMIT}`,
      ]);
      // Unreadable checks are not the same as no green commit.
      if (!Array.isArray(payload?.workflow_runs))
        throw new Error('Unreadable checks of ' + workflow);
      return new Set(
        payload.workflow_runs
          .filter((r) => isMainPushSuccess(r, r.head_sha))
          .map((r) => r.head_sha)
      );
    });

    for (const sha of bounded) {
      if (!greenSets.every((set) => set.has(sha))) continue;
      if (!(await accept(sha))) continue;
      const verified = checkExactShaGates({ sha, gh });
      if (verified.green) {
        if (
          !SHA.test(targetSha ?? '') ||
          sha === targetSha ||
          attempt === recheckAttempts
        ) {
          return sha;
        }
        break;
      }
    }
    if (attempt < recheckAttempts) await sleep(recheckDelayMs);
  }
  return null;
}

/**
 * H5: Unambiguously matches a dispatched run on shared workflows by requiring
 * head_branch === `release/<app>/<sha12>` + event === `workflow_dispatch` +
 * head_sha === sha + created_at >= dispatchedAt - 120s (2m clock skew).
 * The driver starts publishers with the workflow token, so a person's run on
 * the same release tag is never its own.
 */
export function matchInFlightWorkflowRun(runs, { app, sha, dispatchedAt }) {
  if (!Array.isArray(runs) || !SHA.test(sha ?? '')) return null;
  const expectedTagBranch = `release/${app}/${sha.slice(0, 12)}`;
  const minCreated = dispatchedAt - 120_000;
  return (
    runs
      .filter(
        (run) =>
          run &&
          run.event === 'workflow_dispatch' &&
          run.head_sha === sha &&
          run.head_branch === expectedTagBranch &&
          run.actor?.login === 'github-actions[bot]' &&
          run.repository?.full_name === REPOSITORY &&
          typeof run.id === 'number' &&
          typeof run.created_at === 'string' &&
          Date.parse(run.created_at) >= minCreated
      )
      .sort(
        (a, b) =>
          Date.parse(b.created_at) - Date.parse(a.created_at) || b.id - a.id
      )
      .at(0) ?? null
  );
}

// Compare errors return 'unknown' so transient API failures skip the item
// instead of raising a spurious LIVE_DIVERGED blocker.
export function compareViaGitHub(base, head, gh) {
  if (!base) return 'none';
  if (base === head) return 'identical';
  try {
    const data = gh([
      'api',
      `repos/${REPOSITORY}/compare/${base}...${head}?per_page=1&page=2`,
    ]);
    if (!data || typeof data !== 'object' || 'message' in data)
      return 'unknown';
    if (
      data.status === 'identical' &&
      data.ahead_by === 0 &&
      data.behind_by === 0 &&
      data.merge_base_commit?.sha === base
    )
      return 'identical';
    if (
      data.status === 'ahead' &&
      data.ahead_by > 0 &&
      data.behind_by === 0 &&
      data.merge_base_commit?.sha === base
    )
      return 'ahead';
    if (
      data.status === 'behind' &&
      data.ahead_by === 0 &&
      data.behind_by > 0 &&
      data.merge_base_commit?.sha === head
    )
      return 'behind';
    if (data.status === 'diverged') return 'diverged';
    return 'unknown';
  } catch {
    return 'unknown';
  }
}

async function fetchOidcToken(env, fetchImpl) {
  const url = env.ACTIONS_ID_TOKEN_REQUEST_URL;
  const bearer = env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  if (!url || !bearer) return null;
  const sep = url.includes('?') ? '&' : '?';
  const res = await fetchImpl(`${url}${sep}audience=${MAIN_FOLLOW_AUDIENCE}`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${bearer}` },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) return null;
  const data = await res.json().catch(() => null);
  return typeof data?.value === 'string' ? data.value : null;
}

async function coordCall(fetchImpl, origin, token, path, body) {
  const res = await fetchImpl(`${origin}/v1/main-follow${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body !== undefined && { 'Content-Type': 'application/json' }),
    },
    ...(body !== undefined && { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(15_000),
  });
  const parsed = await res.json().catch(() => null);
  return { ok: res.ok, status: res.status, body: parsed };
}

function writeOutput(env, key, value) {
  if (env.GITHUB_OUTPUT) {
    appendFileSync(env.GITHUB_OUTPUT, `${key}=${value}\n`);
  }
}

export async function runScheduleFastExit({
  env = process.env,
  fetch: fetchImpl = globalThis.fetch,
  log = console.log,
} = {}) {
  const origin = (env.DEPLOY_COORDINATOR_ORIGIN ?? '').replace(/\/+$/u, '');
  if (!/^https:\/\/[^/]+$/u.test(origin)) {
    writeOutput(env, 'due', 'false');
    return { due: false, status: 'unconfigured' };
  }
  const token = await fetchOidcToken(env, fetchImpl);
  if (!token) {
    writeOutput(env, 'due', 'false');
    return { due: false, status: 'no_oidc' };
  }
  const res = await coordCall(fetchImpl, origin, token, '/state');
  if (!res.ok) {
    const code = res.body?.error ?? `HTTP_${res.status}`;
    log(`Schedule check answered ${res.status} ${code}`);
    writeOutput(env, 'due', 'false');
    return {
      due: false,
      status: FINAL_STOP_ERRORS.has(code) ? 'off' : 'error',
    };
  }
  const due = Boolean(
    !res.body?.meta?.stopped &&
    (res.body?.hasDueWork ||
      (SHA.test(env.GITHUB_SHA ?? '') &&
        res.body?.apps?.some((app) => app.liveSha !== env.GITHUB_SHA)))
  );
  writeOutput(env, 'due', String(due));
  log(`Schedule check: due=${due}`);
  return { due, status: 'ok' };
}

export async function runPlanAndEnqueue({
  diffRange,
  train,
  migrationMarker,
  env = process.env,
  fetch: singleFetch = globalThis.fetch,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  gh = defaultGh,
  git = defaultGit(process.cwd()),
  rootDir = process.cwd(),
  checkHold = checkAutomaticPublicationHold,
  log = console.log,
} = {}) {
  const fetchImpl = repeatingFetch(singleFetch, sleep);
  const origin = (env.DEPLOY_COORDINATOR_ORIGIN ?? '').replace(/\/+$/u, '');
  if (!/^https:\/\/[^/]+$/u.test(origin)) {
    log('DEPLOY_COORDINATOR_ORIGIN is not an HTTPS origin.');
    writeOutput(env, 'has_work', 'false');
    return { status: 'unconfigured', hasWork: false };
  }

  const token = await fetchOidcToken(env, fetchImpl);
  if (!token) {
    log('OIDC token unavailable (id-token: write).');
    writeOutput(env, 'has_work', 'false');
    return { status: 'no_oidc', hasWork: false };
  }

  // 1. Hydrate authoritative <app>:production currentSha (N2) & check kill switch.
  const stateRes = await coordCall(
    fetchImpl,
    origin,
    token,
    '/state?hydrate=true'
  );
  if (!stateRes.ok) {
    const code = stateRes.body?.error ?? `HTTP_${stateRes.status}`;
    log(`Main-follow state answered ${stateRes.status} ${code}`);
    writeOutput(env, 'has_work', 'false');
    if (train) throw new Error('Coordinator state unavailable ' + code);
    if (FINAL_STOP_ERRORS.has(code)) {
      return { status: 'off', hasWork: false };
    }
    return { status: 'error', hasWork: false };
  }

  const state = stateRes.body;
  let appStates = train
    ? checkedApps(stateRes)
    : Array.isArray(state?.apps)
      ? state.apps
      : [];

  // 2. Reconcile in-flight runs via tag-ref matching (H5). Note N2: /report
  //    decides slot release & retry/backoff ONLY; never mutates liveSha.
  let reportedAny = false;
  for (const entry of appStates) {
    if (!entry.inFlight) continue;
    const { workflow, sha, dispatchedAt, dispatchId } = entry.inFlight;
    try {
      const payload = gh([
        'api',
        `repos/${REPOSITORY}/actions/workflows/${encodeURIComponent(workflow)}/runs?head_sha=${sha}&event=workflow_dispatch&per_page=20`,
      ]);
      const match = matchInFlightWorkflowRun(payload?.workflow_runs, {
        app: entry.app,
        sha,
        dispatchedAt,
      });
      if (!match) continue;
      let outcome = 'running';
      let reason = null;
      if (match.status === 'completed') {
        if (match.conclusion === 'success') outcome = 'succeeded';
        else if (match.conclusion === 'cancelled') {
          outcome = 'cancelled';
          reason = 'RUN_CANCELLED';
        } else if (INFRA_CONCLUSIONS.has(match.conclusion)) {
          outcome = 'infra_failed';
          reason = `RUN_${String(match.conclusion).toUpperCase()}`;
        } else {
          outcome = 'failed';
          reason = `RUN_${String(match.conclusion ?? 'FAILED').toUpperCase()}`;
        }
      }
      const reportRes = await coordCall(fetchImpl, origin, token, '/report', {
        app: entry.app,
        dispatchId,
        outcome,
        runId: match.id,
        reason,
      });
      if (train && (!reportRes.ok || reportRes.body?.applied !== true))
        throw new Error('Unresolved publisher report for ' + entry.app);
      if (reportRes.ok && reportRes.body?.applied !== false) {
        reportedAny = true;
      }
    } catch (error) {
      if (train) throw error;
      log(
        `Reconcile lookup failed for ${entry.app}: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  // Refresh 0-budget state after any applied /report so Step 4 computes
  // ancestry against the updated inFlight/queued/lastFailedSha snapshot.
  if (reportedAny) {
    const refreshed = await coordCall(fetchImpl, origin, token, '/state');
    if (train) appStates = checkedApps(refreshed);
    else if (refreshed.ok && Array.isArray(refreshed.body?.apps)) {
      appStates = refreshed.body.apps;
    }
  }

  let eligible;
  if (train) {
    if (SHA.test(env.GITHUB_SHA ?? '')) {
      // This only reports, so it never keeps a release from going out.
      try {
        const late = lateApps({
          states: appStates,
          sha: env.GITHUB_SHA,
          git,
          rootDir,
        });
        if (late.length)
          log(`::warning::More than two days behind main: ${late.join(', ')}`);
      } catch (error) {
        log(
          `::warning::The list of apps behind main is not available: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    }
    checkFailureWindow(appStates);
    // A failure pauses its own app. The others go on, and a start by hand for
    // the paused app itself is refused.
    const paused = new Set();
    for (const row of acknowledgedRows(appStates, env, train)) {
      const failure = unsettledFailure(row, env.MAIN_FOLLOW_RESOLVED);
      if (!failure) continue;
      if (train.app === row.app) throw new Error(failure);
      paused.add(row.app);
      log(`::warning::${row.app} is paused. ${failure}`);
    }
    if (appStates.some((entry) => entry.inFlight)) {
      log('Wait for active publisher');
      return { status: 'ok', hasWork: false };
    }
    // A recovery that skips its app would end green and settle the failure.
    if (
      env.RECOVER_RUN &&
      appStates.some((row) => row.app === train.app && row.held)
    )
      throw new Error(`Release the hold on ${train.app} before its recovery`);
    // An app that cannot go now keeps its queued commit. The others go on,
    // because the claim names its app.
    eligible = [];
    for (const app of MAIN_FOLLOW_ADMITTED_APPS) {
      if (train.app && train.app !== app) continue;
      if (paused.has(app)) continue;
      const policy = checkHold(app, {
        sharedWorkflow: CATALOG_BY_APP[app]?.workflow,
      });
      const reason = operationalHold(train, app);
      if (reason || policy?.held !== false) {
        log(`${app}: ${reason || policy?.reason || 'policy unavailable'}`);
        continue;
      }
      const unreadable = (message) => {
        if (train.app) throw new Error(message);
        log('::warning::' + message);
      };
      const live = await coordCall(fetchImpl, origin, token, '/live/' + app);
      if (!live.ok) {
        unreadable('Coordinator unavailable for ' + app);
        continue;
      }
      if (
        live.body?.app !== app ||
        typeof live.body.envStopped !== 'boolean' ||
        !(live.body.currentSha === null || SHA.test(live.body.currentSha ?? ''))
      ) {
        unreadable('Malformed live evidence for ' + app);
        continue;
      }
      if (live.body.envStopped || live.body.currentSha === null) {
        log(`Held: no live source or stopped for ${app}`);
        continue;
      }
      const entry = appStates.find((row) => row.app === app);
      if (entry?.liveSha !== live.body.currentSha) {
        unreadable('Coordinator live source changed for ' + app);
        continue;
      }
      eligible.push({ ...entry, app, liveSha: live.body.currentSha });
    }
    if (
      !eligible.length ||
      eligible.every((x) => x.liveSha === env.GITHUB_SHA)
    ) {
      log('No eligible app behind main');
      return { status: 'ok', hasWork: false };
    }
  }

  // 3. Find newest green main SHA (single pass, no tight retry loop).
  const explicitDispatch =
    !train &&
    env.GITHUB_EVENT_NAME === 'workflow_dispatch' &&
    SHA.test(env.MAIN_FOLLOW_INPUT_SHA ?? '');
  const targetSha = explicitDispatch
    ? env.MAIN_FOLLOW_INPUT_SHA
    : env.MAIN_FOLLOW_SHA || env.GITHUB_SHA || '';
  // A commit whose migrations are not in production yet waits. The newest green
  // commit before it goes meanwhile, so no app waits for another app's change.
  let marker;
  let waiting;
  const matchesProduction = async (sha) => {
    marker ??= await (migrationMarker ?? readMigrationMarker)({
      workflowName: 'supabase-production.yaml',
      refName: 'production',
      requireExplicitDeployment: true,
    });
    try {
      await verifyMigrations(sha, git, async () => marker);
      return true;
    } catch (error) {
      if (error?.migrations !== true) throw error;
      waiting ??= { sha, error };
      return false;
    }
  };
  let newestGreen = null;
  let selected;
  // The apps that find no green commit before MAIN_FOLLOW_LIMIT.
  const limited = [];
  if (train) {
    for (const round of releaseRounds(eligible, train.limit, git)) {
      let refused = false;
      const sha = await findNewestGreenMainSha({
        targetSha,
        gh,
        git,
        sleep,
        accept: async (commit) => {
          if (round.allows(commit)) return matchesProduction(commit);
          refused = true;
          return false;
        },
      });
      if (!sha) {
        if (refused) limited.push(...round.states.map(({ app }) => app));
        continue;
      }
      newestGreen ??= sha;
      selected = longestWaiting(
        trainCandidates({
          states: round.states.filter((row) => {
            if (!retryAllowed(row, sha, git)) return false;
            if (queueAllows(row, sha, git)) return true;
            const message = `${row.app} waits: its queued commit ${row.queued.sha} is newer than ${sha}`;
            if (train.app) throw new Error(message);
            log('::warning::' + message);
            return false;
          }),
          sha,
          git,
          rootDir,
          log,
        }),
        sha,
        git
      )[0];
      if (selected) {
        newestGreen = sha;
        break;
      }
    }
  } else {
    newestGreen = await findNewestGreenMainSha({
      targetSha,
      explicitDispatch,
      gh,
      git,
      sleep,
    });
  }
  const noLimitedCommit = `No green commit before MAIN_FOLLOW_LIMIT among the last ${LOOKBACK_LIMIT} on main for ${limited.join(', ')}`;
  if (limited.length) log('::warning::' + noLimitedCommit);
  if (waiting)
    log(`::warning::Commit ${waiting.sha} waits. ${waiting.error.message}`);
  if (train && !newestGreen && waiting) {
    // A quiet green run would drop the failure a recovery has to settle.
    if (waiting.error.pendingMigrations !== true || env.RECOVER_RUN)
      throw waiting.error;
    log('::warning::Nothing released in this run.');
    writeOutput(env, 'has_work', 'false');
    return { status: 'ok', hasWork: false, sha: waiting.sha };
  }
  if (train && !newestGreen && limited.length) {
    if (env.RECOVER_RUN) throw new Error(noLimitedCommit);
    writeOutput(env, 'has_work', 'false');
    return { status: 'ok', hasWork: false };
  }

  if (train && newestGreen) {
    if (selected) {
      log('Migration tree matches ' + marker);
      log(`Selected ${selected.app} ${selected.liveSha} -> ${newestGreen}`);
    }
    if (!selected) {
      return { status: 'ok', hasWork: false, sha: newestGreen };
    }
  }
  if (newestGreen) {
    // 4. Per-app diff against each app's liveSha + dirty carry-forward,
    //    skipping any app held by productionPublicationHold(..., { automatic: true }).
    const affectedApps = selected
      ? [selected.app]
      : computePerAppAffectedPlan({
          rootDir,
          headSha: newestGreen,
          appStates,
          checkHold,
          log,
        });
    const byApp = new Map(appStates.map((a) => [a.app, a]));
    const items = [];
    for (const app of affectedApps) {
      let hold;
      try {
        const sharedWorkflow = Object.hasOwn(CATALOG_BY_APP, app)
          ? CATALOG_BY_APP[app].workflow
          : undefined;
        hold = checkHold(app, { sharedWorkflow });
      } catch (error) {
        hold = {
          held: true,
          reason: `POLICY_UNREADABLE: ${error instanceof Error ? error.message : String(error)}`,
        };
      }
      if (!hold || typeof hold !== 'object' || hold.held !== false) {
        log(
          `Skipping ${app} at enqueue: ${hold?.reason ?? 'POLICY_UNREADABLE'}`
        );
        continue;
      }
      const cur = byApp.get(app);
      const expectedLiveSha = cur?.liveSha ?? null;
      const expectedInFlightSha = cur?.inFlight?.sha ?? null;
      const expectedQueuedSha = cur?.queued?.sha ?? null;
      const vsLive = compareViaGitHub(expectedLiveSha, newestGreen, gh);
      const vsInFlight = compareViaGitHub(expectedInFlightSha, newestGreen, gh);
      const vsQueued = compareViaGitHub(expectedQueuedSha, newestGreen, gh);
      if (
        (train && vsLive !== 'ahead') ||
        vsLive === 'unknown' ||
        vsInFlight === 'unknown' ||
        vsQueued === 'unknown'
      ) {
        log(`Skipping ${app}: compare API returned unknown ancestry.`);
        continue;
      }
      let affectedSinceLastFailure = true;
      if (cur?.lastFailedSha && cur.lastFailedSha !== newestGreen) {
        const sinceFailure = computePerAppAffectedPlan({
          diffRange,
          rootDir,
          headSha: newestGreen,
          appStates: [
            {
              app,
              liveSha: cur.lastFailedSha,
              dirty: false,
            },
          ],
        });
        affectedSinceLastFailure = sinceFailure.includes(app);
      }
      // Keep the failed queue intact until its delay has elapsed. Only the
      // exact named recovery may record an acknowledgment for a later hour.
      if (
        train &&
        cur?.queued?.lastError === 'ENV_DEPLOY_FAILED' &&
        cur.queued.nextAttemptAt > Date.now() &&
        (cur.queued.sha === newestGreen || !affectedSinceLastFailure)
      ) {
        const result = cur.lastOutcome;
        if (
          !result?.deferredBy &&
          acknowledgedRows([cur], env, train)[0] !== cur
        ) {
          const saved = await coordCall(fetchImpl, origin, token, '/enqueue', {
            deferRecovery: true,
            app,
            sha: result.sha,
            driver: result.driverRunId,
            publisher: result.runId,
            finishedAt: result.finishedAt,
            nextAttemptAt: cur.queued.nextAttemptAt,
          });
          if (!saved.ok || saved.body?.applied !== true)
            throw new Error('Recovery acknowledgment refused');
        }
        log('Waiting for the original retry delay for ' + app);
        return { status: 'ok', hasWork: false };
      }
      items.push({
        app,
        affectedSinceLastFailure,
        ancestry: {
          vsLive,
          vsInFlight,
          vsQueued,
          expectedLiveSha,
          expectedInFlightSha,
          expectedQueuedSha,
          // GH-8471: echo the diverged epoch of the /state read this proof
          // used, so only a post-divergence proof can clear the latch.
          expectedLiveDivergedEpoch: Number.isSafeInteger(
            cur?.liveDivergedEpoch
          )
            ? cur.liveDivergedEpoch
            : 0,
        },
      });
    }

    if (items.length > 0) {
      const enqRes = await coordCall(fetchImpl, origin, token, '/enqueue', {
        sha: newestGreen,
        items,
      });
      if (train && !enqRes.ok) throw new Error('Coordinator refused enqueue');
      log(
        `Enqueued ${items.length}/${MAIN_FOLLOW_ADMITTED_APPS.length} apps for ${newestGreen.slice(0, 12)}: status=${enqRes.status}`
      );
    }
    // A quiet green run would count as a success and settle an old failure
    // although nothing was released.
    if (train && !items.length)
      throw new Error(
        `Selected app ${selected.app} was not queued: see the lines above`
      );
  } else {
    await coordCall(fetchImpl, origin, token, '/enqueue', {
      noGreenSha: true,
    });
    throw new Error(`No green commit among the last ${LOOKBACK_LIMIT} on main`);
  }

  // 5. Re-read state (0 budget charge) to decide whether Job 2 has ready work.
  const finalState = await coordCall(fetchImpl, origin, token, '/state');
  if (train) {
    const rows = checkedApps(finalState);
    assertNoFailure(
      finalRows(appStates, rows, env, train, selected, newestGreen).filter(
        (row) => row.app === selected?.app
      ),
      env.MAIN_FOLLOW_RESOLVED
    );
    const queued = rows.find((row) => row.app === selected?.app);
    if (
      rows.some((row) => row.inFlight) ||
      queued?.held ||
      queued?.queued?.sha !== newestGreen
    ) {
      log('The selected release is not queued');
      return { status: 'ok', hasWork: false };
    }
    writeOutput(env, 'selected', selected.app);
    writeOutput(env, 'base', selected.liveSha);
  }
  const hasWork = Boolean(
    finalState.ok &&
    !finalState.body?.meta?.stopped &&
    (finalState.body?.readyCount ?? 0) > 0
  );
  writeOutput(env, 'has_work', String(hasWork));
  writeOutput(env, 'newest_green_sha', newestGreen ?? '');
  return { status: 'ok', hasWork, sha: newestGreen };
}

function invokedDirectly() {
  try {
    return (
      import.meta.url ===
      pathToFileURL(realpathSync(process.argv[1] ?? '')).href
    );
  } catch {
    return false;
  }
}

if (invokedDirectly()) {
  try {
    if (process.argv.includes('--schedule-check')) {
      await runScheduleFastExit();
    } else {
      const result = await runPlanAndEnqueue({ train: readTrain(process.env) });
      if (result.status !== 'ok') process.exitCode = 1;
    }
  } catch (error) {
    process.exitCode = 1;
    console.log(
      `main-follow enqueue error: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}
