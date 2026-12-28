import assert from 'node:assert/strict';
import test from 'node:test';
import { checks, greenSource } from './ci-green.mjs';

const tip = 'a'.repeat(40),
  base = 'b'.repeat(40),
  side = 'c'.repeat(40);
function fixture(change = () => {}) {
  const repo = { full_name: 'tutur3u/platform' };
  const runs = [],
    jobs = new Map();
  for (const [file, names] of checks)
    for (const head_sha of [tip, side, base]) {
      const id = runs.length + 1;
      const run = {
        id,
        head_sha,
        path: '.github/workflows/' + file,
        repository: repo,
        head_repository: repo,
        event: 'push',
        head_branch: 'main',
        status: 'completed',
        conclusion: 'success',
        run_attempt: 1,
      };
      const list = names.map((name) => ({
        name,
        head_sha,
        run_id: id,
        run_attempt: 1,
        status: 'completed',
        conclusion: 'success',
      }));
      change(run, list);
      runs.push(run);
      jobs.set(id, list);
    }
  return async (path) => {
    if (path.startsWith('commits?'))
      return [
        { sha: tip, parents: [{ sha: base }, { sha: side }] },
        { sha: side, parents: [] },
        { sha: base, parents: [] },
      ];
    if (path.startsWith('actions/workflows/')) {
      const selected = runs.filter((run) =>
        path.includes('/' + run.path.split('/').pop() + '/')
      );
      return { workflow_runs: selected, total_count: selected.length };
    }
    const list = jobs.get(Number(path.split('/')[2]));
    return { jobs: list, total_count: list.length };
  };
}
test('select the newest complete main push, ignoring green side branches', async () => {
  assert.equal(await greenSource(fixture(), tip), tip);
  for (const file of checks.keys()) {
    const read = fixture((run) => {
      if (run.head_sha === tip && run.path.endsWith(file))
        run.status = 'in_progress';
    });
    assert.equal(await greenSource(read, tip), base);
    await assert.rejects(greenSource(read, tip, true));
  }
});
test('a missing, skipped, stale or foreign job cannot qualify', async () => {
  for (const change of [
    (list) => list.pop(),
    (list) => (list[0].conclusion = 'skipped'),
    (list) => list[0].run_attempt++,
    (list) => (list[0].head_sha = side),
  ]) {
    await assert.rejects(
      greenSource(
        fixture((_, list) => change(list)),
        tip
      )
    );
  }
  await assert.rejects(
    greenSource(
      fixture((run) => (run.head_repository = { full_name: 'fork/repo' })),
      tip
    )
  );
});
