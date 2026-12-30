import assert from 'node:assert/strict';
import test from 'node:test';
import {
  approvalFile,
  BOT,
  HOLD_GO,
  STUCK_RUN,
  Stop,
  TARGETS,
} from './facts.mjs';
import { goTitle, waitForGo } from './go.mjs';
import { guard } from './guard.mjs';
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

/** A delivery that the timer started, and what its two guards see. */
function createDelivery(t, platform = 'android') {
  const world = createWorld(t);
  const { repo, github, candidate, context } = world;
  const timer = github.addTimer({ platform, source: candidate });
  github.now += MINUTE;
  const run = github.addDelivery({
    platform,
    by: BOT,
    step: null,
    status: 'in_progress',
  });
  const env = {
    MOBILE_MODE: TARGETS[platform].mode,
    SOURCE_SHA: candidate,
    MOBILE_RN_UPLOAD: 'true',
    INTERNAL_GROUP: 'Internal',
    HOLD: HOLD_GO,
    TIMER_RUN: String(timer.id),
    GITHUB_RUN_ID: String(run.id),
    GITHUB_SHA: repo.run('rev-parse', 'HEAD'),
    GITHUB_ACTOR: BOT,
    GITHUB_TRIGGERING_ACTOR: BOT,
    GITHUB_EVENT_NAME: 'workflow_dispatch',
    GITHUB_REF: 'refs/heads/main',
    GITHUB_RUN_ATTEMPT: '1',
  };
  const check = (changes = {}, { upload, ...values } = {}) =>
    guard(context({ env: { ...env, ...changes }, ...values }), { upload });
  const title = (number, more = {}) =>
    goTitle({
      platform,
      source: candidate,
      deliveryRun: run.id,
      number,
      ...more,
    });
  return { ...world, timer, run, env, check, title };
}

test('a proven start passes on both platforms', async (t) => {
  for (const platform of ['android', 'ios']) {
    const { check, candidate, repo } = createDelivery(t, platform);
    assert.deepEqual(await check(), {
      platform,
      source: candidate,
      approved: repo.start,
    });
  }
});

test('a start by the bot without the timer or by a person stops', async (t) => {
  const { check, github, run } = createDelivery(t);
  await stops(check({ TIMER_RUN: '' }), /number is invalid/u);
  await stops(check({ TIMER_RUN: undefined }), /number is invalid/u);
  for (const name of ['GITHUB_ACTOR', 'GITHUB_TRIGGERING_ACTOR'])
    for (const account of ['vhpx', 'someone', 'github-actions', ''])
      await stops(check({ [name]: account }), /not a start by the timer/u);
  // GitHub itself names another person for this run.
  run.actor = { login: 'someone' };
  await stops(check(), /not the only run that the timer started/u);
  assert.equal(github.dispatches.length, 0);
});

test('a made-up run number stops', async (t) => {
  const { check, github, run } = createDelivery(t);
  for (const number of ['0', '-1', '1e3', ' 1', '1/../2', 'abc'])
    await stops(check({ TIMER_RUN: number }), /number is invalid/u);
  await stops(check({ TIMER_RUN: '99' }), /GitHub answered 404/u);
  await stops(check({ TIMER_RUN: String(run.id) }), /is a run of the timer/u);
  const { id } = github.addRun({
    path: '.github/workflows/mobile-rn-internal-timer.yaml',
    event: 'schedule',
    status: 'in_progress',
  });
  await stops(check({ TIMER_RUN: String(id) }), /newest record/u);
});

test('a timer run that is not the scheduled first attempt of today stops', async (t) => {
  const { check, timer } = createDelivery(t);
  const good = { ...timer };
  for (const [change, fact] of [
    [{ created_at: '2027-01-04T05:10:00Z' }, /is from today/u],
    [{ created_at: '2027-01-04T16:59:00Z' }, /is from today/u],
    [{ created_at: 'soon' }, /is from today/u],
    [{ run_attempt: 2 }, /is a first attempt/u],
    [{ head_branch: 'other' }, /ran on main/u],
    [{ event: 'workflow_dispatch' }, /started by its schedule/u],
    [{ status: 'completed' }, /still running/u],
    [{ status: 'queued' }, /still running/u],
    [{ path: '.github/workflows/other.yaml' }, /a run of the timer/u],
    [{ head_repository: { id: 8 } }, /belongs to this repository/u],
  ]) {
    Object.assign(timer, good, change);
    await stops(check(), fact);
  }
  Object.assign(timer, good);
  await check();
});

test('a second attempt or a branch of the delivery stops', async (t) => {
  const { check } = createDelivery(t);
  await stops(check({ GITHUB_RUN_ATTEMPT: '2' }), /first attempt/u);
  await stops(check({ GITHUB_REF: 'refs/heads/other' }), /run on main/u);
  await stops(check({ GITHUB_EVENT_NAME: 'push' }), /start by the timer/u);
});

test('only the internal targets, the group Internal and an upload pass', async (t) => {
  const { check } = createDelivery(t);
  for (const mode of ['release', 'production', 'rn_internal', ''])
    await stops(check({ MOBILE_MODE: mode }), /internal targets/u);
  await stops(check({ INTERNAL_GROUP: 'Team' }), /the group Internal/u);
  await stops(check({ INTERNAL_GROUP: undefined }), /the group Internal/u);
  await stops(check({ MOBILE_RN_UPLOAD: 'false' }), /not an upload/u);
});

test('the record must name this platform, commit, period and run', async (t) => {
  const { check, github, timer, repo } = createDelivery(t);
  const name = `${timer.id}/rn-timer-attempt-android`;
  const good = github.files[name];
  for (const [change, fact] of [
    [{ platform: 'ios' }, /another platform/u],
    [{ source: repo.start }, /another commit/u],
    [{ period: '2027-01-05 3' }, /another period/u],
    [{ run: 1 }, /another run/u],
  ]) {
    github.files[name] = { ...good, ...change };
    await stops(check(), fact);
  }
  github.files[name] = good;
  await stops(check({ SOURCE_SHA: repo.start }), /another commit/u);
  await stops(
    check({ MOBILE_MODE: 'rn_internal_ios' }),
    /newest record for this platform/u
  );
});

test('one record leads to one delivery only', async (t) => {
  const { check, github, candidate } = createDelivery(t);
  const second = github.addDelivery({ by: BOT, step: null });
  await stops(check(), /only run that the timer started/u);
  github.runs = github.runs.filter(({ id }) => id !== second.id);
  github.addTimer({ source: candidate, at: NOW - MINUTE });
  await stops(check(), /more than one record/u);
});

test('the delivery repeats the check and does not trust the timer', async (t) => {
  const { check, github, repo, candidate } = createDelivery(t);
  for (const HOLD of [undefined, 'off', HOLD_GO.toUpperCase()])
    await stops(check({ HOLD }), /MOBILE_RN_INTERNAL_TIMER/u);
  github.results = { [`${candidate}:type-check.yaml`]: 'failure' };
  await stops(check(), /type-check\.yaml has not passed/u);
  github.results = {};
  const control = repo.commit({ [CHECK]: 'export const a = 1;\n' });
  await stops(check({ GITHUB_SHA: control }), /need an approval/u);
  const side = repo.commit({ [SCREEN]: '1\n' }, { publish: false });
  await stops(check({ SOURCE_SHA: side }), /commit is not on main/u);
});

test('an upload that another run started meanwhile stops', async (t) => {
  const { check, github, repo } = createDelivery(t);
  const other = github.addDelivery({ source: repo.start });
  await stops(check(), /already started an upload/u);
  other.status = 'in_progress';
  await stops(check(), /is not finished/u);
  // A run that waits behind this one starts after it.
  other.status = 'queued';
  github.jobs[other.id] = [];
  await check();
});

test('the upload passes with one fresh go for exactly this run', async (t) => {
  const { check, github, title } = createDelivery(t);
  github.now += 40 * MINUTE;
  github.addGo(title(1));
  await check({}, { upload: true });
});

test('a go that is not the one asked for stops', async (t) => {
  const refuse = async (values, more, reason = /not the go/u) => {
    const { check, github, title } = createDelivery(t);
    const at = new Date(github.now).toISOString();
    github.addGo(title(1, more), { created_at: at, ...values });
    await stops(check({}, { upload: true }), reason);
  };
  await refuse({}, { platform: 'ios' });
  await refuse({}, { source: 'a'.repeat(40) });
  await refuse({}, { number: 4 });
  await refuse({ head_branch: 'other' });
  await refuse({ event: 'push' });
  await refuse({ run_attempt: 2 });
  await refuse({ actor: { login: 'someone' } });
  await refuse({ triggering_actor: { login: 'vhpx' } });
  // Created before this upload asked.
  await refuse({ created_at: new Date(NOW).toISOString() });
  for (const conclusion of ['failure', 'cancelled', 'timed_out', 'skipped'])
    await refuse({ conclusion }, {}, /did not give a go/u);
  // A go for another delivery is no answer at all.
  await refuse({}, { deliveryRun: 1 }, /No fresh go came in time/u);
});

test('a go that comes during the repeated check counts', async (t) => {
  const { check, github, title, context } = createDelivery(t);
  const { asked } = context();
  github.now += 40_000;
  github.addGo(title(1));
  github.now += 40_000;
  await check({}, { upload: true, asked });
  for (const wrong of [undefined, Number.NaN, 0, github.now + MINUTE])
    await stops(check({}, { upload: true, asked: wrong }), /unknown when/u);
});

test('the same go does not count twice', async (t) => {
  const { check, github, title } = createDelivery(t);
  github.addGo(title(1));
  github.addGo(title(1));
  await stops(check({}, { upload: true }), /not the go/u);
});

test('an old go needs a new one, and no answer stops', async (t) => {
  const { check, github, title, context, run, candidate } = createDelivery(t);
  await stops(check({}, { upload: true }), /No fresh go came in time/u);
  const target = {
    platform: 'android',
    source: candidate,
    deliveryRun: run.id,
  };
  const requested = github.now;
  const late = github.addGo(title(1), { status: 'in_progress' });
  let polls = 0;
  await waitForGo(github.client, target, {
    ...context(),
    pause: async (ms) => {
      github.now += ms;
      if (++polls === 27) late.status = 'completed';
      if (polls === 31) github.addGo(title(2));
    },
  });
  assert(github.now - requested >= 5 * MINUTE);
});

test('an approval that changes while the go is on its way stops', async (t) => {
  const { check, github, title, repo } = createDelivery(t);
  github.addGo(title(1), { status: 'in_progress' });
  const { client } = github;
  const { all } = client;
  client.all = async (...request) => {
    if (request[0].includes('internal-hold')) {
      github.runs.at(-1).status = 'completed';
      repo.commit({ [approvalFile('android')]: null }, { publish: false });
    }
    return all(...request);
  };
  await stops(check({}, { upload: true }), /No commit is approved/u);
});

test('another approved commit while the go is on its way stops', async (t) => {
  const { check, github, title, repo, candidate } = createDelivery(t);
  github.addGo(title(1));
  const { client } = github;
  const { all } = client;
  client.all = async (...request) => {
    if (request[0].includes('internal-hold')) {
      repo.commit(
        { [approvalFile('android')]: repo.approval(candidate) },
        { publish: false }
      );
    }
    return all(...request);
  };
  await stops(check({}, { upload: true }), /approval changed during this run/u);
});

test('the delivery repeats the proof of the approval', async (t) => {
  const { check, github, repo } = createDelivery(t);
  const change = repo.run(
    'log',
    '-1',
    '--format=%H',
    '--',
    approvalFile('android')
  );
  github.pulls[change] = [];
  await stops(check(), /own merged pull request/u);
});

test('the delivery needs a commit that testers do not have', async (t) => {
  const { check, github, candidate } = createDelivery(t);
  github.addDelivery({ source: candidate, at: NOW - 30 * HOUR });
  await stops(check(), /has not changed since/u);
});

test('a go of another workflow stops', async (t) => {
  const { check, github, title } = createDelivery(t);
  const go = github.addGo(title(1));
  const { client } = github;
  const { all } = client;
  client.all = async (...request) =>
    request[0].includes('internal-hold')
      ? [{ ...go, path: '.github/workflows/other.yaml' }]
      : all(...request);
  await stops(check({}, { upload: true }), /not the go/u);
});

test('the stuck run does not block a delivery, a real one does', async (t) => {
  const { check, github } = createDelivery(t);
  const run = github.addRun({
    id: STUCK_RUN,
    path: '.github/workflows/mobile-deploy-stores.yaml',
    display_title: 'Mobile Store Deployment (rn_internal_android)',
    status: 'queued',
    created_at: new Date(NOW - 48 * HOUR).toISOString(),
  });
  await check();
  run.status = 'in_progress';
  await stops(check(), /is not finished/u);
});
