import assert from 'node:assert/strict';
import test from 'node:test';
import {
  checks,
  greenSource,
  execution,
  sameReleaseInputs,
} from './ci-green.mjs';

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
        steps: execution.get(name).map((step) => ({
          name: step,
          status: 'completed',
          conclusion: 'success',
        })),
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

test('green wrappers cannot conceal skipped execution', async () => {
  for (const step of [...execution.values()].flat()) {
    const read = fixture((_, jobs) => {
      for (const job of jobs)
        for (const item of job.steps)
          if (item.name === step) item.conclusion = 'skipped';
    });
    await assert.rejects(greenSource(read, tip, true));
  }
});
test('an older candidate cannot inherit newer release code', async () => {
  const compare = (files) =>
    sameReleaseInputs(
      async () => ({
        status: 'ahead',
        behind_by: 0,
        merge_base_commit: { sha: base },
        files,
      }),
      base,
      tip
    );
  await compare([{ filename: 'apps/web/example.ts' }]);
  for (const filename of [
    'scripts/desktop-canary/ci-sign.mjs',
    '.github/workflows/desktop-nightly-release.yaml',
    'apps/desktop/app/src/main/private-update/owner.ts',
  ]) {
    await assert.rejects(compare([{ filename }]));
    await assert.rejects(
      compare([
        {
          filename: 'docs/other',
          previous_filename: filename,
          status: 'renamed',
        },
      ])
    );
  }
  await assert.rejects(compare(Array(300).fill({ filename: 'docs/other' })));
});

test('clock waits on the exact tip and fails closed on mixed or malformed evidence', async () => {
  const read = fixture((run) => {
    if (run.id === 1)
      Object.assign(run, { status: 'queued', conclusion: null });
  });
  assert.equal(await greenSource(read, tip, true, true), null);
  assert.equal(await greenSource(fixture(), tip, true, true), tip);
  for (const change of [
    { conclusion: 'failure' },
    { status: 'queued' },
    { run_attempt: 0 },
  ]) {
    await assert.rejects(
      greenSource(
        fixture((run) => {
          if (run.id === 1)
            Object.assign(run, { status: 'in_progress', conclusion: null });
          if (run.id === 4) Object.assign(run, change);
        }),
        tip,
        true,
        true
      )
    );
  }
});
