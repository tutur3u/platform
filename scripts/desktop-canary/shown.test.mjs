import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { countOfDay, workflow } from './ci-history.mjs';
import { RELEASE } from '../desktop-stable/contract.mjs';
import { dayOf, longVersion } from './shown.mjs';
import { NEXT } from '../../apps/desktop/app/src/shared/version.ts';

const root = join(import.meta.dirname, '../..');
const head_sha = 'a'.repeat(40);
const env = {
  GITHUB_RUN_ID: '50',
  GITHUB_SHA: head_sha,
  GITHUB_EVENT_NAME: 'schedule',
};
const job = (conclusion, name = 'canary-build') => ({ name, conclusion });
/** `runs`: the ID, the time and the jobs of each run that GitHub names. */
const github = (runs, { total = runs.length } = {}) => {
  const asked = [];
  const read = async (path) => {
    asked.push(path);
    const [, id] = /^actions\/runs\/(\d+)/u.exec(path) ?? [];
    const run = runs.find((one) => `${one.id}` === id);
    if (path.includes('/jobs?')) {
      const jobs = run.jobs.map((job) => ({
        ...job,
        run_id: run.id,
        head_sha,
        run_attempt: 1,
        status: 'completed',
        steps: [],
      }));
      return { jobs, total_count: jobs.length };
    }
    if (id) return run;
    const [start, end] = new URLSearchParams(path.split('?')[1])
      .get('created')
      .split('..');
    const inRange = runs.filter(
      ({ created_at }) => created_at >= start && created_at <= end
    );
    return {
      workflow_runs: inRange,
      total_count: total === runs.length ? inRange.length : total,
    };
  };
  return { asked, read };
};
const run = (id, created_at, ...jobs) => ({
  id,
  created_at,
  jobs,
  head_sha,
  workflow_id: 7,
  run_attempt: 1,
  path: '.github/workflows/' + workflow,
  head_branch: 'main',
  event: 'schedule',
  status: 'completed',
  conclusion: 'success',
});
const own = run(50, '2026-12-31T05:00:00Z');

test('a day begins at midnight in Vietnam', () => {
  assert.equal(dayOf('2026-12-31T16:59:59Z'), '261231');
  assert.equal(dayOf('2026-12-31T17:00:00Z'), '270101');
  assert.throws(() => dayOf(undefined), /time of a run/);
});

test('the first build of a day is 0, and only builds count', async () => {
  const { asked, read } = github([own]);
  assert.deepEqual(await countOfDay(env, read), { day: '261231', count: 0 });
  assert.ok(
    asked[1].includes(
      encodeURIComponent('2026-12-30T17:00:00Z..2026-12-31T16:59:59Z')
    )
  );
  const { read: more } = github([
    own,
    run(40, '2026-12-30T17:00:00Z', job('success')),
    // Thrown away and stopped builds keep their numbers.
    run(41, '2026-12-31T01:00:00Z', job('failure')),
    run(42, '2026-12-31T02:00:00Z', job('cancelled')),
    run(
      43,
      '2026-12-31T03:00:00Z',
      job('skipped'),
      job('success', 'canary-admission')
    ),
    run(
      44,
      '2026-12-31T04:00:00Z',
      job('success', 'Build'),
      job('skipped', 'canary-admission')
    ),
    // A trial that is still open has no result for this job yet.
    {
      ...run(
        45,
        '2026-12-31T04:30:00Z',
        job(null),
        job('skipped', 'canary-admission')
      ),
      status: 'in_progress',
    },
    run(39, '2026-12-30T16:59:59Z', job('success')),
  ]);
  assert.equal((await countOfDay(env, more)).count, 3);
});

test('without the whole list there is no number', async () => {
  const some = github([own], { total: 101 });
  await assert.rejects(countOfDay(env, some.read), /Incomplete Canary history/);
  const { read } = github([own]);
  await assert.rejects(countOfDay({}, read), /Invalid run ID/);
});

test('a build says its version by the rule of its own source', async () => {
  assert.match(
    await longVersion(root, '261231', '0'),
    /^\d+\.\d+\.\d+\.261231\.0000$/u
  );
  await assert.rejects(longVersion(root, '261231', ''), /Expected a count/);
  await assert.rejects(longVersion(root, '2612', '1'), /Not a build/);
});

test('the next version is higher than the newest public one', () => {
  const [next, now] = [NEXT, RELEASE.version].map((version) =>
    version.split('.').reduce((sum, part) => sum * 1000 + Number(part), 0)
  );
  assert.ok(next > now, `${NEXT} is not higher than ${RELEASE.version}`);
});
