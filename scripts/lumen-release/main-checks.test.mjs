import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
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
  run_attempt: 1,
}));
const jobs = { total_count: 1, jobs: [{ name: 'Unit Tests (24)' }] };
const read = ['runs', 'runs/3/attempts/1/jobs'];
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
  assert.deepEqual(await wait([list(green), jobs]), read);
  assert.deepEqual(await wait([lost, waiting, list(green), jobs]), [
    'runs',
    'runs',
    ...read,
  ]);
  // A lost list of jobs is no result either.
  assert.deepEqual(await wait([list(green), lost, list(green), jobs]), [
    ...read,
    ...read,
  ]);
  for (const [answers, reason] of [
    [[waiting, waiting, waiting, waiting, list(green)], /did not end in time/u],
    [[lost, lost, lost, lost], /did not end in time.*502/u],
    [[changed(1, { conclusion: 'failure' }), list(green)], /is not green/u],
    [
      [list(green), { total_count: 2, jobs: jobs.jobs }],
      /No tests are proven/u,
    ],
  ])
    await assert.rejects(wait(answers), reason);
  await assert.rejects(wait([], 'main'), /full commit/u);
});

test('the job that waits for the checks checks out every file it loads', async () => {
  const root = new URL('../../', import.meta.url);
  const files = new Set([new URL('./main-checks.mjs', import.meta.url).href]);
  for (const file of files)
    for (const [, path] of (await readFile(new URL(file), 'utf8')).matchAll(
      /from '(\.[^']+)'/gu
    ))
      files.add(new URL(path, file).href);
  assert.ok(files.size > 1);
  for (const name of ['lumen-release', 'lumen-unsigned-build']) {
    const workflow = await readFile(
      new URL(`.github/workflows/${name}.yaml`, root),
      'utf8'
    );
    const job = workflow.split(/\n {2}checks:\n/u)[1].split(/\n {2}\w/u)[0];
    const [, listed] =
      / {10}sparse-checkout: \|\n((?: {12}.+\n)+)/u.exec(job) ?? [];
    const folders = listed.trim().split(/\s+/u);
    for (const file of files)
      assert.ok(
        folders.some((folder) => file.startsWith(`${root.href}${folder}/`)),
        `${name}: ${file}`
      );
  }
});
