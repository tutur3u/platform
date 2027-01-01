import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  assertPublic,
  assertTrusted,
  publishStatus,
  RUNS_WITH_STEPS,
  readStatus,
  STATUS_FILE,
  wanted,
  webTimerOf,
} from './status.mjs';

const read = (path) =>
  readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const { rows: inventory } = JSON.parse(
  read('apps/admin/src/lib/release-schedules/inventory.json')
);
const workflow = read('.github/workflows/release-schedule-status.yaml');

const rows = [
  {
    timer: 'app.yaml',
    workflow: 'app.yaml',
    runs: '^App \\(internal\\)$',
    step: 'Deliver',
    clockStep: null,
    hold: true,
  },
  { timer: 'web-timer.yaml', workflow: 'web.yaml', lane: 'web' },
];
const run = (id, patch = {}) => ({
  id,
  created_at: '2026-12-29T07:00:00Z',
  run_started_at: '2026-12-29T07:20:00Z',
  head_branch: 'main',
  head_sha: 'a'.repeat(40),
  status: 'completed',
  conclusion: 'success',
  event: 'schedule',
  display_title: 'App (internal)',
  actor: { login: 'someone' },
  head_commit: { message: 'fix a hole nobody knows yet' },
  ...patch,
});

function github({ runs, steps = {}, total }) {
  const asked = [];
  const get = async (path) => {
    asked.push(path);
    if (path.startsWith('/actions/workflows?'))
      return {
        total_count: total ?? 3,
        workflows: ['app.yaml', 'web-timer.yaml', 'web.yaml'].map((file) => ({
          path: `.github/workflows/${file}`,
          state: file === 'web-timer.yaml' ? 'disabled_manually' : 'active',
        })),
      };
    const id = /^\/actions\/runs\/(\d+)\/jobs/u.exec(path)?.[1];
    if (id)
      return {
        total_count: 1,
        jobs: [{ name: 'job', steps: steps[id] ?? [] }],
      };
    return { workflow_runs: runs };
  };
  const status = () =>
    readStatus({ get, rows, now: () => new Date('2026-12-29T07:30:00Z') });
  return { status, asked };
}
const step = (name, conclusion = 'success') => ({ name, conclusion });

test('writes only times, results and the asked steps', async () => {
  const { status } = github({
    runs: [
      run(4, { display_title: 'App (android)' }),
      run(3),
      run(2, { status: 'waiting', conclusion: null }),
      run(1, { head_branch: 'feature' }),
    ],
    steps: {
      3: [
        step('Deliver'),
        step('Read a secret place'),
        step('On hold until 2026-12-31T13:30:00Z', 'skipped'),
      ],
      2: [step('Deliver', 'skipped')],
    },
  });
  const times = {
    at: '2026-12-29T07:20:00.000Z',
    created: '2026-12-29T07:00:00.000Z',
    scheduled: true,
    holdUntil: null,
  };
  const pattern = rows[0].runs;
  assert.deepEqual(await status(), {
    schema: 1,
    writtenAt: '2026-12-29T07:30:00.000Z',
    webTimer: { enabled: false, leftOut: [] },
    workflows: {
      'app.yaml': {
        state: 'active',
        patterns: [pattern],
        runs: [
          { id: 4, ...times, outcome: 'succeeded', matches: [], steps: null },
          {
            id: 3,
            ...times,
            outcome: 'succeeded',
            matches: [pattern],
            steps: ['Deliver'],
          },
          {
            id: 2,
            ...times,
            outcome: 'waiting',
            matches: [pattern],
            steps: [],
          },
        ],
      },
      'web-timer.yaml': {
        state: 'disabled_manually',
        patterns: ['^'],
        // Nobody asked for steps here, so none were read.
        runs: [4, 3, 2].map((id) => ({
          id,
          ...times,
          outcome: id === 2 ? 'waiting' : 'succeeded',
          matches: ['^'],
          steps: null,
        })),
      },
      'web.yaml': { state: 'active', patterns: [], runs: null },
    },
  });
});

test('says whether the web timer is on and whom it leaves out', () => {
  const of = (MAIN_FOLLOW_LEFT_OUT, MAIN_FOLLOW_DRIVER = 'enabled') =>
    webTimerOf({ MAIN_FOLLOW_LEFT_OUT, MAIN_FOLLOW_DRIVER }, [
      { lane: 'admin' },
      { lane: 'web' },
      { lane: null },
    ]);
  assert.deepEqual(of('web, admin'), {
    enabled: true,
    leftOut: ['admin', 'web'],
  });
  assert.deepEqual(of('', 'disabled'), { enabled: false, leftOut: [] });
  assert.deepEqual(of(undefined, ''), { enabled: false, leftOut: [] });
  assert.deepEqual(of(' web ,\n,admin,').leftOut, ['admin', 'web']);
  assert.equal(of('web admin').leftOut, null);
  // An unknown word is not repeated in public.
  assert.equal(of('admin because of a customer').leftOut, null);
});

test('takes the end of a hold from an exact step name only', async () => {
  for (const [name, holdUntil] of [
    ['On hold until 2026-12-31T13:30:00Z', '2026-12-31T13:30:00.000Z'],
    ['On hold until 2026-12-31T13:30:00Z because of a customer', null],
    ['On hold until ', null],
  ]) {
    const { status } = github({ runs: [run(1)], steps: { 1: [step(name)] } });
    const [first] = (await status()).workflows['app.yaml'].runs;
    assert.equal(first.holdUntil, holdUntil);
    assert.deepEqual(first.steps, []);
  }
});

test('tells a whole job that ended well from one that did not', async () => {
  const timer = [
    { timer: 'timer.yaml', workflow: 'web.yaml', lane: 'web', step: 'job:go' },
  ];
  for (const [conclusion, steps] of [
    ['success', ['job:go']],
    ['failure', []],
    ['cancelled', []],
    ['skipped', []],
  ]) {
    const get = async (path) => {
      if (path.startsWith('/actions/workflows?'))
        return {
          total_count: 2,
          workflows: ['timer.yaml', 'web.yaml'].map((file) => ({
            path: `.github/workflows/${file}`,
            state: 'active',
          })),
        };
      if (path.includes('/jobs'))
        return {
          total_count: 1,
          // A green step in a job that broke afterwards proves nothing.
          jobs: [{ name: 'go', conclusion, steps: [step('job:other')] }],
        };
      return { workflow_runs: [run(1, { conclusion: 'failure' })] };
    };
    const document = await readStatus({
      get,
      rows: timer,
      now: () => new Date('2026-12-29T07:30:00Z'),
    });
    assertPublic(document, timer);
    const [first] = document.workflows['timer.yaml'].runs;
    assert.equal(first.outcome, 'failed');
    assert.deepEqual(first.steps, steps);
  }
});

test('reads the steps of the newest runs only', async () => {
  const runs = Array.from({ length: 9 }, (_, index) => run(index + 1));
  const { status, asked } = github({ runs });
  await status();
  assert.equal(
    asked.filter((path) => path.includes('/jobs')).length,
    RUNS_WITH_STEPS
  );
});

test('writes nothing when part of the answer is missing', async () => {
  await assert.rejects(github({ runs: null }).status(), /no list of runs/u);
  await assert.rejects(
    github({ runs: [], total: 2000 }).status(),
    /incomplete/u
  );
  await assert.rejects(
    readStatus({
      get: github({ runs: [] }).status,
      rows: [{ timer: 'gone.yaml' }],
      now: () => new Date(),
    })
  );
});

test('touches one file of one release and nothing else', async () => {
  const release = (patch = {}) => ({
    id: 5,
    tag_name: 'app-release-status',
    prerelease: true,
    assets: [
      { id: 10, name: 'ios.json' },
      { id: 11, name: STATUS_FILE },
      { id: 12, name: `${STATUS_FILE}.next` },
    ],
    ...patch,
  });
  const document = await github({ runs: [run(1)] }).status();
  const calls = [];
  const publish = async (found, refuse = () => false) => {
    calls.length = 0;
    const call = async (method, url, body) => {
      calls.push([method, url.replace(/^https:\/\/[^/]+/u, ''), body]);
      if (method === 'GET') return found;
      if (refuse(method, url)) throw new Error('refused');
      return method === 'POST' ? { id: 13, state: 'uploaded' } : null;
    };
    await publishStatus({ call, document, rows });
    return calls;
  };
  const at = '/repos/tutur3u/platform/releases';
  assert.deepEqual(await publish(release()), [
    ['GET', `${at}/tags/app-release-status`, undefined],
    ['DELETE', `${at}/assets/12`, undefined],
    ['POST', `${at}/5/assets?name=${STATUS_FILE}.next`, document],
    ['PATCH', `${at}/assets/11`, { name: `${STATUS_FILE}.old` }],
    ['PATCH', `${at}/assets/13`, { name: STATUS_FILE }],
    ['DELETE', `${at}/assets/11`, undefined],
  ]);
  // The new file cannot take its place: the old one comes back.
  await assert.rejects(
    publish(
      release(),
      (method, url) => method === 'PATCH' && url.endsWith('/13')
    ),
    /refused/u
  );
  assert.deepEqual(calls.at(-1), [
    'PATCH',
    `${at}/assets/11`,
    { name: STATUS_FILE },
  ]);
  // The answer to the first rename is lost: the old name is asked for again.
  let lost = false;
  await assert.rejects(
    publish(release(), (method) => {
      const now = method === 'PATCH' && !lost;
      lost ||= now;
      return now;
    }),
    /refused/u
  );
  assert.deepEqual(calls.at(-1), [
    'PATCH',
    `${at}/assets/11`,
    { name: STATUS_FILE },
  ]);
  // The upload fails: the old file was not touched.
  await assert.rejects(publish(release(), (method) => method === 'POST'));
  assert.ok(!calls.some(([, url]) => url.endsWith('/11')));
  // A run stopped between the two names: the next one puts the file back first.
  const stopped = release({
    assets: [
      { id: 11, name: `${STATUS_FILE}.old` },
      { id: 12, name: `${STATUS_FILE}.next` },
    ],
  });
  assert.deepEqual((await publish(stopped)).slice(1, 3), [
    ['PATCH', `${at}/assets/11`, { name: STATUS_FILE }],
    ['DELETE', `${at}/assets/12`, undefined],
  ]);
  for (const patch of [
    { tag_name: 'desktop-v1.0.0' },
    { prerelease: false },
    { id: '5/../6' },
  ])
    await assert.rejects(publish(release(patch)), /another release/u);
});

test('refuses to write anything outside the fixed list', async () => {
  const good = async () =>
    github({ runs: [run(1)], steps: { 1: [step('Deliver')] } }).status();
  const app = (document) => document.workflows['app.yaml'];
  assertPublic(await good(), rows);
  for (const spoil of [
    (d) => (d.note = 'text'),
    (d) => (d.writtenAt = 'today'),
    (d) => (d.webTimer.leftOut = ['because of a customer']),
    (d) => (d.webTimer.reason = 'because of a customer'),
    (d) => (d.workflows['other.yaml'] = app(d)),
    (d) => delete d.workflows['web.yaml'],
    (d) => (app(d).state = 'free text'),
    (d) => (d.workflows['web.yaml'].runs = []),
    (d) => (app(d).runs[0].title = 'fix a hole'),
    (d) => (app(d).runs[0].outcome = 'fix a hole'),
    (d) => app(d).runs[0].steps.push('Read a secret place'),
    (d) => app(d).runs[0].matches.push('fix a hole'),
    (d) => (app(d).runs[0].holdUntil = 'because of a customer'),
  ]) {
    const document = await good();
    spoil(document);
    assert.throws(() => assertPublic(document, rows));
    const calls = [];
    const call = async (method) => {
      calls.push(method);
      return {
        id: 5,
        tag_name: 'app-release-status',
        prerelease: true,
        assets: [],
      };
    };
    await assert.rejects(publishStatus({ call, document, rows }));
    assert.deepEqual(calls, ['GET']);
  }
});

test("runs only on main's own code in this repository", () => {
  const env = {
    GITHUB_REPOSITORY: 'tutur3u/platform',
    GITHUB_REF: 'refs/heads/main',
    GITHUB_EVENT_NAME: 'schedule',
    GH_TOKEN: 'token',
  };
  assert.doesNotThrow(() => assertTrusted(env));
  for (const patch of [
    { GITHUB_REPOSITORY: 'fork/platform' },
    { GITHUB_REF: 'refs/pull/1/merge' },
    { GITHUB_EVENT_NAME: 'pull_request_target' },
    { GITHUB_EVENT_NAME: 'workflow_run' },
    { GH_TOKEN: '' },
  ])
    assert.throws(() => assertTrusted({ ...env, ...patch }));
});

test('the workflow starts by itself or by hand and takes no input', () => {
  assert.ok(
    workflow.includes(
      "\non:\n  schedule:\n    - cron: '0 * * * *'\n  workflow_dispatch:\n\npermissions: {}\n"
    )
  );
  assert.doesNotMatch(workflow, /github\.event\b|github\.head_ref/u);
  assert.match(workflow, /^permissions: \{\}$/mu);
  assert.equal(workflow.match(/: write$/gmu).length, 1);
  assert.match(workflow, /ref: \$\{\{ github\.sha \}\}/u);
  assert.match(workflow, /persist-credentials: false/u);
  assert.match(workflow, /cancel-in-progress: false/u);
  assert.doesNotMatch(workflow, /queue: max/u);
});

test('a retained Desktop signing receipt survives later Linux ticks', async () => {
  const file = 'desktop-nightly-release.yaml';
  const pattern = '^Private Canary from ';
  const proof = {
    id: 1,
    at: '2026-12-28T05:00:00.000Z',
    created: '2026-12-28T05:00:00.000Z',
    outcome: 'succeeded',
    scheduled: false,
    matches: [pattern],
    steps: ['job:canary-sign'],
    holdUntil: null,
  };
  const rows = inventory.filter(({ id }) => id === 'desktop-canary-macos');
  const status = await readStatus({
    rows,
    now: () => new Date('2026-12-29T10:00:00Z'),
    previous: { workflows: { [file]: { runs: [proof] } } },
    async get(path) {
      if (path.startsWith('/actions/workflows?'))
        return {
          total_count: 1,
          workflows: [{ path: '.github/workflows/' + file, state: 'active' }],
        };
      if (path.startsWith('/actions/workflows/')) return { workflow_runs: [] };
      if (path.startsWith('/deployments?')) return [];
      assert.fail(path);
    },
  });
  assertPublic(status, rows);
  assert.deepEqual(status.workflows[file].runs, [proof]);
});

test('Stable signing evidence uses the successful release matrix job completion', async () => {
  const file = 'desktop-stable-one-off.yaml';
  const rows = inventory.filter(({ id }) => id === 'desktop-stable-macos');
  const written = await readStatus({
    rows,
    now: () => new Date('2026-12-29T10:00:00Z'),
    async get(path) {
      if (path.startsWith('/actions/workflows?')) {
        const workflows = [...wanted(rows).keys()].map((name) => ({
          path: '.github/workflows/' + name,
          state: 'active',
        }));
        return { workflows, total_count: workflows.length };
      }
      if (path.startsWith('/deployments?')) return [];
      if (path.startsWith('/actions/workflows/'))
        return {
          workflow_runs: path.includes(file)
            ? [
                {
                  id: 7,
                  head_branch: 'main',
                  event: 'workflow_dispatch',
                  status: 'completed',
                  conclusion: 'failure',
                  display_title: 'stable-one-off 1.0.0',
                  created_at: '2027-01-01T04:37:26Z',
                },
              ]
            : [],
        };
      assert.match(path, /actions\/runs\/7\/jobs/u);
      return {
        total_count: 2,
        jobs: [
          {
            name: 'Sign and notarize (successor)',
            conclusion: 'success',
            completed_at: '2027-01-01T04:59:05Z',
          },
          {
            name: 'Sign and notarize (release)',
            conclusion: 'success',
            completed_at: '2027-01-01T04:54:58Z',
          },
        ],
      };
    },
  });
  assertPublic(written, rows);
  const [receipt] = written.workflows[file].runs;
  assert.equal(receipt.at, '2027-01-01T04:37:26.000Z');
  assert.equal(receipt.signedAt, '2027-01-01T04:54:58.000Z');
  assert.deepEqual(receipt.steps, ['job:Sign and notarize (release)']);
});

test('the public Canary schedule reports effective GitHub admission', async () => {
  const rows = inventory.filter(({ id }) => id === 'desktop-canary-macos');
  for (const [env, enabled] of [
    [{}, false],
    [{ CANARY_SCHEDULE_ENABLED: 'false' }, false],
    [{ CANARY_SCHEDULE_ENABLED: 'true', CANARY_CLOCK_ENABLED: 'true' }, false],
    [{ CANARY_SCHEDULE_ENABLED: 'true', CANARY_CLOCK_ENABLED: 'false' }, true],
  ]) {
    const document = await readStatus({
      rows,
      env,
      now: () => new Date('2027-01-01T10:00:00Z'),
      async get(path) {
        if (path.startsWith('/actions/workflows?'))
          return {
            total_count: 1,
            workflows: [
              {
                path: '.github/workflows/desktop-nightly-release.yaml',
                state: 'active',
              },
            ],
          };
        if (path.startsWith('/actions/workflows/'))
          return { workflow_runs: [] };
        if (path.startsWith('/deployments?')) return [];
        assert.fail(path);
      },
    });
    assertPublic(document, rows);
    assert.equal(document.canaryScheduleEnabled, enabled);
  }
});
