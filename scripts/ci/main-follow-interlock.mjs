import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const repo = 'tutur3u/platform';
// App publishers, then the website release and the production database run.
export const BUSY_WORKFLOWS = Object.freeze([
  'serving-workers-production.yaml',
  'satellite-workers-production.yaml',
  'wave1-native-production.yaml',
  'web-opennext.yaml',
  'supabase-production.yaml',
]);
// This workflow also runs after merges, where it only checks. Only a start by
// hand can write.
const writesOnlyByHand = new Set(['supabase-production.yaml']);
// No normal release or database run takes this long. Waiting quietly for one
// that never ends would stop every release without anybody noticing.
export const STUCK_AFTER_HOURS = 4;

function request(path) {
  return JSON.parse(
    execFileSync('gh', ['api', path], {
      encoding: 'utf8',
      timeout: 15000,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
  );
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
  const [last] = runs(
    'main-follow-driver.yaml',
    'branch=main&status=completed',
    1
  );
  const id = env.RECOVER_RUN || '';
  const reason = (env.RECOVER_REASON || '').trim();
  if (last) {
    assert.equal(last.status, 'completed');
    assert.equal(last.head_branch, 'main');
    assert.ok(Number.isSafeInteger(last.id) && last.id > 0);
  }
  const recovering = Boolean(last && last.conclusion !== 'success');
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
