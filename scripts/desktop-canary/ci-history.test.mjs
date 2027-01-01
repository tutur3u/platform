import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  countOfDay,
  historyPath,
  scheduleDecision,
  workflow,
} from './ci-history.mjs';
import { admit, admitRun } from './ci-main.mjs';
import { greenFixture, inputsFixture } from './green-fixture.mjs';

const tip = 'a'.repeat(40);
const base = 'b'.repeat(40);
const side = 'c'.repeat(40);
const env = {
  GITHUB_REPOSITORY: 'tutur3u/platform',
  GITHUB_REF: 'refs/heads/main',
  GITHUB_REF_PROTECTED: 'true',
  GITHUB_RUN_ATTEMPT: '1',
  GITHUB_RUN_ID: '44',
  GITHUB_SHA: tip,
  GITHUB_EVENT_NAME: 'schedule',
};
const run = (id, time, changes = {}) => ({
  id,
  created_at: '2026-12-29T' + time + 'Z',
  workflow_id: 7,
  run_attempt: 1,
  event: 'schedule',
  path: '.github/workflows/' + workflow,
  head_branch: 'main',
  head_sha: tip,
  status: 'completed',
  conclusion: 'success',
  ...changes,
});
const tick = run(44, '09:43:00', { status: 'in_progress', conclusion: null });
const now = Date.parse('2026-12-29T09:44:00Z');
const previous = run(43, '08:13:00');
const job = (record, name, conclusion, steps = []) => ({
  run_id: record.id,
  head_sha: record.head_sha,
  run_attempt: 1,
  name,
  status: 'completed',
  conclusion,
  steps,
});
const step = (name, conclusion = 'success') => ({ name, conclusion });
const recorded = (record, decision) =>
  job(record, 'canary-admission', 'success', [
    step('Canary admission ' + decision),
  ]);
const result = (items, key) => ({ total_count: items.length, [key]: items });

function reader({
  current = tick,
  others = [],
  jobs = {},
  checks,
  extra = () => undefined,
  change = (_, value) => value,
} = {}) {
  const green = greenFixture(tip, base, side, checks);
  return async (path) => {
    let value = extra(path);
    if (value !== undefined) return value;
    if (path === 'branches/main')
      value = { name: 'main', protected: true, commit: { sha: tip } };
    else if (path === 'actions/runs/' + current.id) value = current;
    else if (path.startsWith(historyPath)) {
      const all = [current, ...others];
      const page = Number(
        new URLSearchParams(path.split('?')[1]).get('page') ?? 1
      );
      value = result(all.slice((page - 1) * 100, page * 100), 'workflow_runs');
      value.total_count = all.length;
    } else if (path.startsWith('actions/runs/') && path.split('/')[2] in jobs)
      value = result(jobs[path.split('/')[2]], 'jobs');
    else if (path.startsWith('compare/'))
      value = {
        status: 'ahead',
        behind_by: 0,
        merge_base_commit: { sha: path.slice(8, 48) },
      };
    else value = await green(path);
    return change(path, value);
  };
}

test('two ticks use one slot even when the build fails or when there is no change', async () => {
  for (const [decision, conclusion] of [
    ['selected', 'failure'],
    ['selected', 'cancelled'],
    ['unchanged', 'skipped'],
  ]) {
    const build = job(previous, 'canary-build', conclusion);
    const read = reader({
      others: [previous],
      jobs: { 43: [recorded(previous, decision), build] },
    });
    assert.deepEqual(await admit(env, read, now), {
      build: false,
      decision: 'slot-used',
    });
  }
});

test('a consumed slot prevents a second admission while its build runs', async () => {
  const running = { ...previous, status: 'in_progress', conclusion: null };
  const build = {
    ...job(running, 'canary-build', null),
    status: 'in_progress',
  };
  const read = reader({
    others: [running],
    jobs: { 43: [recorded(running, 'selected'), build] },
  });
  assert.equal(await scheduleDecision(env, read, now), 'slot-used');
  const inAdmission = {
    ...recorded(running, 'selected'),
    status: 'in_progress',
    steps: [],
  };
  await assert.rejects(
    scheduleDecision(
      env,
      reader({ others: [running], jobs: { 43: [inAdmission] } }),
      now
    ),
    /still in progress/u
  );
});

test('the first actual admission wins even if GitHub changes dispatch order', async () => {
  const newer = run(45, '09:44:00');
  const pending = { ...previous, status: 'pending', conclusion: null };
  assert.equal(
    await scheduleDecision(
      env,
      reader({
        others: [newer, pending],
        jobs: { 45: [recorded(newer, 'unchanged')], 43: [] },
      }),
      now
    ),
    'slot-used'
  );
  assert.equal(
    await scheduleDecision(
      env,
      reader({
        others: [pending],
        jobs: { 43: [] },
      }),
      now
    ),
    null
  );
});

test('a delayed creation in the live slot builds once and a queued tick cannot replay elapsed slots', async () => {
  const delayed = run(44, '08:29:00', {
    status: 'in_progress',
    conclusion: null,
  });
  const prior = run(42, '07:55:00');
  const read = reader({
    current: delayed,
    others: [prior],
    jobs: { 42: [recorded(prior, 'selected')] },
  });
  assert.deepEqual(await admit(env, read, now), {
    source: tip,
    build: true,
    decision: 'selected',
  });
  assert.deepEqual(await admit(env, read, now + 2 * 60 * 60 * 1000), {
    build: false,
    decision: 'expired',
  });
  assert.deepEqual(await admit(env, reader(), now), {
    source: tip,
    build: true,
    decision: 'selected',
  });
});

test('unchanged protected main produces no build', async () => {
  const manual = { ...previous, event: 'workflow_dispatch' };
  const read = reader({
    others: [manual],
    jobs: {
      43: [
        job(manual, 'canary-admission', 'success', [
          step('Verify Canary admission'),
        ]),
        job(manual, 'canary-build', 'success'),
        job(manual, 'canary-sign', 'success'),
      ],
    },
  });
  assert.deepEqual(await admit(env, read, now), {
    source: tip,
    build: false,
    decision: 'unchanged',
  });
});

test('pending checks leave a slot open and the next tick selects the newest green source', async () => {
  const read = reader({
    checks(run) {
      if (run.id === 1 || run.head_sha === base)
        Object.assign(run, { status: 'queued', conclusion: null });
    },
  });
  assert.deepEqual(await admit(env, read, now), {
    build: false,
    decision: 'pending',
  });
  const retried = reader({
    others: [previous],
    jobs: { 43: [recorded(previous, 'pending')] },
  });
  assert.deepEqual(await admit(env, retried, now), {
    source: tip,
    build: true,
    decision: 'selected',
  });
});

test('manual private Canary remains on demand and a waiting withdrawal has no slot decision', async () => {
  const dispatch = { ...previous, event: 'workflow_dispatch' };
  const manual = { ...dispatch, id: 44 };
  assert.equal(
    (
      await admit(
        { ...env, GITHUB_EVENT_NAME: 'workflow_dispatch' },
        reader({ current: manual })
      )
    ).decision,
    'selected'
  );
  const withdrawal = run(45, '09:20:00', {
    event: 'workflow_dispatch',
    status: 'pending',
    conclusion: null,
  });
  assert.equal(
    await scheduleDecision(
      env,
      reader({
        others: [dispatch, withdrawal],
        jobs: {
          43: [
            job(dispatch, 'canary-admission', 'success', [
              step('Verify Canary admission'),
              step('Canary admission selected'),
            ]),
          ],
          45: [],
        },
      }),
      now
    ),
    null
  );
});

test('external clock remains exclusive, including attempt one after a shutdown', async () => {
  assert.equal(
    await scheduleDecision(
      { ...env, CANARY_CLOCK_ENABLED: 'true' },
      assert.fail,
      now
    ),
    'reserved'
  );
  await assert.rejects(
    admit(
      {
        ...env,
        GITHUB_EVENT_NAME: 'workflow_dispatch',
        CANARY_CLOCK: 'true',
        CANARY_CLOCK_ENABLED: 'true',
        CANARY_OWNER_ENABLED: 'false',
        CANARY_EXPECTED_SHA: tip,
        CANARY_PUBLIC_VERSION: '',
      },
      assert.fail
    ),
    /enabled private clock/u
  );
  const external = run(42, '07:45:00', {
    event: 'workflow_dispatch',
    run_attempt: 2,
  });
  const reservation = job(external, 'canary-admission', 'failure', [
    step('Reserve Canary clock slot', 'failure'),
  ]);
  assert.equal(
    await scheduleDecision(
      env,
      reader({ others: [external], jobs: { 42: [reservation] } }),
      now
    ),
    'reserved'
  );
  const later = { ...external, created_at: '2026-12-29T09:44:00Z' };
  assert.equal(
    await scheduleDecision(
      env,
      reader({ others: [later], jobs: { 42: [reservation] } }),
      now
    ),
    'reserved'
  );
  const beforeWindow = { ...external, created_at: '2026-12-29T07:42:59Z' };
  await assert.rejects(
    scheduleDecision(env, reader({ others: [beforeWindow] }), now),
    /history range/u
  );
});

test('history refuses missing or corrupt records and cannot reuse a rerun as a fresh tick', async () => {
  for (const change of [
    (_, value) => ({ ...value, total_count: value.total_count + 1 }),
    (_, value) => ({ ...value, workflow_runs: [tick, tick] }),
    (_, value) => ({ ...value, workflow_runs: [previous], total_count: 1 }),
    () => {
      throw new Error('Unreadable history');
    },
  ]) {
    const read = reader({
      others: [previous],
      change: (path, value) =>
        path.startsWith(historyPath) ? change(path, value) : value,
    });
    await assert.rejects(
      scheduleDecision(env, read, now),
      /Canary history|Unreadable history/u
    );
  }
  for (const admission of [
    { ...recorded(previous, 'selected'), run_attempt: 2 },
    { ...recorded(previous, 'selected'), steps: null },
    recorded(previous, 'unrecognized'),
    job(previous, 'canary-admission', 'success'),
  ])
    await assert.rejects(
      scheduleDecision(
        env,
        reader({ others: [previous], jobs: { 43: [admission] } }),
        now
      ),
      /Canary/u
    );
  await assert.rejects(
    admit({ ...env, GITHUB_RUN_ATTEMPT: '2' }, assert.fail, now),
    /protected main/u
  );
  await assert.rejects(
    scheduleDecision(
      env,
      reader({ current: { ...tick, run_attempt: 2 } }),
      now
    ),
    /current Canary/u
  );
});

test('an incomplete baseline page cannot decide a build', async () => {
  const manual = { ...previous, event: 'workflow_dispatch' };
  const read = reader({
    others: [manual],
    jobs: {
      43: [
        job(manual, 'canary-admission', 'success', [
          step('Verify Canary admission'),
        ]),
        job(manual, 'canary-sign', 'success'),
      ],
    },
    change: (path, value) =>
      path === historyPath
        ? { ...value, total_count: value.total_count + 1 }
        : value,
  });
  await assert.rejects(admit(env, read, now), /Incomplete Canary history/u);
});

test('numbering uses all bounded pages, reserves failed builds and excludes queued dispatches', async () => {
  const others = Array.from({ length: 102 }, (_, index) =>
    run(index + 100, '09:15:00', { event: 'workflow_dispatch' })
  );
  const jobs = Object.fromEntries(
    others.map((record) => [
      record.id,
      [
        job(record, 'canary-admission', 'skipped'),
        job(record, 'canary-build', 'skipped'),
      ],
    ])
  );
  const [failed, reserved, waiting] = others.slice(-3);
  jobs[failed.id] = [job(failed, 'canary-build', 'failure')];
  jobs[reserved.id] = [recorded(reserved, 'selected')];
  waiting.status = 'pending';
  jobs[waiting.id] = [];
  const history = reader({ others, jobs });
  assert.deepEqual(await countOfDay(env, history), { day: '261229', count: 2 });
  await assert.rejects(
    countOfDay(
      env,
      reader({
        others,
        jobs,
        change: (path, value) =>
          path.endsWith('&page=2')
            ? { ...value, workflow_runs: [failed, failed, failed] }
            : value,
      })
    ),
    /Incomplete Canary history/u
  );
  await assert.rejects(
    countOfDay(env, reader({ others, jobs: { ...jobs, [reserved.id]: [] } })),
    /numbering evidence/u
  );
});

test('the single Linux timer holds its workflow queue and gates macOS on a selected build', () => {
  const yaml = readFileSync(
    new URL('../../.github/workflows/' + workflow, import.meta.url),
    'utf8'
  );
  assert.match(
    yaml,
    /on:\n  schedule:\n    - cron: '13,43 \* \* \* \*'\n  workflow_dispatch:/u
  );
  assert.match(
    yaml,
    /\nconcurrency:\n[^]*?desktop-private-canary[^\n]+\n  cancel-in-progress: false\n  queue: max\n/u
  );
  assert.match(
    yaml,
    /\n  canary-admission:\n[^]*?runs-on: ubuntu-latest[^]*?name: Canary admission \$\{\{ steps.main.outputs.decision \}\}/u
  );
  assert.match(
    yaml,
    /\n  canary-build:\n[^]*?needs: canary-admission\n    if: [^\n]+needs.canary-admission.outputs.build == 'true'\n    runs-on: macos-15/u
  );
});

test('old ticks are never read to establish the signing baseline', async () => {
  for (const ticks of [199, 200, 500, 2000]) {
    for (const owner of [false, true]) {
      const calls = [];
      const read = reader({
        change(path, value) {
          if (path.startsWith(historyPath) && !path.includes('created='))
            return { ...value, total_count: ticks };
          return value;
        },
        extra: (path) => (path.startsWith('deployments?') ? [] : undefined),
      });
      const result = await admitRun(
        {
          ...env,
          CANARY_OWNER_ENABLED: String(owner),
          CANARY_OWNER_RECEIVER: String(owner),
          CANARY_FEED_REPLACE: String(owner),
        },
        (path) => {
          calls.push(path);
          return read(path);
        },
        now
      );
      assert.equal(result.decision, owner ? 'manual-required' : 'selected');
      assert.equal(
        calls.filter((path) => path.startsWith('deployments?')).length,
        1
      );
      assert.ok(!calls.includes(historyPath));
      assert.ok(calls.length <= 60);
    }
  }
});

test('request counts for an entire pending, unchanged and selected slot', async (t) => {
  for (const outcome of ['pending', 'unchanged', 'selected']) {
    const others = [];
    const jobs = {};
    const counts = [];
    for (const [index, at] of [
      '08:13:00',
      '08:43:00',
      '09:13:00',
      '09:43:00',
    ].entries()) {
      const current = run(index + 1000, at, { status: 'in_progress' });
      const signer = { ...job(previous, 'canary-sign', 'success'), id: 8 };
      const read = reader({
        current,
        others,
        jobs,
        checks(run) {
          if (outcome === 'pending' && (run.id === 1 || run.head_sha === base))
            Object.assign(run, { status: 'queued', conclusion: null });
        },
        extra(path) {
          if (path.startsWith('deployments?'))
            return outcome === 'unchanged'
              ? [{ id: 7, environment: 'desktop-beta', ref: 'main', sha: tip }]
              : [];
          if (path === 'deployments/7/statuses?per_page=1')
            return [
              {
                log_url:
                  'https://github.com/tutur3u/platform/actions/runs/43/job/8',
              },
            ];
          if (path === 'actions/jobs/8') return signer;
          if (path === 'actions/runs/43') return previous;
          if (path.startsWith('actions/runs/43/jobs'))
            return result([signer], 'jobs');
        },
      });
      let count = 0;
      const { decision } = await admitRun(
        { ...env, GITHUB_RUN_ID: String(current.id) },
        (path) => {
          count++;
          return read(path);
        },
        Date.parse(current.created_at)
      );
      assert.equal(
        decision,
        index > 0 && outcome !== 'pending' ? 'slot-used' : outcome
      );
      assert.ok(count <= 60);
      counts.push(count);
      others.push({ ...current, status: 'completed', conclusion: 'success' });
      jobs[current.id] = [recorded(current, decision)];
    }
    assert.ok(counts.reduce((sum, count) => sum + count, 0) < 300);
    t.diagnostic(`${outcome}: ${counts.join(' + ')}`);
  }
});

test('a green parent with changed surrounding trees can number a build after 45 runs', async (t) => {
  const earlier = Array.from({ length: 45 }, (_, index) =>
    run(100 + index, `00:${String(index).padStart(2, '0')}:00`)
  );
  const jobs = Object.fromEntries(
    earlier.map((record, index) => [
      record.id,
      [
        recorded(record, index < 6 ? 'selected' : 'unchanged'),
        job(record, 'canary-build', index < 6 ? 'failure' : 'skipped'),
      ],
    ])
  );
  const inputs = inputsFixture({
    [tip]: Object.fromEntries(
      [
        'apps/web/page.ts',
        'apps/desktop/nonrelease.md',
        'apps/desktop/app/nonrelease.md',
        'apps/desktop/app/src/nonrelease.md',
        'apps/desktop/app/src/main/nonrelease.md',
        '.github/actions/other/action.yml',
        '.github/workflows/other.yaml',
        'scripts/ci/other.mjs',
        'scripts/lumen-packs/other.mjs',
        'scripts/mobile-deployment/other.mjs',
        'packages/utils/src/other.ts',
      ].map((path) => [path, 'unrelated change'])
    ),
  });
  const fixture = reader({
    others: earlier,
    jobs,
    checks(run) {
      if (run.id === 1)
        Object.assign(run, { status: 'queued', conclusion: null });
    },
    extra(path) {
      if (path.startsWith('deployments?')) return [];
      if (
        path.startsWith(historyPath) &&
        decodeURIComponent(path).includes('created=>=')
      )
        return result([tick], 'workflow_runs');
    },
  });
  let admission = 0;
  let numbering = 0;
  let numberingStarted = false;
  const built = await admitRun(
    env,
    async (path) => {
      if (decodeURIComponent(path).includes('..2026-12-29T16:59:59Z'))
        numberingStarted = true;
      if (numberingStarted) numbering++;
      else admission++;
      return path.startsWith('git/trees/') ? inputs(path) : fixture(path);
    },
    now
  );
  assert.deepEqual(built, {
    build: true,
    source: base,
    decision: 'selected',
    day: '261229',
    count: 6,
  });
  assert.equal(numbering, 46);
  assert.ok(admission + numbering > 74);
  t.diagnostic(
    `older parent and 45 earlier runs: ${admission - 1} admission + ${numbering + 1} numbering`
  );
});

test('a budget rejection is recorded without consuming the slot', async () => {
  const others = Array.from({ length: 98 }, (_, index) =>
    run(100 + index, '09:00:00')
  );
  const jobs = Object.fromEntries(
    others.map((record) => [record.id, [recorded(record, 'pending')]])
  );
  const fixture = reader({
    others,
    jobs,
    extra(path) {
      if (path.startsWith('deployments?')) {
        const page = path.endsWith('page=1') ? 0 : 5;
        return Array.from({ length: 5 }, (_, index) => ({
          id: page + index + 1,
          environment: 'desktop-beta',
          ref: 'main',
          sha: tip,
        }));
      }
      if (path.startsWith('deployments/')) {
        const id = Number(path.split('/')[1]);
        return [
          {
            log_url: `https://github.com/tutur3u/platform/actions/runs/${id}/job/${id}`,
          },
        ];
      }
      if (path.startsWith('actions/jobs/')) {
        const id = Number(path.split('/')[2]);
        return {
          id,
          run_id: id,
          head_sha: tip,
          name: 'Other job',
          conclusion: 'success',
        };
      }
    },
  });
  let calls = 0;
  assert.deepEqual(
    await admitRun(
      env,
      (path) => {
        calls++;
        return fixture(path);
      },
      now
    ),
    { build: false, decision: 'rejected' }
  );
  assert.equal(calls, 120);
  const next = reader({
    others: [previous],
    jobs: {
      43: [
        { ...recorded(previous, 'rejected'), conclusion: 'failure' },
        job(previous, 'canary-build', 'skipped'),
      ],
    },
    extra: (path) => (path.startsWith('deployments?') ? [] : undefined),
  });
  assert.deepEqual(await admitRun(env, next, now), {
    build: true,
    source: tip,
    decision: 'selected',
    day: '261229',
    count: 0,
  });
  const yaml = readFileSync(
    new URL('../../.github/workflows/' + workflow, import.meta.url),
    'utf8'
  );
  assert.match(
    yaml,
    /name: Canary admission \$\{\{ steps.main.outputs.decision \}\}[^]*?outputs.decision == 'rejected'\n        run: exit 1/u
  );
});
