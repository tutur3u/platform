import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CHECKS, unfinished, waitForChecks } from './main-checks.mjs';

const commit = 'a'.repeat(40);
const other = 'b'.repeat(40);
const full_name = 'tutur3u/platform';
const green = CHECKS.map((path, id) => ({
  id,
  path,
  event: 'push',
  head_branch: 'main',
  head_sha: commit,
  repository: { full_name },
  head_repository: { full_name },
  status: 'completed',
  conclusion: 'success',
}));
const list = (runs) => ({ total_count: runs.length, workflow_runs: runs });
const changed = (at, change) =>
  list(green.with(at, { ...green[at], ...change }));

test('every check of the push to main has to be green', () => {
  assert.equal(CHECKS.length, 5);
  assert.deepEqual(unfinished(list(green), commit), []);
  for (const [at, path] of CHECKS.entries()) {
    assert.deepEqual(unfinished(list(green.toSpliced(at, 1)), commit), [path]);
    for (const change of [
      { status: 'queued', conclusion: null },
      { status: 'in_progress', conclusion: null },
      { event: 'pull_request' },
      { head_branch: 'topic' },
      { head_sha: other },
      { repository: { full_name: 'someone/platform' } },
      { head_repository: null },
    ])
      assert.deepEqual(unfinished(changed(at, change), commit), [path]);
    for (const conclusion of ['failure', 'cancelled', 'skipped', 'timed_out'])
      assert.throws(
        () => unfinished(changed(at, { conclusion }), commit),
        /is not green/u
      );
    // A second run of the same check has to be green as well.
    const again = { ...green[at], conclusion: 'failure' };
    assert.throws(() => unfinished(list([...green, again]), commit), /green/u);
  }
  assert.throws(
    () => unfinished({ total_count: 101, workflow_runs: green }, commit),
    /every check/u
  );
});

test('nothing is signed before the checks have ended', async () => {
  const lost = new Error('GitHub answered 502');
  const waiting = changed(1, { status: 'queued', conclusion: null });
  const wait = async (answers, sha = commit) => {
    const asked = [];
    const ask = async (path) => {
      asked.push(path.replace(/\?.*/u, ''));
      const answer = answers.shift();
      if (!answer || answer === lost) throw lost;
      return typeof answer === 'string' ? answer : JSON.stringify(answer);
    };
    await waitForChecks(sha, ask, { tries: 4, wait: async () => {}, say() {} });
    return asked;
  };
  assert.deepEqual(await wait([list(green)]), ['runs']);
  assert.deepEqual(await wait([lost, waiting, list(green)]), [
    'runs',
    'runs',
    'runs',
  ]);
  for (const [answers, reason] of [
    [[waiting, waiting, waiting, waiting, list(green)], /did not end in time/u],
    [[lost, lost, lost, lost], /did not end in time.*502/u],
    [[changed(1, { conclusion: 'failure' }), list(green)], /is not green/u],
  ])
    await assert.rejects(wait(answers), reason);
  await assert.rejects(wait([], 'main'), /full commit/u);
});
