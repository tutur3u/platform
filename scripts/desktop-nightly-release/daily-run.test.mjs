import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import expressions from '../ci/github-expression-test-helper.js';
import { canaryOnGitHub } from '../desktop-line/canary.fixture.mjs';
import { assertFree, ENVIRONMENT, OTHERS } from './check-room.mjs';
import { titleOf } from './contract.mjs';
import { assertWay, JOBS, signedRun } from './signed-run.mjs';
import { takeBack, WITHDRAWAL } from './take-back.mjs';

const workflow = (name) =>
  readFileSync(
    new URL(`../../.github/workflows/${name}`, import.meta.url),
    'utf8'
  );
const daily = workflow('desktop-nightly-promotion.yaml');
const signing = workflow('desktop-preview-release.yaml');
const jobOf = (text, name) =>
  text.split(`\n  ${name}:\n`)[1].split(/\n {2}(?:[\w-]+:|#.*)\n/u)[0];

const now = Date.parse('2027-01-07T08:00:00Z');
const source = 'a'.repeat(40);
const [zip, dmg, cipher] = ['b', 'c', 'd'].map((one) => one.repeat(64));
const full = { full_name: 'tutur3u/platform' };

function signed(change = () => {}) {
  const state = {
    run: {
      id: 15,
      path: '.github/workflows/desktop-preview-release.yaml',
      repository: full,
      head_repository: full,
      head_branch: 'main',
      event: 'workflow_dispatch',
      actor: { login: 'vhpx' },
      triggering_actor: { login: 'vhpx' },
      run_attempt: 1,
      conclusion: 'success',
      created_at: '2027-01-07T06:00:00Z',
      display_title: titleOf({ source, build: '27010701' }),
    },
    jobs: [
      { name: JOBS.sign, conclusion: 'success', steps: [] },
      {
        name: JOBS.verify,
        conclusion: 'success',
        steps: [
          {
            name: `Record Nightly files ${zip} ${dmg} ${cipher}`,
            conclusion: 'success',
          },
        ],
      },
    ],
    canary: [],
    stop: '{"stop":false}',
  };
  change(state);
  const canary = canaryOnGitHub(state.canary);
  return signedRun(
    '15',
    async (path) => {
      if (path === 'actions/runs/15') return state.run;
      if (path.startsWith('actions/runs/15/attempts/1/jobs'))
        return {
          jobs: state.jobs,
          total_count: state.count ?? state.jobs.length,
        };
      if (path.startsWith('contents/'))
        return {
          encoding: 'base64',
          content: Buffer.from(state.stop).toString('base64'),
        };
      return canary(path);
    },
    now
  );
}

test('the files come from one green first signing run, or not at all', async () => {
  const made = { build: '27010701', version: '1.1.27010701', source };
  assert.deepEqual(await signed(), { ...made, zip, dmg, cipher });
  const step = ({ jobs }) => jobs[1].steps[0];
  for (const change of [
    (s) => (s.run.id = 16),
    (s) => (s.run.path = '.github/workflows/other.yaml'),
    (s) => (s.run.head_repository = { full_name: 'else/platform' }),
    (s) => (s.run.head_branch = 'other'),
    (s) => (s.run.event = 'push'),
    (s) => (s.run.actor = { login: 'else' }),
    (s) => (s.run.triggering_actor = { login: 'else' }),
    (s) => (s.run.run_attempt = 2),
    (s) => (s.run.conclusion = 'failure'),
    (s) => (s.run.conclusion = null),
    (s) => (s.run.created_at = '2027-01-06T08:00:00Z'),
    (s) => (s.run.display_title = 'other'),
    (s) => (s.count = 3),
    (s) => s.jobs.pop(),
    (s) => s.jobs.push(s.jobs[1]),
    (s) => (s.jobs[0].conclusion = 'failure'),
    (s) => (s.jobs[1].conclusion = 'skipped'),
    (s) => (step(s).name = 'Record Nightly files   '),
    (s) => (step(s).conclusion = 'skipped'),
    (s) => s.jobs[1].steps.push(step(s)),
    (s) => (s.stop = '{"stop":true}'),
    (s) => (s.stop = ''),
    (s) =>
      (s.canary = [
        { id: 8, withdrawn: { done: true, at: '2027-01-07T07:00:00Z' } },
        { id: 7, source, offered: { done: true, at: '2027-01-07T00:00:00Z' } },
      ]),
  ])
    await assert.rejects(signed(change), String(change));
  await assert.rejects(
    signedRun('15/../16', () => ({}), now),
    /No number/u
  );
});

test('a hotfix is exactly the signed commit, and never comes from the clock', () => {
  assertWay({ hotfix: '', clock: 'true' }, source);
  assertWay({ hotfix: '', clock: 'false' }, source);
  assertWay({ hotfix: source, clock: 'false' }, source);
  for (const wrong of [
    { hotfix: source, clock: 'true' },
    { hotfix: source.slice(1), clock: 'false' },
    { hotfix: 'b'.repeat(40), clock: 'false' },
    { hotfix: '', clock: '' },
    { clock: 'false' },
  ])
    assert.throws(() => assertWay(wrong, source), JSON.stringify(wrong));
  for (const line of [
    'HOTFIX: ${{ inputs.hotfix }}',
    'CLOCK: ${{ inputs.clock }}',
  ])
    assert.ok(jobOf(daily, 'files').includes(line), line);
});

test('the signing workflow leaves that record', () => {
  for (const [id, name] of Object.entries(JOBS))
    assert.ok(jobOf(signing, id).includes(`    name: ${name}\n`), name);
  assert.match(
    jobOf(signing, 'verify'),
    /- name: Record Nightly files \$\{\{ needs\.sign\.outputs\.zip_sha256 \}\} \$\{\{ needs\.sign\.outputs\.dmg_sha256 \}\} \$\{\{ needs\.sign\.outputs\.cipher_sha256 \}\}\n/u
  );
});

const WITHDRAW = /^ {4}if: always\(\) && (.+)$/mu;
const takesBack = (results) =>
  expressions.evaluateExpression(WITHDRAW.exec(jobOf(daily, 'withdraw'))[1], {
    needs: Object.fromEntries(
      Object.entries({ files: 'success', ...results }).map(([id, result]) => [
        id,
        { result },
      ])
    ),
  });

test('anything but a green update takes an offer back', () => {
  const states = ['success', 'failure', 'cancelled', 'skipped'];
  for (const publish of states)
    for (const update of states)
      assert.equal(
        takesBack({ publish, update }),
        publish !== 'skipped' &&
          !(publish === 'success' && update === 'success'),
        `${publish}, ${update}`
      );
  assert.equal(takesBack({ files: 'failure', publish: 'skipped' }), false);
});

test('nothing is offered before every check is green', () => {
  assert.match(jobOf(daily, 'ask'), /needs: \[files, chat, share\]\n/u);
  assert.match(jobOf(daily, 'open'), /needs: \[files, ask\]\n/u);
  assert.match(
    jobOf(daily, 'publish'),
    /name: Offer it\n {4}needs: \[files, chat, share, open\]\n/u
  );
  assert.match(jobOf(daily, 'update'), /needs: \[files, publish\]\n/u);
  for (const id of ['files', 'room', 'chat', 'share', 'update'])
    assert.doesNotMatch(jobOf(daily, id), /^ {4}if:/mu);
  // A second try of GitHub would skip the checks, so it does nothing here.
  for (const id of ['ask', 'open', 'publish'])
    assert.deepEqual(jobOf(daily, id).match(/^ {4}if: .+$/gmu), [
      '    if: github.run_attempt == 1',
    ]);
  assert.doesNotMatch(daily, /continue-on-error|secrets: inherit/u);
});

test('the daily run is started by one person on main and holds no key itself', () => {
  const on = daily.split('\non:\n')[1].split('\npermissions:')[0];
  assert.deepEqual(on.match(/^ {2}\w+/gmu), ['  workflow_dispatch']);
  for (const rule of [
    "github.repository == 'tutur3u/platform'",
    "github.event_name == 'workflow_dispatch'",
    "github.ref == 'refs/heads/main'",
    'github.ref_protected',
    'github.run_attempt == 1',
    "github.actor == 'vhpx'",
    "github.triggering_actor == 'vhpx'",
  ])
    assert.ok(jobOf(daily, 'files').includes(rule), rule);
  assert.deepEqual(
    new Set(daily.match(/secrets\.\w+/gu)),
    new Set([
      'secrets.STABLE_CHECK_AGE_KEY',
      'secrets.DESKTOP_DOWNLOADS_WRITER',
    ])
  );
  // Of the key for Stable's downloads, only whether it is missing.
  assert.equal(
    daily.match(/DESKTOP_DOWNLOADS_WRITER/gu).length,
    daily.match(/\$\{\{ secrets\.DESKTOP_DOWNLOADS_WRITER == '' \}\}/gu).length
  );
  // One job may start a workflow, and it is the one that takes back. Two may
  // sign in at the publication service, and neither of them has a key.
  assert.deepEqual(daily.match(/[\w-]+: write\b/gu).sort(), [
    'actions: write',
    'id-token: write',
    'id-token: write',
  ]);
  assert.match(jobOf(daily, 'withdraw'), /actions: write/u);
  for (const id of ['ask', 'publish']) {
    const job = jobOf(daily, id);
    assert.match(job, /environment: desktop-nightly-publish\n/u);
    assert.match(job, /id-token: write\n/u);
    assert.doesNotMatch(job, /secrets\./u);
  }
  for (const [, reference] of daily.matchAll(/uses: (actions\S+)/gu))
    assert.match(reference, /^actions\/[\w-]+@[0-9a-f]{40}$/u);
  for (const [command] of daily.matchAll(/^ +run: .+$/gmu))
    assert.doesNotMatch(command, /\$\{\{/u);
});

const LOOK =
  /^ {10}NO_WRITER: \$\{\{ secrets\.DESKTOP_DOWNLOADS_WRITER == '' \}\}\n {8}run: node scripts\/desktop-nightly-release\/check-room\.mjs\n/mu;
function looksFirst(job) {
  assert.match(job, /^ {4}if: .*github\.run_attempt == 1\b/mu);
  const [before] = job.split(LOOK);
  assert.notEqual(before, job, 'It does not look');
  assert.doesNotMatch(before, /secrets\.STABLE_|download-artifact/u);
}

test('the checks stop while Stable uses their environment', async () => {
  const folder = new URL('../../.github/workflows/', import.meta.url);
  const own =
    /^desktop-(?:nightly-(?:chat|share|promotion)|preview-release)\./u;
  assert.deepEqual(
    readdirSync(folder)
      .filter((name) => workflow(name).includes(ENVIRONMENT) && !own.test(name))
      .sort(),
    OTHERS
  );
  for (const id of ['chat', 'share'])
    assert.match(jobOf(daily, id), /needs: \[files, room\]\n/u);
  for (const id of ['room', 'open'])
    assert.match(jobOf(daily, id), /environment: desktop-stable-check\n/u);
  looksFirst(jobOf(daily, 'open'));
  // Also alone, and never again with an old answer.
  for (const id of ['chat', 'share'])
    looksFirst(jobOf(workflow(`desktop-nightly-${id}.yaml`), id));
  looksFirst(jobOf(signing, 'verify'));
  // And before anything is built, without that environment.
  assert.match(jobOf(signing, 'admit'), /check-room\.mjs runs\n/u);

  const github = (runs, name = OTHERS[0]) => {
    return async (path) => {
      const mine = path.startsWith(`actions/workflows/${name}/`) ? runs : [];
      return { workflow_runs: mine, total_count: mine.length };
    };
  };
  const done = { status: 'completed' };
  await assertFree('true', github([done, done]));
  for (const missing of ['false', '', undefined])
    await assert.rejects(assertFree(missing, github([])), /still there/u);
  for (const name of OTHERS)
    for (const status of ['queued', 'in_progress', 'waiting', 'pending'])
      await assert.rejects(
        assertFree('true', github([done, { status }], name)),
        /Not finished/u
      );
  const short = async () => ({ workflow_runs: [done], total_count: 2 });
  await assert.rejects(assertFree('true', short), /Runs missing/u);
  const silent = async () => Promise.reject(new Error('no answer'));
  await assert.rejects(assertFree('true', silent), /no answer/u);
});

test('a withdrawal is asked for until the list offers the version no more', async () => {
  const version = '1.1.27010701';
  const list = (currentRelease) => Response.json({ currentRelease });
  const back = async (answers, starts = [204]) => {
    const asked = [];
    const send = async (url, { method, body } = {}) => {
      if (method !== 'POST') {
        asked.push('look');
        const answer = answers.length > 1 ? answers.shift() : answers[0];
        if (answer instanceof Error) throw answer;
        return answer.clone();
      }
      assert.ok(url.endsWith(`/workflows/${WITHDRAWAL}/dispatches`));
      assert.deepEqual(JSON.parse(body), { ref: 'main', inputs: { version } });
      asked.push('start');
      const status = starts.length > 1 ? starts.shift() : starts[0];
      return new Response(null, { status });
    };
    const quiet = { wait: async () => {}, log: () => {} };
    await takeBack(version, { token: 'none', send, ...quiet }).catch((error) =>
      asked.push(error.message)
    );
    return asked;
  };
  const gone = new Response(null, { status: 404 });
  assert.deepEqual(await back([gone]), ['start', 'look']);
  assert.deepEqual(await back([list('1.1.27010601')]), ['start', 'look']);
  assert.deepEqual(await back([gone], [500, 204]), ['start', 'start', 'look']);
  const unclear = [
    list(version),
    new Response(null, { status: 503 }),
    new Response('<html>'),
    Response.json({}),
    new Error('no line'),
  ];
  assert.equal((await back([...unclear, gone])).length, 7);
  for (const answer of unclear)
    assert.match((await back([answer])).at(-1), /MAY STILL BE OFFERED/u);
  assert.match((await back([gone], [403])).at(-1), /MAY STILL BE OFFERED/u);
  await assert.rejects(takeBack('main', { token: 'none' }), /No version/u);
});
