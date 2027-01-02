import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const repo = 'tutur3u/platform';
// App publishers, then the website, coordinator, Meet and production database
// runs. The gateway is released by web-opennext.yaml.
export const BUSY_WORKFLOWS = Object.freeze([
  'serving-workers-production.yaml',
  'satellite-workers-production.yaml',
  'wave1-native-production.yaml',
  'tasks-cloudflare.yaml',
  'mastermind-cloudflare.yaml',
  'web-opennext.yaml',
  'web-vinext-families-publish.yaml',
  'deploy-coordinator-cloudflare.yaml',
  'meet-cloudflare.yaml',
  'meet-realtime-cloudflare.yaml',
  'supabase-production.yaml',
]);
// These workflows also run on pull requests or after merges, where they only
// check. Only a dispatch can write.
const writesOnlyByHand = new Set([
  'tasks-cloudflare.yaml',
  'mastermind-cloudflare.yaml',
  'deploy-coordinator-cloudflare.yaml',
  'meet-cloudflare.yaml',
  'meet-realtime-cloudflare.yaml',
  'supabase-production.yaml',
]);
// No normal release or database run takes this long. Waiting quietly for one
// that never ends would stop every release without anybody noticing.
export const STUCK_AFTER_HOURS = 4;

// One failed read must not stop the releases, so a read is tried three times
// over three minutes before the run fails.
export const READ_WAITS_MS = Object.freeze([60_000, 120_000]);
const pause = (ms) =>
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function waitAfter(error, attempt) {
  if (attempt >= READ_WAITS_MS.length) throw error;
  const ms = READ_WAITS_MS[attempt];
  console.log(`::warning::A read failed. Next try in ${ms / 1000} seconds.`);
  return ms;
}

// Only for reads: a repeated write could act twice.
export function repeatRead(read, sleep = pause) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return read();
    } catch (error) {
      sleep(waitAfter(error, attempt));
    }
  }
}

export async function repeatReadAsync(
  read,
  sleep = (ms) => new Promise((done) => setTimeout(done, ms))
) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await read();
    } catch (error) {
      await sleep(waitAfter(error, attempt));
    }
  }
}

function request(path) {
  return repeatRead(() =>
    JSON.parse(
      execFileSync('gh', ['api', path], {
        encoding: 'utf8',
        timeout: 15000,
        stdio: ['ignore', 'pipe', 'ignore'],
      })
    )
  );
}

// How many finished driver runs are searched for one that started a release.
export const HISTORY_LIMIT = 100;
const TAG_JOB = 'tag-and-dispatch';
const CLAIM_STEP = 'Claim and validate catalog dispatches (no deploy key)';

// True only if GitHub's record shows for every attempt of this run that it never
// came as far as claiming an app, or that the job ended well. That job succeeds
// after a failed publisher only if the coordinator confirmed the failure, so
// the app is paused or retried on its own. Anything else counts as open.
function leftNothingOpen(run, read) {
  const data = read(
    `repos/${repo}/actions/runs/${run.id}/jobs?filter=all&per_page=100`
  );
  assert.ok(Array.isArray(data?.jobs), 'Unreadable jobs of run ' + run.id);
  assert.equal(data.jobs.length, data.total_count);
  const jobs = data.jobs.filter((job) => job.name === TAG_JOB);
  return (
    jobs.length > 0 &&
    jobs.every((job) => {
      if (job.status !== 'completed') return false;
      if (['skipped', 'success'].includes(job.conclusion)) return true;
      const claims = (job.steps ?? []).filter(
        ({ name }) => name === CLAIM_STEP
      );
      return claims.length === 1 && claims[0].conclusion === 'skipped';
    })
  );
}

// A failed run can leave nothing to settle while an older one does: look back
// to the last success or the last run with an open release.
function needsPerson(history, read) {
  for (const run of history) {
    if (run.conclusion === 'success') return false;
    if (!leftNothingOpen(run, read)) return true;
  }
  return history.length >= HISTORY_LIMIT;
}

// Returns the active workflow that this start has to wait for, or null. A
// recovery still throws: a quiet green run would count as a completed driver
// run and drop the failure it was meant to settle. Once an app is queued, a
// start by hand throws too, because the next hour may not list that app. A run
// that is active for too long always throws.
export function interlock(env, read = request, now = Date.now()) {
  assert.equal(env.GITHUB_REPOSITORY, repo);
  assert.equal(env.GITHUB_REF, 'refs/heads/main');
  assert.equal(env.GITHUB_RUN_ATTEMPT, '1', 'Use a new dispatch to recover');
  const runs = (file, query, limit) => {
    const data = read(
      `repos/${repo}/actions/workflows/${file}/runs?${query}&per_page=${limit}`
    );
    assert.ok(Number.isSafeInteger(data?.total_count) && data.total_count >= 0);
    assert.ok(Array.isArray(data.workflow_runs));
    assert.equal(data.workflow_runs.length, Math.min(data.total_count, limit));
    return data.workflow_runs;
  };
  const finished = runs(
    'main-follow-driver.yaml',
    'branch=main&status=completed',
    HISTORY_LIMIT
  );
  const [last] = finished;
  const id = env.RECOVER_RUN || '';
  const reason = (env.RECOVER_REASON || '').trim();
  for (const run of finished) {
    assert.equal(run.status, 'completed');
    assert.equal(run.head_branch, 'main');
    assert.ok(Number.isSafeInteger(run.id) && run.id > 0);
  }
  const recovering = Boolean(
    last &&
    last.conclusion !== 'success' &&
    (id || reason || needsPerson(finished, read))
  );
  if (recovering) {
    assert.ok(
      env.GITHUB_EVENT_NAME === 'workflow_dispatch' &&
        id === String(last.id) &&
        /^[^\r\n]{3,160}$/u.test(reason),
      'Reconcile and acknowledge driver run ' + last.id
    );
  } else {
    assert.ok(!id && !reason, 'Stale recovery input');
  }
  const mustFail =
    recovering ||
    (env.APP_QUEUED === 'true' && env.GITHUB_EVENT_NAME !== 'schedule');
  let busy = null;
  for (const file of BUSY_WORKFLOWS) {
    const event = writesOnlyByHand.has(file) ? '&event=workflow_dispatch' : '';
    for (const status of [
      'queued',
      'in_progress',
      'waiting',
      'pending',
      'requested',
    ]) {
      for (const active of runs(file, 'status=' + status + event, 100)) {
        const name = `${file} ${Number(active.id)}`;
        assert.ok(!mustFail, 'Publisher active: ' + name);
        const started = Date.parse(active.run_started_at);
        assert.ok(Number.isFinite(started), 'Unreadable start of ' + name);
        assert.ok(
          now - started < STUCK_AFTER_HOURS * 3_600_000,
          `Active for more than ${STUCK_AFTER_HOURS} hours: ${name}`
        );
        busy ??= name;
      }
    }
  }
  return busy;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const busy = interlock(process.env);
  if (busy)
    console.log(`::warning::Nothing released in this run: ${busy} is active.`);
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(process.env.GITHUB_OUTPUT, `busy=${Boolean(busy)}\n`);
}
