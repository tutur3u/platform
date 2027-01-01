import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, test } from 'node:test';
import {
  habitsServer,
  secondDeviceNoticed,
  WORKSPACES,
} from './habits-server.mjs';
import { crashesIn, crashSummary } from './crash-summary.mjs';
import { REPORT_MS } from './ios.mjs';
import { judge, judgeRecordings } from './judge.mjs';
import { pointToStandIn, REPLACED } from './point-to-stand-in.mjs';
import { startRecorder } from './recorder.mjs';
import { shownGarden } from './show-habits.mjs';
import { LISTS, PEOPLE, startStandIn } from './stand-in.mjs';
import { startStandInThread } from './stand-in-thread.mjs';

const { readWorkflow } = createRequire(import.meta.url)(
  '../ci/workflow-yaml-test-helper'
);
const APP = 'apps/mobile-react-native';
const HERE = 'scripts/mobile-account-check';
const read = (file) => readFileSync(file, 'utf8');

// A server that a failed test left open would keep the whole run waiting.
const servers = [];
const opened = (server) => {
  servers.push(server);
  return server;
};
afterEach(async () => {
  for (const server of servers.splice(0)) await server.stop();
});

/** Plays the app; `keep` leaves the first list on screen during the wait. */
async function play({ mixUp = false, keep = false } = {}) {
  const server = opened(await startStandIn({ port: 0, mixUp, holdMs: 40 }));
  const call = (path, { token, ...options } = {}) =>
    fetch(`http://127.0.0.1:${server.port}${path}`, {
      ...options,
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
  const readings = { first: [], second: [], restart: [] };
  const show = (phase, text) => readings[phase].push({ at: Date.now(), text });
  const signIn = async ({ email }, captchaToken = 'stand-in-token') =>
    call('/api/v1/auth/password-login', {
      method: 'POST',
      body: JSON.stringify({ email, password: 'x', captchaToken }),
    });
  const lists = async (token) => {
    const answers = await Promise.all(
      LISTS.map((path) => call(path, { token }))
    );
    for (const answer of answers) {
      assert.match(answer.headers.get('cache-control'), /max-age=60/);
      assert.equal(answer.headers.get('vary'), null);
    }
    const [workspaces, tasks] = await Promise.all(answers.map((a) => a.json()));
    return `${workspaces[0].name}\n${tasks.upcoming[0].name}`;
  };

  assert.equal((await signIn(PEOPLE.first, '')).status, 401);
  const first = (await (await signIn(PEOPLE.first)).json()).session;
  const firstList = await lists(first.access_token);
  show('first', firstList);
  await call('/auth/v1/logout?scope=local', {
    method: 'POST',
    token: first.access_token,
  });
  await new Promise((resolve) => setTimeout(resolve, 5));

  const second = (await (await signIn(PEOPLE.second)).json()).session;
  assert.notEqual(second.user.id, first.user.id);
  show('second', 'Email');
  const waiting = lists(second.access_token);
  await new Promise((resolve) => setTimeout(resolve, 20));
  show('second', keep ? firstList : 'Loading');
  show('second', await waiting);

  const again = await call('/auth/v1/token?grant_type=refresh_token', {
    method: 'POST',
    body: JSON.stringify({ refresh_token: second.refresh_token }),
  });
  const refreshed = await again.json();
  assert.equal(refreshed.user.id, second.user.id);
  const restarted = await lists(refreshed.access_token);
  for (const text of ['', 'Loading', restarted]) show('restart', text);
  assert.equal((await call(LISTS[0])).status, 401);
  return { log: server.log, readings };
}

test('two separate lists pass, and mixed-up or old lists are noticed', async () => {
  const good = await play();
  const verdict = judge(good);
  assert.deepEqual(verdict.problems, []);
  assert.deepEqual(verdict.unproven, []);
  assert(verdict.seconds > 0 && verdict.seconds < 60);
  assert(verdict.signInSeconds > 0);
  assert(verdict.signInSeconds < verdict.seconds);

  const mixedUp = judge(await play({ mixUp: true })).problems.join('\n');
  for (const where of ['after signing in', 'after a restart'])
    assert.match(
      mixedUp,
      new RegExp(
        `first person's text was on the second person's screen ${where}`
      )
    );
  // The last screen is right; only one reading in between is not.
  assert.deepEqual(judge(await play({ keep: true })).problems, [
    "The first person's text was on the second person's screen after signing in",
  ]);
});

test('the server answers while the driver blocks its own thread', async () => {
  const server = await startStandInThread({ port: 0 });
  // Like adb in the Android driver, this lets nothing else run here.
  const answer = execFileSync(
    'curl',
    ['-sS', '--max-time', '10', `http://127.0.0.1:${server.port}${LISTS[0]}`],
    { encoding: 'utf8' }
  );
  assert.match(answer, /unknown/);
  await server.stop();
  assert.deepEqual(
    server.log.map(({ route }) => route),
    [`GET ${LISTS[0]}`]
  );
});

test('each missing part of the proof is named', async () => {
  const good = await play();
  const changed = (change) => {
    const copy = structuredClone(good);
    change(copy);
    const { problems, unproven } = judge(copy);
    return [...problems, ...unproven].join('\n');
  };
  const isList = (person, path) => (entry) =>
    entry.person === person && entry.route === `GET ${path}`;
  for (const [person, { word }] of Object.entries(PEOPLE))
    for (const path of LISTS)
      assert.match(
        changed((run) => {
          run.log = run.log.filter((entry) => !isList(person, path)(entry));
        }),
        new RegExp(`no request for ${path} from ${word}`)
      );
  assert.match(
    changed((run) => {
      run.readings.first = [{ at: 0, text: 'Zebra team' }];
    }),
    /first person did not see/
  );
  assert.match(
    changed((run) => {
      run.readings.first[0].text += '\nMountain team';
    }),
    /first person did not see/
  );
  for (const phase of ['second', 'restart']) {
    assert.match(
      changed((run) => run.readings[phase].push({ at: 0, text: 'Sign in' })),
      /did not see their own list/
    );
    assert.match(
      changed((run) => run.readings[phase].splice(0, 1)),
      /fewer than 3 times/
    );
  }
  assert.match(
    changed((run) => {
      run.readings.second[1].at = 0;
    }),
    /not read while/
  );
  assert.match(
    changed((run) => {
      for (const entry of run.log)
        if (entry.person === 'second') entry.at += 60_000;
    }),
    /within 60 seconds/
  );
  assert.match(
    changed((run) => {
      for (const entry of run.log) if (entry.scope) entry.scope = 'global';
    }),
    /not signed out/
  );
  assert.match(
    changed((run) => {
      for (const entry of run.log) if (entry.scope) entry.at += 60_000;
    }),
    /not signed out/
  );
  assert.notEqual(judge({ log: [], readings: {} }).problems.length, 0);
});

test('the recordings must show what they can show', () => {
  const words = (...list) => ({ words: list });
  const good = {
    'normal-1': words('zebra'),
    'normal-2': words('mountain'),
    'mixed-up-2': words('mountain', 'zebra'),
  };
  assert.deepEqual(judgeRecordings(good), []);
  for (const [name, found, problem] of [
    ['normal-1', words(), /first person's list was not readable/],
    ['normal-2', words(), /second person's list was not readable/],
    ['normal-2', words('mountain', 'zebra'), /^Wrong/],
    ['mixed-up-2', words('mountain'), /not noticed/],
  ]) {
    const problems = judgeRecordings({ ...good, [name]: found });
    assert.equal(problems.length, 1);
    assert.match(problems[0], problem);
  }
  assert.equal(judgeRecordings({}).length, 3);
});

test('the app can be pointed to the stand-in as it is, only on GitHub', () => {
  for (const change of REPLACED) {
    const source = read(`${APP}/${change.file}`);
    const changed = pointToStandIn(change, source);
    assert(changed.includes(change.to));
    assert.throws(() => pointToStandIn(change, changed), /Review/);
  }
  assert.equal(JSON.parse(read(`${APP}/package.json`)).main, 'index.tsx');
  const env = { PATH: process.env.PATH };
  for (const [command, args] of [
    [process.execPath, [`../../${HERE}/point-to-stand-in.mjs`]],
    ['bash', [`../../${HERE}/build.sh`, 'ios', '/nonexistent']],
  ]) {
    const run = spawnSync(command, args, { cwd: APP, encoding: 'utf8', env });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /only on GitHub/);
  }
});

test('both phones use IDs that the app has', () => {
  const sources = readdirSync(`${APP}/src`, { recursive: true })
    .filter((name) => /\.tsx?$/u.test(name))
    .map((name) => read(`${APP}/src/${name}`))
    .join('\n');
  const drivers = [`${HERE}/android.mjs`, `${HERE}/AccountCheckTests.swift`];
  for (const id of [
    'emailField',
    'passwordField',
    'signInButton',
    'openAccount',
    'signOutItem',
    'confirmSignOut',
  ]) {
    assert.match(sources, new RegExp(`testID="${id}"`, 'iu'), id);
    for (const file of drivers) assert(read(file).includes(id), id);
  }
  // The UI test repeats these, because Swift cannot import them.
  const swift = read(drivers[1]);
  for (const { word, email } of Object.values(PEOPLE)) {
    assert(swift.includes(`"${email}"`));
    assert(swift.includes(`"${word} plan"`));
  }
});

/** The phone of the habits check: it repeats an entry it got no answer for. */
async function logTwice(options) {
  const habits = habitsServer(options);
  const server = opened(
    await startStandIn({
      port: 0,
      answerFirst: habits.answer,
      onStep: (what, body) => habits.steps[what](body),
    })
  );
  const token = server.open('first').access_token;
  habits.connect(server.port, token);
  const call = (path, options) =>
    fetch(`http://127.0.0.1:${server.port}${path}`, {
      ...options,
      headers: { Authorization: `Bearer ${token}` },
    });
  const report = async (step, body) =>
    (await call(`/check/${step}`, { method: 'POST', body })).status;
  const today = new Date().toISOString().slice(0, 10);
  const trackers = '/api/v1/workspaces/own/habit-trackers';
  const log = () =>
    call(`${trackers}/water-own/entries`, {
      method: 'POST',
      body: JSON.stringify({
        entry_date: today,
        values: { value: 1 },
        idempotency_key: 'same',
      }),
    });
  return { call, habits, log, report, today, trackers };
}

test('the second device notices an entry that was added twice', async () => {
  const once = JSON.stringify({ ws: 'own', total: 1, count: 1 });
  for (const forgetKeys of [false, true]) {
    const phone = await logTwice({ forgetKeys });
    await phone.report('network', 'offline');
    await assert.rejects(phone.log());
    assert.equal(await phone.report('repeated'), 500);
    await phone.report('network', 'lossy');
    await assert.rejects(phone.log());
    await phone.report('network', 'online');
    assert.equal((await phone.log()).status, 201);
    assert.equal(await phone.report('repeated'), 204);
    assert.equal(
      await phone.report('second-sees', once),
      forgetKeys ? 500 : 204
    );
    assert.equal(secondDeviceNoticed(phone.habits.problems), forgetKeys);
  }
});

test('the second device is asked before the total on the phone', () => {
  const swift = read(`${HERE}/HabitsCheckTests.swift`);
  const lossy = swift.slice(swift.indexOf('report("network", "lossy")'));
  const asked = lossy.indexOf('secondSees("own", total: 7, count: 5)');
  const repeated = lossy.indexOf('report("repeated")');
  const shown = lossy.search(/sees\("\d+ \/ 20 glasses"\)/u);
  assert(repeated > 0 && repeated < asked && asked < shown);
  // A failure on the phone alone must not pass for the intended one.
  assert.equal(secondDeviceNoticed([]), false);
  assert.equal(
    secondDeviceNoticed(['Proves nothing: the phone never repeated an entry']),
    false
  );
});

test('an entry can be taken back, and an own list of entries is read', async () => {
  const { call, log, trackers } = await logTwice();
  const { entry } = await (await log()).json();
  const path = `${trackers}/water-own/entries`;
  const read = async () => (await call(path)).json();
  assert.deepEqual(await read(), { entries: [entry], next: null });
  await call(`${path}/${entry.id}`, { method: 'DELETE' });
  assert.deepEqual((await read()).entries, []);
  const again = await log();
  assert.equal(again.status, 409);
  assert.match((await again.json()).error, /since been removed/);
  assert.deepEqual((await read()).entries, []);
});

test('a settled key names its entry, or adds nothing any more', async () => {
  const { call, log, trackers } = await logTwice();
  const { entry } = await (await log()).json();
  const path = `${trackers}/water-own/entries`;
  const settle = async (key) =>
    (
      await call(`${path}/settle`, {
        method: 'POST',
        body: JSON.stringify({ idempotency_key: key }),
      })
    ).json();
  assert.deepEqual(await settle('same'), {
    entry,
    outcome: 'saved',
    is_own_version: true,
    revision: 1,
  });
  for (let again = 0; again < 2; again++) {
    const { entry: none, outcome } = await settle('never-sent');
    assert.deepEqual([none, outcome], [null, 'never_saved']);
  }
  const late = await call(path, {
    method: 'POST',
    body: JSON.stringify({
      entry_date: entry.entry_date,
      values: { value: 1 },
      idempotency_key: 'never-sent',
    }),
  });
  assert.equal(late.status, 409);
  assert.deepEqual((await (await call(path)).json()).entries, [entry]);
  await call(`${path}/${entry.id}`, { method: 'DELETE' });
  assert.equal((await settle('same')).outcome, 'removed');
});

test('the pictures have the totals that the UI test waits for', async () => {
  const { call, today, trackers } = await logTwice({ several: true });
  const list = await (await call(`${trackers}?today=${today}`)).json();
  const done = list.trackers.filter(
    ({ current_period_metrics: [{ success }] }) => success
  );
  assert.deepEqual(
    done.map(({ tracker }) => tracker.id),
    ['show-read']
  );
  assert.equal(list.trackers[0].current_member.current_period_total, 750);
});

test('the garden has the totals of each weekday', async () => {
  // Counted by hand. The app itself showed those of the Friday.
  const totals = {
    '2027-01-01': ['Level 3, 230 points', 'Level 3, 260 points'],
    '2027-01-02': ['Level 3, 270 points', 'Level 3, 280 points'],
    '2027-01-03': ['Level 3, 270 points', 'Level 3, 280 points'],
    // A new week, and with the mood a new level.
    '2027-01-04': ['Level 3, 290 points', 'Level 4, 300 points'],
    '2027-01-05': ['Level 3, 250 points', 'Level 3, 260 points'],
    '2027-01-06': ['Level 3, 230 points', 'Level 3, 240 points'],
    '2027-01-07': ['Level 3, 250 points', 'Level 3, 260 points'],
  };
  for (const [day, [before, after]] of Object.entries(totals))
    for (const time of ['00:00:00.000', '23:59:59.999']) {
      const now = Date.parse(`${day}T${time}Z`);
      assert.equal(shownGarden(now), before, day);
      assert.equal(shownGarden(now, { mood: 4 }), after, day);
      const { call } = await logTwice({ several: true, now });
      const answer = await call('/check-garden');
      assert.deepEqual(await answer.json(), { before, after });
    }
});

test('the totals of one day do not depend on the weekday', async () => {
  for (let day = 1; day <= 7; day++) {
    const today = `2027-01-0${day}`;
    const { call, trackers } = await logTwice({
      several: true,
      now: Date.parse(`${today}T12:00:00Z`),
    });
    const list = await (await call(`${trackers}?today=${today}`)).json();
    const done = list.trackers.filter(
      ({ current_period_metrics: [{ success }] }) => success
    );
    assert.deepEqual(
      done.map(({ tracker }) => tracker.id),
      ['show-read'],
      today
    );
    assert.equal(list.trackers[0].current_member.current_period_total, 750);
  }
});

test('a mood can be logged, taken back and logged again', async () => {
  const { call, today, trackers } = await logTwice({ several: true });
  const path = `${trackers}/show-mood/entries`;
  const entriesOfToday = async () =>
    (await (await call(path)).json()).entries.filter(
      ({ entry_date }) => entry_date === today
    );
  for (const idempotency_key of ['first', 'second']) {
    const added = await call(`${path}/if-absent`, {
      method: 'POST',
      body: JSON.stringify({
        entry_date: today,
        values: { rating: 4 },
        idempotency_key,
      }),
    });
    assert.equal(added.status, 201);
    const [entry, ...others] = await entriesOfToday();
    assert.deepEqual([entry.primary_value, others], [4, []]);
    await call(`${path}/${entry.id}`, { method: 'DELETE' });
    assert.deepEqual(await entriesOfToday(), []);
  }
});

test('the UI test waits longer than the work for one report takes', () => {
  const [, seconds] = /timeoutInterval = (\d+)/u.exec(
    read(`${HERE}/AccountCheckTests.swift`)
  );
  assert(Number(seconds) * 1000 >= REPORT_MS + 30_000);
});

const SIMULATOR = {
  bundleId: 'com.tuturuuu.app.mobile.dev',
  udid: '0000-TEST',
  since: Date.parse('2027-01-01T13:00:00Z'),
};
const ips = (change = {}, bundleID = SIMULATOR.bundleId) =>
  `${JSON.stringify({ bundleID, app_name: 'App', os_version: 'secret-os' })}\n${JSON.stringify(
    {
      procLaunch: '2027-01-01 13:00:00.0000 +0000',
      captureTime: '2027-01-01 13:26:41.1234 +0000',
      procPath:
        '/Users/secret/CoreSimulator/Devices/0000-TEST/data/App.app/App',
      crashReporterKey: 'secret-key',
      asi: { App: ['secret-text'] },
      exception: { type: 'EXC_BAD_ACCESS', signal: 'SIGSEGV', codes: 'secret' },
      faultingThread: 1,
      threads: [
        { frames: [] },
        {
          name: 'secret-thread',
          frames: [
            { imageIndex: 0, symbol: '-[RCTView removeFromSuperview]' },
            { imageIndex: 1, symbol: '/Users/secret/file' },
          ],
        },
      ],
      usedImages: [
        { name: 'React', path: '/Users/secret/React' },
        { name: '/Users/secret/App' },
      ],
      ...change,
    }
  )}`;

test('a crash is summed up by its stack and nothing of the machine', () => {
  const summary = crashSummary(ips(), SIMULATOR);
  assert.deepEqual(summary, {
    type: 'EXC_BAD_ACCESS',
    signal: 'SIGSEGV',
    thread: [
      { image: 'React', symbol: '-[RCTView removeFromSuperview]' },
      { image: null, symbol: null },
    ],
    exception: [],
  });
  assert.doesNotMatch(JSON.stringify(summary), /secret/u);
});

test('a report that may be about something else is skipped', () => {
  for (const report of [
    ips({}, `${SIMULATOR.bundleId}.other`),
    ips({}, null),
    ips({ procPath: '/CoreSimulator/Devices/0000-OTHER/data/App.app/App' }),
    ips({ procPath: undefined }),
    ips({ captureTime: '2027-01-01 12:59:59.9999 +0000' }),
    ips({ captureTime: '2027-01-01 13:26:41 +0000' }),
    ips({ captureTime: 'today' }),
    // Written in this scenario about the app of the one before.
    ips({ procLaunch: '2027-01-01 12:59:59.9999 +0000' }),
    ips({ procLaunch: undefined }),
    'not a report',
    '',
  ])
    assert.equal(crashSummary(report, SIMULATOR), null);
});

test('one unreadable report does not hide the next one', () => {
  const folder = mkdtempSync(path.join(tmpdir(), 'crashes-'));
  try {
    // A folder cannot be read as a file.
    mkdirSync(path.join(folder, 'App-1.ips'));
    writeFileSync(path.join(folder, 'App-2.ips'), 'not a report');
    writeFileSync(path.join(folder, 'App-3.ips'), ips());
    writeFileSync(path.join(folder, 'App-4.ips'), ips({}, 'another.app'));
    writeFileSync(path.join(folder, 'Other-5.ips'), ips());
    assert.deepEqual(crashesIn(folder, { program: 'App', ...SIMULATOR }), [
      crashSummary(ips(), SIMULATOR),
    ]);
  } finally {
    rmSync(folder, { recursive: true });
  }
});

/** Runs this code in place of the recorder. */
const record = (code, limits = {}) =>
  startRecorder(process.execPath, ['-e', code], {
    startMs: 20_000,
    stopMs: 20_000,
    ...limits,
  });
const RECORDS =
  "setInterval(() => {}, 1000); console.log('Recording started');";

test('a recording starts and stops', async () => {
  const stop = await record(
    `process.on('SIGINT', () => process.exit(0)); ${RECORDS}`
  );
  await stop();
});

test('a recording that ends with an error is not finished', async () => {
  const failing = await record(
    `process.on('SIGINT', () => process.exit(4)); ${RECORDS}`
  );
  await assert.rejects(failing(), /was not finished: it ended with 4/u);
  // Without a handler, the signal itself ends the program.
  const cut = await record(RECORDS);
  await assert.rejects(cut(), /was not finished: it ended with SIGINT/u);
});

test('a recorder that does not stop is killed', async () => {
  const stop = await record(`process.on('SIGINT', () => {}); ${RECORDS}`, {
    stopMs: 200,
  });
  await assert.rejects(stop(), /did not stop in time/u);
});

test('a recorder that ends early or never starts is an error', async () => {
  await assert.rejects(record('process.exit(3)'), /did not start: .*3/u);
  await assert.rejects(
    record('setInterval(() => {}, 1000)', { startMs: 200 }),
    /did not start: it took too long/u
  );
  await assert.rejects(
    startRecorder('/no/such/recorder', [], { startMs: 20_000, stopMs: 200 }),
    /did not start: .*ENOENT/u
  );
  const stop = await record(
    "console.log('Recording started'); setTimeout(() => process.exit(0), 200)"
  );
  await new Promise((resolve) => setTimeout(resolve, 2000));
  await assert.rejects(stop(), /ended before the test/u);
});

test('the evidence can be kept before the job ends', () => {
  const { ios } = readWorkflow('mobile-account-check.yaml', { raw: true }).jobs;
  const limits = ios.steps
    .filter((step) => step.if !== "inputs.check == 'accounts'")
    .map((step) => step['timeout-minutes'] ?? 0);
  const total = limits.reduce((sum, limit) => sum + limit, 0);
  assert.deepEqual(limits.filter(Boolean), [30, 75]);
  assert(total + 15 <= ios['timeout-minutes']);
});

test('the habits check presses what the app has', () => {
  const swift = read(`${HERE}/HabitsCheckTests.swift`);
  const sources = readdirSync(`${APP}/src`, { recursive: true })
    .filter((name) => /(?<!\.test)\.tsx?$/u.test(name))
    .map((name) => read(`${APP}/src/${name}`))
    .join('\n');
  for (const id of [
    'habits-garden',
    'habits-day-previous',
    'habits-day-today',
    'habits-completed',
    'habits-create',
    'apps-search',
    'side-bar',
  ]) {
    assert(swift.includes(`"${id}"`), id);
    assert(sources.includes(`testID="${id}"`), id);
  }
  for (const { id } of WORKSPACES) assert(swift.includes(`"${id}"`), id);
  const forbidden = 'You do not have permission to view this section.';
  assert(swift.includes(`"${forbidden}"`));
  assert(sources.includes(`'${forbidden}'`));
});

test('the workflow starts by hand only and keeps no app file', () => {
  const workflow = readWorkflow('mobile-account-check.yaml', { raw: true });
  assert.deepEqual(Object.keys(workflow.on), ['workflow_dispatch']);
  assert.deepEqual(workflow.permissions, { contents: 'read' });
  assert.doesNotMatch(
    JSON.stringify(workflow),
    /secrets[.[]|"environment"|id-token|continue-on-error|https?:/
  );
  for (const job of Object.values(workflow.jobs)) {
    assert.equal(job.permissions, undefined);
    for (const step of job.steps)
      if (step.uses?.startsWith('actions/upload-artifact@'))
        assert.equal(step.with.path, '${{ runner.temp }}/evidence');
  }
  for (const name of readdirSync('.github/workflows'))
    if (name !== 'mobile-account-check.yaml')
      assert.doesNotMatch(
        read(`.github/workflows/${name}`),
        /mobile-account-check\//,
        name
      );
});
