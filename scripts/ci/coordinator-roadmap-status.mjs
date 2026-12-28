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

// /state can settle expired claims. Both status routes only read the stores.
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

  const train = await read('/v1/main-follow/status');
  const project = await read(
    '/v1/projects/roadmap/environments/production/status'
  );
  const row = single(train.apps, 'app', 'roadmap');
  const lane = single(project.lanes, 'lane', 'default');
  const outcome = row.lastOutcome;
  const queued = row.queued;
  requireValid(
    outcome?.outcome === 'failed' &&
      outcome.reason === 'ENV_DEPLOY_FAILED' &&
      queued?.lastError === 'ENV_DEPLOY_FAILED' &&
      queued.sha === outcome.sha &&
      Array.isArray(lane.queued) &&
      lane.queued.length <= lane.queuedCount
  );
  const source = sha(outcome.sha);
  const finishedAt = count(outcome.finishedAt, 1);
  const enqueuedAt = count(queued.enqueuedAt, 1);
  const attempts = count(queued.attempts);
  const summary = {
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
    lane: {
      lane: 'default',
      stopped: flag(project.stopped),
      held: flag(lane.held),
      currentSha: sha(lane.currentSha),
      inFlight: lane.inFlight === null ? null : sha(lane.inFlight.sha),
      queuedCount: count(lane.queuedCount),
      queued: lane.queued.map((entry) => sha(entry.sha)),
      lastFailure: sha(lane.lastFailure.sha),
    },
  };
  const output = JSON.stringify(summary);
  requireValid(!output.includes(token));
  return output;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    console.log(await readRoadmap(process.env));
  } catch {
    console.error('Roadmap status unavailable or incomplete');
    process.exitCode = 1;
  }
}
