import assert from 'node:assert/strict';
import test from 'node:test';
import { greenFixture } from './green-fixture.mjs';
import { admit, checkMain } from './ci-main.mjs';
import {
  checks,
  greenSource,
  execution,
  sameReleaseInputs,
} from './ci-green.mjs';

const tip = 'a'.repeat(40),
  base = 'b'.repeat(40),
  side = 'c'.repeat(40);

const fixture = (change) => greenFixture(tip, base, side, change);

test('clock pins the newest verified first parent and checks publication history', async () => {
  const env = {
    GITHUB_REPOSITORY: 'tutur3u/platform',
    GITHUB_SHA: tip,
    GITHUB_REF: 'refs/heads/main',
    GITHUB_REF_PROTECTED: 'true',
    GITHUB_RUN_ATTEMPT: '1',
    GITHUB_EVENT_NAME: 'workflow_dispatch',
    GITHUB_RUN_ID: '44',
    CANARY_OWNER_RECEIVER: 'true',
    CANARY_FEED_REPLACE: 'true',
    CANARY_OWNER_ENABLED: 'true',
    CANARY_CLOCK: 'true',
    CANARY_CLOCK_ENABLED: 'true',
    CANARY_EXPECTED_SHA: tip,
    CANARY_PUBLIC_VERSION: '',
  };
  const job = {
    run_id: 43,
    head_sha: tip,
    run_attempt: 1,
    status: 'completed',
    conclusion: 'success',
  };
  const marker = { name: 'Record Canary source ' + tip, conclusion: 'success' };
  const history = ({
    pending,
    noGreen,
    published,
    markers = [marker],
    current = tip,
  } = {}) => {
    const checksAtTip = fixture((run) => {
      if ((pending && run.id === 1) || (noGreen && run.head_sha === base))
        Object.assign(run, { status: 'queued', conclusion: null });
    });
    return async (path) => {
      if (path === 'branches/main')
        return { name: 'main', protected: true, commit: { sha: current } };
      if (path.startsWith('actions/workflows/desktop-nightly-release.yaml/')) {
        const runs = [{ id: 44 }];
        if (published) runs.push({ ...job, id: 43, head_branch: 'main' });
        return { workflow_runs: runs, total_count: runs.length };
      }
      if (path === 'actions/runs/43/attempts/1/jobs?per_page=100')
        return {
          total_count: 2,
          jobs: [
            {
              ...job,
              name: 'canary-sign',
              steps: [
                ...markers,
                {
                  name: 'Verify the signed ZIP and encrypt for one device',
                  conclusion: 'success',
                },
              ],
            },
            {
              ...job,
              name: 'canary-approval',
              steps: [
                {
                  name: 'Revalidate the offer and replace only the private feed snapshot',
                  conclusion: 'success',
                },
              ],
            },
          ],
        };
      if (path.startsWith('compare/')) {
        const [from, to] = path.slice(8).split('...');
        assert.ok([tip, base].includes(from));
        assert.ok([tip, current].includes(to));
        return {
          status: 'ahead',
          behind_by: 0,
          merge_base_commit: { sha: from },
          files: [{ filename: 'apps/docs/page.mdx' }],
        };
      }
      if (path.startsWith('actions/workflows/'))
        assert.ok(!path.includes('&head_sha='));
      return checksAtTip(path);
    };
  };
  assert.deepEqual(await admit(env, history({ pending: true })), {
    source: base,
    build: true,
    decision: 'selected',
  });
  assert.deepEqual(
    await admit(
      env,
      history({
        pending: true,
        published: true,
        markers: [{ ...marker, name: 'Record Canary source ' + base }],
      })
    ),
    {
      source: base,
      build: false,
      decision: 'unchanged',
    }
  );
  assert.deepEqual(
    await admit(env, history({ pending: true, noGreen: true })),
    {
      build: false,
      decision: 'pending',
    }
  );
  assert.deepEqual(await admit(env, history({ published: true })), {
    source: tip,
    build: false,
    decision: 'unchanged',
  });
  assert.deepEqual(await admit(env, history()), {
    source: tip,
    build: true,
    decision: 'selected',
  });
  for (const markers of [[], [marker, marker]])
    await assert.rejects(
      admit(env, history({ published: true, markers })),
      /Reconcile clock publication source/
    );
  await assert.rejects(
    admit({ ...env, CANARY_CLOCK: 'false' }, assert.fail),
    /configured clock/
  );
  const selected = await admit(env, history({ pending: true, current: side }));
  assert.equal(selected.source, base);
  for (const [index, job] of [
    'canary-build',
    'canary-sign',
    'canary-approval',
  ].entries()) {
    const current = String(index + 1).repeat(40);
    const read = history({ current });
    for (const sha of [tip, selected.source]) {
      const stage = {
        ...env,
        GITHUB_JOB: job,
        GITHUB_SHA: sha,
        CANARY_SOURCE: selected.source,
      };
      await checkMain(stage, read);
      for (const change of [
        { status: 'diverged' },
        { status: 'identical' },
        { behind_by: 1 },
        { merge_base_commit: { sha: side } },
      ]) {
        await assert.rejects(
          checkMain(stage, async (path) => {
            const response = await read(path);
            return path.startsWith('compare/')
              ? { ...response, ...change }
              : response;
          }),
          /outside protected main history/
        );
      }
    }
  }
});

test('a late GitHub schedule respects the original clock reservation after shutdown', async () => {
  const env = {
    GITHUB_REPOSITORY: 'tutur3u/platform',
    GITHUB_SHA: tip,
    GITHUB_REF: 'refs/heads/main',
    GITHUB_REF_PROTECTED: 'true',
    GITHUB_RUN_ATTEMPT: '1',
    GITHUB_EVENT_NAME: 'schedule',
    GITHUB_RUN_ID: '44',
    CANARY_CLOCK_ENABLED: 'false',
    CANARY_OWNER_ENABLED: 'false',
  };
  const workflow = 'desktop-nightly-release.yaml';
  const dispatch = {
    id: 43,
    head_branch: 'main',
    head_sha: base,
    event: 'workflow_dispatch',
    workflow_id: 7,
    run_attempt: 2,
    display_title: 'Unrelated title',
  };
  const read =
    (steps, override = {}) =>
    async (path) => {
      if (path === 'branches/main')
        return { name: 'main', protected: true, commit: { sha: tip } };
      if (path === 'actions/runs/44')
        return {
          ...dispatch,
          id: 44,
          head_sha: tip,
          run_attempt: 1,
          event: 'schedule',
          created_at: '2026-12-29T08:45:00Z',
          path: '.github/workflows/' + workflow,
        };
      if (path.startsWith('actions/workflows/')) {
        if (path.endsWith('runs?branch=main&per_page=100'))
          return { workflow_runs: [{ id: 44 }], total_count: 1 };
        assert.equal(
          decodeURIComponent(path),
          `actions/workflows/${workflow}/runs?branch=main&event=workflow_dispatch&created=>=2026-12-29T04:45:00Z&per_page=100`
        );
        return { workflow_runs: [dispatch], total_count: 1 };
      }
      assert.equal(path, 'actions/runs/43/attempts/1/jobs?per_page=100');
      return {
        total_count: 1,
        jobs: [
          {
            name: 'canary-admission',
            run_id: 43,
            run_attempt: 1,
            head_sha: base,
            steps,
            ...override,
          },
        ],
      };
    };
  const reservation = [{ name: 'Reserve Canary clock slot' }];
  assert.deepEqual(await admit(env, read(reservation)), {
    build: false,
    decision: 'reserved',
  });
  for (const change of [{ run_attempt: 2 }, { head_sha: side }, { run_id: 44 }])
    await assert.rejects(
      admit(env, read(reservation, change)),
      /Reconcile clock/
    );
  await assert.rejects(admit(env, read([])), /Unknown clock/);
  assert.deepEqual(
    await admit(env, read([{ name: 'Verify Canary admission' }])),
    {
      build: true,
      source: tip,
      decision: 'selected',
    }
  );
});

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

test('clock defers only for valid pending evidence without a green ancestor', async () => {
  const read = fixture((run) => {
    if (run.id === 1 || run.head_sha === base)
      Object.assign(run, { status: 'queued', conclusion: null });
  });
  assert.equal(await greenSource(read, tip, false, true), null);
  assert.equal(await greenSource(fixture(), tip, false, true), tip);
  for (const change of [
    { conclusion: 'failure' },
    { status: 'queued' },
    { run_attempt: 0 },
  ]) {
    await assert.rejects(
      greenSource(
        fixture((run) => {
          if (run.id === 1 || run.head_sha === base)
            Object.assign(run, { status: 'in_progress', conclusion: null });
          if (run.id === 4) Object.assign(run, change);
        }),
        tip,
        false,
        true
      )
    );
  }
});
