import assert from 'node:assert/strict';
import test from 'node:test';
import {
  approvalFile,
  BOT,
  DELIVERY_FILE,
  HISTORY_FILES,
  HOLD_GO,
  PERIOD_HOURS,
  periodOf,
  REQUIRED_WORKFLOWS,
  STUCK_RUN,
  Stop,
  TIMER_FILE,
  WAIT_STEP,
} from './facts.mjs';
import { goTitle } from './go.mjs';
import { decide, follow, start } from './timer.mjs';
import {
  CHECK,
  createWorld,
  HOUR,
  MINUTE,
  NOW,
  SCREEN,
} from './world.test-support.mjs';

const stops = (promise, reason) =>
  assert.rejects(promise, (error) => {
    assert(error instanceof Stop, String(error.stack));
    assert.match(error.message, reason);
    return true;
  });

test('the exact go value and a harmless change give one record', async (t) => {
  const { repo, candidate, context } = createWorld(t);
  assert.deepEqual(await decide(context()), {
    platform: 'android',
    source: candidate,
    approved: repo.start,
    period: '2027-01-05 4',
    run: 500,
  });
});

test('every other hold value stops', async (t) => {
  const { context } = createWorld(t);
  for (const hold of [
    undefined,
    '',
    'off',
    'true',
    HOLD_GO.toUpperCase(),
    `${HOLD_GO} `,
    ` ${HOLD_GO}`,
    `${HOLD_GO}\n`,
    [HOLD_GO],
    null,
  ])
    await stops(decide(context({ hold })), /MOBILE_RN_INTERNAL_TIMER/u);
});

test('a period is four hours of the Vietnam day', () => {
  assert.equal(PERIOD_HOURS, 4);
  const at = (time) => periodOf(Date.parse(time));
  assert.equal(at('2027-01-04T16:59:59Z').name, '2027-01-04 6');
  assert.equal(at('2027-01-04T17:00:00Z').name, '2027-01-05 1');
  assert.equal(at('2027-01-05T04:59:59Z').name, '2027-01-05 3');
  assert.deepEqual(at('2027-01-05T05:10:00Z'), {
    name: '2027-01-05 4',
    start: Date.parse('2027-01-05T05:00:00Z'),
  });
});

test('no start so late that the upload could cross midnight', async (t) => {
  const { context } = createWorld(t);
  await stops(
    decide(context({ now: Date.parse('2027-01-05T14:31:00Z') })),
    /too late in the day/u
  );
  await decide(context({ now: Date.parse('2027-01-05T13:10:00Z') }));
});

test('a missing, failed or unreadable check stops that commit', async (t) => {
  const { repo, github, candidate, context } = createWorld(t);
  const newest = repo.screen('Three');
  const names = [...REQUIRED_WORKFLOWS, 'Queue verdict: Test'];
  for (const name of names)
    for (const conclusion of [null, 'failure', 'cancelled', 'skipped']) {
      github.results = { [`${newest}:${name}`]: conclusion };
      const { source } = await decide(context());
      // The commit before it passed everything.
      assert.equal(source, candidate, name);
    }
  github.results = {};
  for (const commit of repo.run('log', '--format=%H').split('\n'))
    github.results[`${commit}:type-check.yaml`] = null;
  await stops(decide(context()), /passed every required check/u);
  github.results = {};
  github.checks = [];
  await stops(decide(context()), /names no required check/u);
});

test('a change that is not harmless stops, and only an approval helps', async (t) => {
  const { repo, context } = createWorld(t);
  const changed = repo.commit({ [CHECK]: 'export const a = 1;\n' });
  const control = changed;
  await stops(decide(context({ control })), /need an approval[^]*check\.mjs/u);
  repo.approve(changed);
  const record = await decide(
    context({ control: repo.run('rev-parse', 'HEAD') })
  );
  assert.equal(record.approved, changed);
  // The other platform waits for its own approval.
  await stops(
    decide(context({ control, platform: 'ios' })),
    /need an approval/u
  );
});

test('the approval must come from a merged pull request of its own', async (t) => {
  const { repo, github, context } = createWorld(t);
  const change = repo.run(
    'log',
    '-1',
    '--format=%H',
    '--',
    approvalFile('android')
  );
  const pull = {
    merged_at: '2027-01-05T00:00:00Z',
    merge_commit_sha: change,
    base: { ref: 'main' },
  };
  for (const pulls of [
    [],
    [{ ...pull, merged_at: null }],
    [{ ...pull, merge_commit_sha: repo.start }],
    [{ ...pull, base: { ref: 'other' } }],
  ]) {
    github.pulls[change] = pulls;
    await stops(decide(context()), /own merged pull request/u);
  }
  await decide(context({ platform: 'ios' }));
});

test('no answer from GitHub stops', async (t) => {
  const { github, context } = createWorld(t);
  github.addDelivery({ source: 'a'.repeat(40), at: NOW - 24 * HOUR });
  for (const broken of [
    /^rules/u,
    /^commits\/\w+\/pulls/u,
    /^actions\/workflows\/[\w-]+\.yaml$/u,
    /^actions\/workflows\/[\w-]+\.yaml\/runs$/u,
    /^actions\/artifacts/u,
    /^actions\/runs\/\d+\/jobs/u,
    /^git\//u,
  ]) {
    github.broken = broken;
    await stops(decide(context()), /GitHub answered 502/u);
  }
});

test('a switched off delivery workflow stops', async (t) => {
  const { github, context } = createWorld(t);
  github.workflow = { state: 'disabled_manually', path: DELIVERY_FILE };
  await stops(decide(context()), /switched off/u);
});

test('a second upload in the same period stops, whoever started it', async (t) => {
  for (const file of HISTORY_FILES)
    for (const step of ['success', 'failure', 'cancelled', null]) {
      const { repo, github, context } = createWorld(t);
      const source = repo.start;
      const at = NOW - 15 * MINUTE;
      const run = github.addDelivery({ source, at, file, step: step ?? 'x' });
      if (!step) github.jobs[run.id][0].steps = [];
      await stops(decide(context()), /already started an upload/u);
      // The other platform has its own period.
      await decide(context({ platform: 'ios' }));
      github.runs = github.runs.filter(({ id }) => id !== run.id);
      // An upload of the period before does not count.
      if (step === 'success') {
        github.addDelivery({ source, at: NOW - 21 * MINUTE, file });
        await decide(context());
      }
    }
});

test('a check run without an upload does not count', async (t) => {
  const { github, context } = createWorld(t);
  github.addDelivery({ step: 'skipped' });
  github.addDelivery({ step: null });
  await decide(context());
});

test('an unclear upload stops until a person has read the store', async (t) => {
  const { repo, github, candidate, context } = createWorld(t);
  const { id } = github.addDelivery({
    source: repo.start,
    at: NOW - 30 * HOUR,
    step: 'failure',
  });
  const tag = `rn-store-read-android-${id}`;
  await stops(decide(context()), /unclear result/u);
  await decide(context({ platform: 'ios' }));
  for (const [name, more] of [
    [`${tag}-maybe`, {}],
    [`${tag}-absent`, { type: 'tag' }],
  ]) {
    github.tags = [{ name, sha: repo.start, ...more }];
    await stops(decide(context()), /unreadable/u);
  }
  github.tags = [
    { name: `${tag}-absent`, sha: repo.start },
    { name: `${tag}-uploaded`, sha: repo.start },
  ];
  await stops(decide(context()), /unreadable/u);
  github.tags = [{ name: `${tag}-absent`, sha: repo.start }];
  await decide(context());
  // The store has the newest commit already.
  github.tags = [{ name: `${tag}-uploaded`, sha: candidate }];
  await stops(decide(context()), /has not changed since/u);
});

test('an upload whose receipt does not confirm it stops', async (t) => {
  const { repo, github, context } = createWorld(t);
  const at = NOW - 30 * HOUR;
  const run = github.addDelivery({ source: repo.start, at });
  await decide(context());
  const name = `${run.id}/rn-receipt-android-1`;
  const good = github.files[name];
  for (const change of [
    { result: 'unknown' },
    { platform: 'ios' },
    { run: '1/1' },
    { source: 'main' },
  ]) {
    github.files[name] = { ...good, ...change };
    await stops(decide(context()), /does not confirm/u);
  }
});

test('no upload when the app has not changed, or goes back', async (t) => {
  const { repo, github, candidate, context } = createWorld(t);
  const at = NOW - 30 * HOUR;
  github.addDelivery({ source: candidate, at });
  await stops(decide(context()), /has not changed since/u);
  const next = repo.commit({ 'apps/web/page.tsx': '1\n' });
  await stops(decide(context({ control: next })), /has not changed since/u);
  const newer = repo.screen('Three');
  assert.equal((await decide(context({ control: newer }))).source, newer);
  // Only an older commit has passed its checks.
  for (const commit of [next, newer])
    github.results[`${commit}:oxc-check.yaml`] = null;
  github.addDelivery({ source: next, at: at + HOUR });
  await stops(decide(context()), /not part of the new commit/u);
});

test('nothing starts while another run is not finished', async (t) => {
  const { github, context } = createWorld(t);
  for (const file of HISTORY_FILES)
    for (const status of ['queued', 'in_progress', 'waiting', 'pending']) {
      const run = github.addRun({ path: file, status, display_title: 'x' });
      await stops(decide(context()), /is not finished/u);
      github.runs = github.runs.filter(({ id }) => id !== run.id);
    }
  await decide(context());
});

test('only the one stuck run without jobs is ignored', async (t) => {
  assert.equal(STUCK_RUN, 52675373629);
  const { github, context } = createWorld(t);
  const run = github.addRun({
    id: STUCK_RUN,
    path: HISTORY_FILES[1],
    status: 'queued',
    display_title: 'Mobile Store Deployment (rn_internal_android)',
    created_at: '2027-01-01T00:00:00Z',
  });
  await decide(context());
  github.jobs[STUCK_RUN] = [{ name: 'any', steps: [] }];
  await stops(decide(context()), /52675373629 is not finished/u);
  github.jobs[STUCK_RUN] = [];
  run.status = 'in_progress';
  await stops(decide(context()), /is not finished/u);
  run.status = 'queued';
  run.id = STUCK_RUN + 1;
  await stops(decide(context()), /is not finished/u);
});

test('a start that did not end in an upload stops that platform only', async (t) => {
  const { repo, github, context } = createWorld(t);
  const at = NOW - 8 * HOUR;
  const { id } = github.addTimer({ source: repo.start, at });
  // The start got no answer and no delivery run exists.
  await stops(decide(context()), new RegExp(`run ${id}, did not end`, 'u'));
  await decide(context({ platform: 'ios' }));
  // The delivery run stopped before its upload.
  const run = github.addDelivery({ at: at + MINUTE, step: null, by: BOT });
  await stops(decide(context()), new RegExp(`run ${run.id}, did not`, 'u'));
  github.tags = [
    { name: `rn-store-read-android-${run.id}-absent`, sha: repo.start },
  ];
  await decide(context());
});

test('an empty history stops', async (t) => {
  const { github, context } = createWorld(t);
  const { runs } = github;
  for (const file of HISTORY_FILES) {
    github.runs = runs.filter(({ path }) => path !== file);
    await stops(decide(context()), /lists no run of/u);
  }
  // No upload of this platform is known, though the workflows did run.
  const [upload] = runs;
  assert(github.files[`${upload.id}/rn-receipt-android-1`]);
  github.runs = runs.slice(1);
  await stops(decide(context()), /No earlier upload for android/u);
  await decide(context({ platform: 'ios' }));
  // Without records the timer looks at its own runs, so they must be there.
  github.runs = runs.filter(({ path }) => path !== TIMER_FILE);
  await stops(decide(context()), /lists no run of/u);
});

test('a delivery without an upload stays open after its record is gone', async (t) => {
  const { repo, github, context } = createWorld(t);
  const at = NOW - 200 * 24 * HOUR;
  const run = github.addDelivery({ at, step: null, by: BOT });
  await stops(decide(context()), new RegExp(`run ${run.id}, did not`, 'u'));
  await decide(context({ platform: 'ios' }));
  github.tags = [
    { name: `rn-store-read-android-${run.id}-absent`, sha: repo.start },
  ];
  await decide(context());
});

test('a start without a delivery stays open after its record is gone', async (t) => {
  const { repo, github, context } = createWorld(t);
  // Older runs have smaller numbers.
  const { id } = github.addRun({
    id: 900,
    path: TIMER_FILE,
    event: 'schedule',
    created_at: new Date(NOW - 95 * 24 * HOUR).toISOString(),
  });
  const job = {
    name: 'Upload android when allowed',
    steps: [{ name: 'Record the start', conclusion: 'success' }],
  };
  github.jobs[id] = [job];
  await stops(decide(context()), new RegExp(`run ${id}, did not`, 'u'));
  await decide(context({ platform: 'ios' }));
  job.steps[0].conclusion = 'skipped';
  await decide(context());
  job.steps[0].conclusion = 'failure';
  await stops(decide(context()), new RegExp(`run ${id}, did not`, 'u'));
  // A tag settles only the run it names: not with a digit too many, not for a
  // run that is not listed, that was off or that has another platform.
  const off = github.runs.find(({ path }) => path === TIMER_FILE);
  assert(off.id > id);
  for (const name of [
    `android-${id}0`,
    `android-${id + 1}`,
    `android-${off.id}`,
    `ios-${id}`,
  ]) {
    github.tags = [{ name: `rn-store-read-${name}-absent`, sha: repo.start }];
    await stops(decide(context()), new RegExp(`run ${id}, did not`, 'u'));
  }
  github.tags = [
    { name: `rn-store-read-android-${id}-absent`, sha: repo.start },
  ];
  await decide(context());
});

test('a search for an old start ends, and a person can settle it', async (t) => {
  const { repo, github, context } = createWorld(t);
  const old = new Date(NOW - 100 * 24 * HOUR).toISOString();
  for (let id = 900; id > 799; id--)
    github.addRun({
      id,
      path: TIMER_FILE,
      event: 'schedule',
      created_at: old,
    });
  await stops(decide(context()), /too old to be found/u);
  github.tags = [{ name: `rn-store-read-android-900-absent`, sha: repo.start }];
  await decide(context());
});

test('the newest delivery of the timer counts without its record', async (t) => {
  const { github, context } = createWorld(t);
  github.addDelivery({ at: NOW - 5 * MINUTE, step: null, by: BOT });
  await stops(decide(context()), /already has a start/u);
});

test('several runs from one start stop', async (t) => {
  const { repo, github, context } = createWorld(t);
  const at = NOW - 8 * HOUR;
  github.addTimer({ source: repo.start, at });
  for (const minutes of [1, 2])
    github.addDelivery({
      source: repo.start,
      at: at + minutes * MINUTE,
      by: BOT,
    });
  await stops(decide(context()), /led to several runs/u);
});

test('every attempt of a run counts', async (t) => {
  const { repo, github, context } = createWorld(t);
  const run = github.addDelivery({ source: repo.start, at: NOW - 30 * HOUR });
  const [job] = github.jobs[run.id];
  const [step] = job.steps;
  const attempt = (number, conclusion) => ({
    ...job,
    run_attempt: number,
    steps: [{ ...step, conclusion }],
  });
  // The last attempt did not reach the upload, an earlier one did.
  github.jobs[run.id] = [attempt(1, 'failure'), attempt(2, 'skipped')];
  await stops(decide(context()), /unclear result/u);
});

test('a required check counts only from its own app', async (t) => {
  const { github, candidate, context } = createWorld(t);
  github.app = 1;
  await stops(decide(context()), /passed every required check/u);
  github.app = 15368;
  assert.equal((await decide(context())).source, candidate);
});

test('a period takes one start, even without an upload', async (t) => {
  const { repo, github, context } = createWorld(t);
  github.addTimer({ source: repo.start, at: NOW - 5 * MINUTE });
  await stops(decide(context()), /already has a start/u);
  await decide(context({ platform: 'ios' }));
});

test('records of a fork or another branch do not count', async (t) => {
  const { repo, github, context } = createWorld(t);
  github.addTimer({ source: repo.start });
  const [{ workflow_run: run }] = github.artifacts;
  run.head_repository_id = 8;
  await decide(context());
  run.head_repository_id = run.repository_id;
  run.head_branch = 'other';
  await decide(context());
});

test('the start is asked for once, and only with the stored record', async (t) => {
  const { github, candidate, context } = createWorld(t);
  const run = (values) => start(context({ source: candidate, ...values }));
  await stops(run(), /only record/u);
  const { id: runId } = github.addTimer({ source: candidate });
  await stops(run(), /only record/u);
  await stops(run({ runId, hold: 'no' }), /exact go value/u);
  // A delivery that began after the decision.
  const other = github.addDelivery({ step: null, status: 'queued' });
  await stops(run({ runId }), /is not finished/u);
  github.runs = github.runs.filter(({ id }) => id !== other.id);
  assert.equal(github.dispatches.length, 0);

  github.dispatchStatus = 500;
  await stops(run({ runId }), /not repeated/u);
  assert.equal(github.dispatches.length, 1);

  github.dispatchStatus = 204;
  await stops(run({ runId }), /did not appear/u);
  assert.equal(github.dispatches.length, 2);

  let created;
  github.onDispatch = () => {
    created = github.addDelivery({ step: null, by: BOT, status: 'queued' });
  };
  assert.equal(await run({ runId }), created.id);
  assert.deepEqual(github.dispatches.at(-1), {
    file: 'mobile-rn-internal-delivery.yaml',
    ref: 'main',
    inputs: {
      mode: 'rn_internal_android',
      upload: 'true',
      expected_sha: candidate,
      timer_run: String(runId),
    },
  });
});

test('the timer answers a waiting upload and reports how it ended', async (t) => {
  const { github, candidate, context } = createWorld(t);
  const run = github.addDelivery({ by: BOT, status: 'in_progress' });
  const [job] = github.jobs[run.id];
  const [upload] = job.steps;
  const wait = {
    name: WAIT_STEP,
    status: 'in_progress',
    started_at: new Date(github.now).toISOString(),
  };
  job.steps = [wait];
  const watch = () =>
    follow(context({ source: candidate, deliveryRun: run.id }));
  github.onDispatch = () => {
    run.status = 'completed';
    job.steps = [upload];
  };
  const waiting = github.now;
  await watch();
  // Never so early that the upload has not asked yet.
  assert(github.now - waiting >= 30_000);
  assert.deepEqual(
    github.dispatches.map(({ file, inputs }) => [file, inputs]),
    [
      [
        'mobile-rn-internal-hold.yaml',
        {
          delivery_run: String(run.id),
          platform: 'android',
          source: candidate,
          number: '1',
        },
      ],
    ]
  );
  assert.match(
    goTitle({
      platform: 'android',
      source: candidate,
      deliveryRun: run.id,
      number: 1,
    }),
    new RegExp(`^Upload go 1 for android ${candidate} in run ${run.id}$`, 'u')
  );
  upload.conclusion = 'failure';
  await stops(watch(), /unclear result/u);
  job.conclusion = 'skipped';
  await stops(watch(), /stopped before the upload/u);
  // It never asks more often than the upload can use.
  github.onDispatch = null;
  github.dispatches.length = 0;
  run.status = 'in_progress';
  job.steps = [wait];
  await stops(watch(), /did not end in time/u);
  assert.equal(github.dispatches.length, 3);
});

test('the changed screen is what the timer sends', async (t) => {
  const { repo, context } = createWorld(t);
  const { source, approved } = await decide(context());
  assert.equal(
    repo.run('diff', '--name-only', approved, source, '--', 'apps'),
    SCREEN
  );
});
