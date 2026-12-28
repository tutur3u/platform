import assert from 'node:assert/strict';
import test from 'node:test';
import { interlock } from './main-follow-interlock.mjs';

const env = {
  GITHUB_REPOSITORY: 'tutur3u/platform',
  GITHUB_REF: 'refs/heads/main',
  GITHUB_RUN_ATTEMPT: '1',
  GITHUB_EVENT_NAME: 'schedule',
};
const recover = {
  ...env,
  GITHUB_EVENT_NAME: 'workflow_dispatch',
  RECOVER_RUN: '17',
  RECOVER_REASON: 'Verified publisher stopped',
};
const history = (conclusion, busy) => (path) => {
  const runs = path.includes('main-follow-driver')
    ? [{ id: 17, status: 'completed', head_branch: 'main', conclusion }]
    : busy && path.includes('status=' + busy)
      ? [{ id: 18 }]
      : [];
  return { workflow_runs: runs, total_count: runs.length };
};
test('failure survives coordinator cleanup and only the exact manual recovery opens the next release', () => {
  for (const conclusion of ['failure', 'cancelled', 'timed_out']) {
    const read = history(conclusion);
    for (const inputs of [
      env,
      { ...recover, RECOVER_RUN: '16' },
      { ...recover, RECOVER_REASON: '  ' },
      { ...recover, GITHUB_EVENT_NAME: 'schedule' },
    ])
      assert.throws(() => interlock(inputs, read));
    interlock(recover, read);
  }
  assert.throws(() => interlock(recover, history('success')));
  assert.throws(() => interlock(env, () => ({})));
  assert.throws(() =>
    interlock({ ...env, GITHUB_RUN_ATTEMPT: '2' }, history('success'))
  );
  interlock(env, history('success'));
  for (const status of [
    'in_progress',
    'queued',
    'waiting',
    'pending',
    'requested',
  ])
    assert.throws(
      () => interlock(recover, history('failure', status)),
      /Publisher active/u
    );
});
