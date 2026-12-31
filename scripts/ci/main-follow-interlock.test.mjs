import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  BUSY_WORKFLOWS,
  HISTORY_LIMIT,
  interlock,
  READ_WAITS_MS,
  repeatRead,
  repeatReadAsync,
  STUCK_AFTER_HOURS,
} from './main-follow-interlock.mjs';

const env = {
  GITHUB_REPOSITORY: 'tutur3u/platform',
  GITHUB_REF: 'refs/heads/main',
  GITHUB_RUN_ATTEMPT: '1',
  GITHUB_EVENT_NAME: 'schedule',
};
const manual = { ...env, GITHUB_EVENT_NAME: 'workflow_dispatch' };
const recover = {
  ...manual,
  RECOVER_RUN: '17',
  RECOVER_REASON: 'Verified publisher stopped',
};
const STATUSES = ['in_progress', 'queued', 'waiting', 'pending', 'requested'];
const CLAIM = 'Claim and validate catalog dispatches (no deploy key)';
const tagJob = (conclusion, claim) => ({
  name: 'tag-and-dispatch',
  status: 'completed',
  conclusion,
  steps: claim ? [{ name: CLAIM, conclusion: claim }] : [],
});
const started = tagJob('failure', 'success');
const history = (conclusion, busy, file) => (url) => {
  if (url.includes('/jobs?')) return { jobs: [started], total_count: 1 };
  const runs = url.includes('main-follow-driver')
    ? [{ id: 17, status: 'completed', head_branch: 'main', conclusion }]
    : busy &&
        url.includes('status=' + busy) &&
        (!file || url.includes('/' + file + '/'))
      ? [{ id: 18, run_started_at: new Date().toISOString() }]
      : [];
  return { workflow_runs: runs, total_count: runs.length };
};

test('failure survives coordinator cleanup and only the exact manual recovery opens the next release', () => {
  for (const conclusion of ['failure', 'cancelled', 'timed_out']) {
    const read = history(conclusion);
    for (const inputs of [
      env,
      manual,
      { ...recover, RECOVER_RUN: '16' },
      { ...recover, RECOVER_REASON: '  ' },
      { ...recover, GITHUB_EVENT_NAME: 'schedule' },
    ])
      assert.throws(() => interlock(inputs, read));
    assert.equal(interlock(recover, read), null);
  }
  assert.throws(() => interlock(recover, history('success')));
  assert.throws(() => interlock(env, () => ({})));
  assert.throws(() =>
    interlock({ ...env, GITHUB_RUN_ATTEMPT: '2' }, history('success'))
  );
  assert.equal(interlock(env, history('success')), null);
});

test('only a failed run that started nothing lets the next hour continue', () => {
  const plan = { name: 'plan-and-enqueue', status: 'completed' };
  // Newest first: a list of [conclusion, jobs of that run].
  const read = (list) => (url) => {
    const runs = list.map(([conclusion], index) => ({
      id: 100 - index,
      status: 'completed',
      head_branch: 'main',
      conclusion,
    }));
    const id = /runs\/(\d+)\/jobs\?filter=all/u.exec(url)?.[1];
    if (id) {
      const jobs = list[100 - Number(id)][1];
      return { jobs, total_count: jobs.length };
    }
    const found = url.includes('main-follow-driver') ? runs : [];
    return { workflow_runs: found, total_count: found.length };
  };
  const nothing = ['failure', [plan, tagJob('skipped')]];
  const beforeClaim = ['failure', [tagJob('failure', 'skipped')]];
  const good = ['success', []];
  for (const list of [
    [nothing, good],
    [beforeClaim, good],
    [nothing, beforeClaim, nothing, good, ['failure', [started]]],
    [nothing],
    // The coordinator confirmed the failure of one app, so the run is settled.
    [['failure', [tagJob('success', 'success')]], good],
    [nothing, ['failure', [tagJob('success', 'success')]], good],
  ])
    for (const start of [env, manual])
      assert.equal(interlock(start, read(list)), null);

  for (const jobs of [
    [started],
    [tagJob('failure', 'failure')],
    [tagJob('cancelled')],
    [{ ...tagJob('skipped'), status: 'in_progress' }],
    // An earlier attempt of the same run counts too.
    [tagJob('skipped'), started],
    [tagJob('success', 'success'), started],
    [plan],
    [],
  ])
    for (const list of [
      [['failure', jobs], good],
      [nothing, nothing, ['failure', jobs], good],
    ]) {
      assert.throws(
        () => interlock(env, read(list)),
        /Reconcile and acknowledge driver run 100/u
      );
      const exact = { ...recover, RECOVER_RUN: '100' };
      assert.equal(interlock(exact, read(list)), null);
    }

  // Without a known good end the search does not guess.
  const many = Array(HISTORY_LIMIT).fill(nothing);
  assert.throws(() => interlock(env, read(many)), /Reconcile/u);
  assert.throws(() =>
    interlock(env, (url) =>
      url.includes('/jobs?') ? { message: 'x' } : read([nothing, good])(url)
    )
  );
});

test('a read is tried three times over three minutes', async () => {
  assert.deepEqual(READ_WAITS_MS, [60_000, 120_000]);
  for (const repeat of [repeatRead, repeatReadAsync])
    for (const failures of [0, 1, 2, 3]) {
      const waits = [];
      let tries = 0;
      const run = async () =>
        repeat(
          () => {
            tries += 1;
            if (tries <= failures) throw new Error('no answer ' + tries);
            return 'read';
          },
          (ms) => {
            waits.push(ms);
          }
        );
      if (failures === 3) await assert.rejects(run(), /no answer 3/u);
      else assert.equal(await run(), 'read');
      assert.equal(tries, Math.min(failures + 1, 3));
      assert.deepEqual(waits, READ_WAITS_MS.slice(0, failures));
    }
});

test('an active app, website or database run makes a start wait without failing', () => {
  assert.deepEqual(BUSY_WORKFLOWS, [
    'serving-workers-production.yaml',
    'satellite-workers-production.yaml',
    'wave1-native-production.yaml',
    'tasks-cloudflare.yaml',
    'mastermind-cloudflare.yaml',
    'web-opennext.yaml',
    'web-vinext-families-publish.yaml',
    'deploy-coordinator-cloudflare.yaml',
    'meet-cloudflare.yaml',
    'meet-realtime-cloudflare.yaml',
    'supabase-production.yaml',
  ]);
  for (const file of BUSY_WORKFLOWS)
    for (const status of STATUSES)
      for (const start of [env, manual])
        assert.equal(
          interlock(start, history('success', status, file)),
          file + ' 18'
        );
});

test('an active run never hides or settles an earlier failure', () => {
  for (const status of STATUSES) {
    assert.throws(
      () => interlock(recover, history('failure', status)),
      /Publisher active/u
    );
    assert.throws(
      () => interlock(env, history('failure', status)),
      /Reconcile and acknowledge/u
    );
  }
});

test('a run that never ends fails the start instead of waiting forever', () => {
  const now = Date.parse('2026-12-31T12:00:00Z');
  const start = (...hours) => {
    const workflow_runs = hours.map((h, index) => ({
      id: 20 + index,
      // A rerun keeps the time of the first attempt here.
      created_at: '2020-01-01T00:00:00Z',
      run_started_at: h && new Date(now - h * 3_600_000).toISOString(),
    }));
    const idle = history('success');
    return interlock(
      env,
      (url) =>
        url.includes('wave1') && url.includes('status=waiting')
          ? { workflow_runs, total_count: workflow_runs.length }
          : idle(url),
      now
    );
  };
  assert.equal(STUCK_AFTER_HOURS, 4);
  assert.equal(start(3.9), 'wave1-native-production.yaml 20');
  assert.throws(
    () => start(4),
    /Active for more than 4 hours: wave1-native-production\.yaml 20/u
  );
  // A newer run does not hide the stuck one.
  assert.throws(() => start(1, 30), /wave1-native-production\.yaml 21/u);
  assert.throws(() => start(null), /Unreadable start/u);
});

test('a stuck run is found behind another active workflow', () => {
  const read = (url) => {
    const old = url.includes('supabase-production');
    const busy = old || url.includes('serving-workers');
    if (!busy || !url.includes('status=queued')) return history('success')(url);
    const run_started_at = old
      ? '2020-01-01T00:00:00Z'
      : new Date().toISOString();
    return { workflow_runs: [{ id: 30, run_started_at }], total_count: 1 };
  };
  assert.throws(() => interlock(env, read), /hours: supabase-production/u);
});

test('runs that only check do not count as active', () => {
  const onlyByHand = [
    'tasks-cloudflare.yaml',
    'mastermind-cloudflare.yaml',
    'deploy-coordinator-cloudflare.yaml',
    'meet-cloudflare.yaml',
    'meet-realtime-cloudflare.yaml',
    'supabase-production.yaml',
  ];
  const seen = [];
  const read = (url) => {
    seen.push(url);
    return history(
      'success',
      url.includes('event=workflow_dispatch') ? '' : 'in_progress',
      'supabase-production.yaml'
    )(url);
  };
  assert.equal(interlock(env, read), null);
  for (const file of BUSY_WORKFLOWS) {
    const checks = seen.filter((url) => url.includes('/' + file + '/'));
    assert.equal(checks.length, STATUSES.length);
    for (const url of checks)
      assert.equal(
        url.includes('event=workflow_dispatch'),
        onlyByHand.includes(file),
        url
      );
  }
});

test('once an app is queued, only an hourly start may stop quietly', () => {
  const read = history('success', 'queued', 'web-opennext.yaml');
  const queued = { APP_QUEUED: 'true' };
  assert.equal(interlock({ ...env, ...queued }, read), 'web-opennext.yaml 18');
  assert.throws(
    () => interlock({ ...manual, ...queued }, read),
    /Publisher active: web-opennext\.yaml 18/u
  );
  assert.equal(interlock({ ...manual, ...queued }, history('success')), null);
});

test('an unreadable busy check fails instead of counting as idle', () => {
  const read = history('success');
  assert.throws(() =>
    interlock(env, (url) =>
      url.includes('supabase-production') ? { message: 'x' } : read(url)
    )
  );
});

test('the workflow does nothing after a busy answer', () => {
  const root = path.resolve(import.meta.dirname, '..', '..');
  const yaml = fs.readFileSync(
    path.join(root, '.github/workflows/main-follow-driver.yaml'),
    'utf8'
  );
  for (const file of BUSY_WORKFLOWS)
    assert.ok(fs.existsSync(path.join(root, '.github/workflows', file)), file);
  assert.match(yaml, /busy: \$\{\{ steps\.interlock\.outputs\.busy \}\}/u);
  const due = yaml.slice(
    yaml.indexOf('  check-due:'),
    yaml.indexOf('  plan-and-enqueue:')
  );
  assert.match(due, /needs\.github-stop\.outputs\.busy != 'true'/u);
  const steps = yaml
    .slice(
      yaml.indexOf('      - id: recheck\n'),
      yaml.indexOf('  name-failed-app:\n')
    )
    .split(/\n(?= {6}- )/u);
  assert.equal(steps.length, 5);
  assert.match(steps[0], /APP_QUEUED: "true"/u);
  // The search for a started release depends on these two names.
  assert.match(yaml, /^ {2}tag-and-dispatch:$/mu);
  assert.ok(steps[1].includes('name: ' + CLAIM + '\n'));
  assert.equal(yaml.split('APP_QUEUED').length, 2);
  for (const step of steps.slice(1))
    assert.match(
      step,
      step.includes('id: confirm-or-fail')
        ? /if: always\(\) && steps\.claim-and-plan\.outcome == 'success'/u
        : /if: steps\.recheck\.outputs\.busy != 'true'/u
    );
});
