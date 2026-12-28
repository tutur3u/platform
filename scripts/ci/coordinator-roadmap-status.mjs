import { pathToFileURL } from 'node:url';

function requireValid(value) {
  if (!value) throw new Error('Roadmap status unavailable');
}

function single(rows, key, value) {
  requireValid(Array.isArray(rows));
  const matches = rows.filter((row) => row[key] === value);
  requireValid(matches.length === 1);
  return matches[0];
}

function sha(value) {
  requireValid(typeof value === 'string' && /^[a-f0-9]{40}$/u.test(value));
  return value;
}

function flag(value) {
  requireValid(typeof value === 'boolean');
  return value;
}

function count(value, min = 0) {
  requireValid(Number.isSafeInteger(value) && value >= min);
  return value;
}

// Keep the production request separate because it can settle expired entries.
export async function readRoadmap(env, request = fetch) {
  const token = env.DEPLOY_COORDINATOR_OPERATOR_TOKEN;
  requireValid(
    env.GITHUB_REPOSITORY === 'tutur3u/platform' &&
      env.GITHUB_EVENT_NAME === 'workflow_dispatch' &&
      env.GITHUB_REF === 'refs/heads/main' &&
      env.GITHUB_REF_PROTECTED === 'true' &&
      env.GITHUB_RUN_ATTEMPT === '1' &&
      token?.trim() &&
      env.GITHUB_ACTOR
  );

  async function read(path) {
    const response = await request('https://deploy.tuturuuu.com' + path, {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
      headers: {
        Authorization: 'Bearer ' + token,
        'X-Deploy-Actor': env.GITHUB_ACTOR,
      },
    });
    requireValid(response.status === 200);
    return response.json();
  }

  requireValid(['queue', 'production'].includes(env.ROADMAP_VIEW));
  const summary =
    env.ROADMAP_VIEW === 'queue'
      ? queueStatus(await read('/v1/main-follow/status'))
      : productionStatus(
          await read('/v1/projects/roadmap/environments/production/status')
        );
  const output = JSON.stringify(summary);
  requireValid(!output.includes(token));
  return output;
}

function queueStatus(train) {
  const row = single(train.apps, 'app', 'roadmap');
  requireValid(train.apps.every((app) => app === row || app.inFlight === null));
  const outcome = row.lastOutcome;
  const queued = row.queued;
  requireValid(
    outcome?.outcome === 'failed' &&
      outcome.reason === 'ENV_DEPLOY_FAILED' &&
      queued?.lastError === 'ENV_DEPLOY_FAILED' &&
      queued.sha === outcome.sha &&
      Number.isSafeInteger(queued.attempts)
  );
  const source = sha(outcome.sha);
  const finishedAt = count(outcome.finishedAt, 1);
  const enqueuedAt = count(queued.enqueuedAt, 1);
  const attempts = count(queued.attempts);
  return {
    enabled: flag(train.enabled),
    stopped: flag(train.meta.stopped),
    roadmap: {
      liveSha: sha(row.liveSha),
      held: flag(row.held),
      blockedByEnv: flag(row.blockedByEnv),
      liveDiverged: flag(row.liveDiverged),
      inFlight: row.inFlight === null ? null : sha(row.inFlight.sha),
      queued: {
        sha: source,
        enqueuedAt,
        attempts,
        nextAttemptAt: count(queued.nextAttemptAt),
      },
      lastOutcome: {
        sha: source,
        outcome: 'failed',
        reason: 'ENV_DEPLOY_FAILED',
        runId: count(outcome.runId, 1),
        finishedAt,
      },
      failedKey: `roadmap:${source}:failed:${finishedAt}`,
      retryKey: `roadmap:${source}:retry:${enqueuedAt}:${attempts}`,
    },
  };
}

function productionStatus(project) {
  const lane = single(project.lanes, 'lane', 'default');
  requireValid(
    project.lanes.length === 1 &&
      Array.isArray(lane.queued) &&
      lane.queued.length <= lane.queuedCount &&
      ['failed', 'unknown'].includes(lane.lastFailure.status)
  );
  return {
    notice: 'Expired entries may have been settled by this read.',
    lane: {
      lane: 'default',
      stopped: flag(project.stopped),
      held: flag(lane.held),
      currentSha: sha(lane.currentSha),
      inFlight: lane.inFlight === null ? null : sha(lane.inFlight.sha),
      queuedCount: count(lane.queuedCount),
      queued: lane.queued.map((entry) => sha(entry.sha)),
      lastFailure: {
        sha: sha(lane.lastFailure.sha),
        status: lane.lastFailure.status,
      },
    },
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const output = await readRoadmap(process.env);
    console.log(output);
    const { roadmap, lane } = JSON.parse(output);
    if (
      roadmap?.inFlight ||
      lane?.queuedCount ||
      lane?.inFlight ||
      lane?.lastFailure.status === 'unknown'
    )
      process.exitCode = 1;
  } catch {
    console.error('Roadmap status unavailable or incomplete');
    process.exitCode = 1;
  }
}
