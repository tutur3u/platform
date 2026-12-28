import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const repo = 'tutur3u/platform';
const publishers = [
  'serving-workers-production.yaml',
  'satellite-workers-production.yaml',
  'wave1-native-production.yaml',
];

function request(path) {
  return JSON.parse(
    execFileSync('gh', ['api', path], {
      encoding: 'utf8',
      timeout: 15000,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
  );
}

export function interlock(env, read = request) {
  assert.equal(env.GITHUB_REPOSITORY, repo);
  assert.equal(env.GITHUB_REF, 'refs/heads/main');
  assert.equal(env.GITHUB_RUN_ATTEMPT, '1', 'Use a new dispatch to recover');
  const runs = (file, query) => {
    const data = read(
      `repos/${repo}/actions/workflows/${file}/runs?${query}&per_page=1`
    );
    assert.ok(Number.isSafeInteger(data?.total_count) && data.total_count >= 0);
    assert.ok(Array.isArray(data.workflow_runs));
    assert.equal(data.workflow_runs.length, Math.min(data.total_count, 1));
    return data.workflow_runs[0];
  };
  const last = runs('main-follow-driver.yaml', 'branch=main&status=completed');
  const id = env.RECOVER_RUN || '';
  const reason = (env.RECOVER_REASON || '').trim();
  if (last) {
    assert.equal(last.status, 'completed');
    assert.equal(last.head_branch, 'main');
    assert.ok(Number.isSafeInteger(last.id) && last.id > 0);
  }
  if (last && last.conclusion !== 'success') {
    assert.ok(
      env.GITHUB_EVENT_NAME === 'workflow_dispatch' &&
        id === String(last.id) &&
        /^[^\r\n]{3,160}$/u.test(reason),
      'Reconcile and acknowledge driver run ' + last.id
    );
  } else {
    assert.ok(!id && !reason, 'Stale recovery input');
  }
  for (const file of publishers) {
    for (const status of [
      'queued',
      'in_progress',
      'waiting',
      'pending',
      'requested',
    ]) {
      const active = runs(file, 'status=' + status);
      assert.ok(!active, 'Publisher active: ' + file + ' ' + active?.id);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  interlock(process.env);
