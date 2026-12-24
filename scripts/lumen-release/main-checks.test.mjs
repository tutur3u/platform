import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CHECKS,
  scanJob,
  scannedLumen,
  unfinished,
  waitForChecks,
} from './main-checks.mjs';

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
  assert.equal(CHECKS.length, 6);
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

const GATE = 'Fail on new high or critical results';
const SCOPE = 'Build diff-scoped CodeQL config';
const scan = ({
  job = 'success',
  gate = 'success',
  scope = 'success',
} = {}) => {
  const jobs = [
    { id: 1, name: 'Analyze (python)', conclusion: 'success', steps: [] },
    {
      id: 2,
      name: 'Analyze (javascript-typescript)',
      conclusion: job,
      steps: [
        { name: SCOPE, conclusion: scope },
        { name: GATE, conclusion: gate },
      ],
    },
  ];
  return { total_count: 2, jobs };
};
const log = (folders) =>
  [
    '2026-12-24T01:22:13.7761614Z config="$(jq -cn --argjson paths "$SCAN_PATHS" \\',
    `2026-12-24T01:22:14.3600179Z   SCAN_PATHS: ${folders}`,
    '2026-12-24T01:22:14.3600180Z   SCAN_PATHS: ["apps/lumen"]',
    '',
  ].join('\n');

test('a green code scan counts only when it looked at Lumen', () => {
  assert.deepEqual(scanJob(scan()), { id: 2, whole: false });
  assert.deepEqual(scanJob(scan({ scope: 'skipped' })), { id: 2, whole: true });
  for (const reply of [
    scan({ job: 'skipped' }),
    scan({ gate: 'skipped' }),
    scan({ gate: 'failure' }),
    { ...scan(), total_count: 3 },
    { total_count: 1, jobs: [scan().jobs[0]] },
  ])
    assert.throws(() => scanJob(reply), /did not look at Lumen/u);
  assert.equal(scannedLumen(log('["apps/lumen","scripts"]')), true);
  for (const folders of ['["apps/web"]', '["apps/lumen-other"]', '[]'])
    assert.equal(scannedLumen(log(folders)), false);
  assert.equal(scannedLumen('no folders'), false);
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
  const scanned = log('["apps/lumen"]');
  assert.deepEqual(await wait([list(green), scan(), scanned]), [
    'runs',
    'runs/0/jobs',
    'jobs/2/logs',
  ]);
  assert.deepEqual(
    await wait([lost, waiting, list(green), scan(), lost, scan(), scanned]),
    [
      'runs',
      'runs',
      'runs',
      ...Array(2).fill(['runs/0/jobs', 'jobs/2/logs']),
    ].flat()
  );
  assert.equal(
    (await wait([list(green), scan({ scope: 'skipped' })])).length,
    2
  );
  for (const [answers, reason] of [
    [[waiting, waiting, waiting, waiting, list(green)], /did not end in time/u],
    [[lost, lost, lost, lost], /did not end in time.*502/u],
    [[changed(1, { conclusion: 'failure' }), list(green)], /is not green/u],
    [[list(green), scan({ gate: 'skipped' })], /did not look at Lumen/u],
    [[list(green), scan(), log('["apps/web"]')], /did not look at Lumen/u],
  ])
    await assert.rejects(wait(answers), reason);
  await assert.rejects(wait([], 'main'), /full commit/u);
});
