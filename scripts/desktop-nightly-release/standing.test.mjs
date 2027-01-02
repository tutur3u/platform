import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { checks, execution } from '../desktop-canary/ci-green.mjs';
import { canaryOnGitHub } from '../desktop-line/canary.fixture.mjs';
import { admission } from './approval.mjs';
import { ACTOR, IDENTIFIER, titleOf } from './contract.mjs';
import { readMark, requireMarks } from './marks.mjs';
import { nextNightly } from './next.mjs';
import { ADDRESS, offersIn, readOffers } from './offers.mjs';
import { assertStanding, proveStanding, STANDING } from './standing.mjs';

const HOUR = 3_600_000;
const now = Date.parse('2027-01-07T08:00:00Z');
const ago = (hours) =>
  new Date(now - hours * HOUR).toISOString().replace('.000', '');
const source = 'a'.repeat(40);
const old = 'b'.repeat(40);
const older = 'd'.repeat(40);
const dispatch = 'c'.repeat(40);
const build = '27010701';
const request = { source, build };
const rule = {
  schema: 1,
  kind: 'nightly-standing',
  app: IDENTIFIER,
  architecture: 'arm64',
  enabled: true,
  valid_from: ago(24),
  until: ago(-24),
};
const release = (number, commit, more = {}) => ({
  version: `1.1.${number}`,
  build: number,
  source: commit,
  published: ago(24),
  withdrawn: false,
  news: null,
  ...more,
});
const canary = (more = {}) => ({
  id: 7,
  source,
  offered: { done: true, at: ago(6) },
  ...more,
});
const markOf = (commit) => ({
  commit,
  read: true,
  security: true,
  by: 'reader',
  at: ago(7),
});

/** GitHub with every check of the source green. */
function github(state) {
  const files = [...checks.keys()];
  const full = { full_name: 'tutur3u/platform' };
  const onCanary = canaryOnGitHub(state.canary);
  return async (path) => {
    if (path.includes('security-checks.yaml/runs?branch=main&event=schedule'))
      return { workflow_runs: [state.register] };
    if (path === `actions/runs/${state.register.id}/jobs?per_page=100`)
      return { jobs: state.found, total_count: 1 };
    const file = files.findIndex((name) => path.includes(`/${name}/runs?`));
    if (file >= 0)
      return {
        total_count: 1,
        workflow_runs: [
          {
            id: 100 + file,
            path: `.github/workflows/${files[file]}`,
            event: 'push',
            head_branch: 'main',
            repository: full,
            head_repository: full,
            head_sha: source,
            run_attempt: 1,
            status: 'completed',
            conclusion: state.red === files[file] ? 'failure' : 'success',
          },
        ],
      };
    const [, id] =
      /^actions\/runs\/(10\d)\/attempts\/1\/jobs/u.exec(path) ?? [];
    if (!id) return onCanary(path);
    const done = { status: 'completed', conclusion: 'success' };
    const jobs = checks.get(files[id - 100]).map((name) => ({
      name,
      head_sha: source,
      run_id: Number(id),
      run_attempt: 1,
      ...done,
      steps: execution.get(name).map((step) => ({ name: step, ...done })),
    }));
    return { jobs, total_count: jobs.length };
  };
}

function prove(change = () => {}) {
  const state = {
    runs: [{ number: '27010601', source: old, signed: true }],
    offers: { releases: [release(27010601, old)], blocked: [] },
    canary: [canary()],
    register: {
      id: 50,
      path: '.github/workflows/security-checks.yaml',
      head_branch: 'main',
      event: 'schedule',
      created_at: ago(5),
      head_sha: dispatch,
    },
    found: [
      { name: 'Findings register', status: 'completed', conclusion: 'success' },
    ],
    findings: {
      format: 'tuturuuu-security-register/v1',
      sha: dispatch,
      blockers: [],
      coverage: [
        'bun-audit',
        'gitleaks',
        'dependabot',
        'code-scanning',
        'risk-acceptances',
      ].map((name) => ({ source: name, status: 'scanned' })),
    },
    changes: [{ commit: source, needsSecurity: true }],
    mark: markOf,
    asked: [],
  };
  change(state);
  return proveStanding(
    { request, dispatch, runs: state.runs, offers: state.offers },
    {
      read: github(state),
      changesSince(before, to) {
        state.asked.push([before.source, to]);
        if (state.notNewerThan === before.source) throw new Error('Not newer');
        return state.changes;
      },
      mark: state.mark,
      register: async () => state.findings,
      now,
    }
  ).then(() => state.asked);
}

test('a build with every proof is let in, and any missing one stops it', async () => {
  const to = { source, dispatch };
  assert.deepEqual(await prove(), [[old, to]]);
  const refused = [
    ['Unknown which', (s) => (s.offers = null)],
    ['by hand', (s) => (s.offers.releases = [])],
    ['by hand', (s) => (s.offers.releases[0].withdrawn = true)],
    ['already used', (s) => (s.offers.releases[0].build = Number(build))],
    ['already used', (s) => (s.offers.blocked = [Number(build)])],
    [
      'signed today',
      (s) => s.runs.push({ number: '27010700', source, signed: true }),
    ],
    [
      'Too many tries',
      (s) =>
        s.runs.push(
          ...[1, 2, 3].map((i) => ({
            number: `2701070${i}`,
            source,
            signed: false,
          }))
        ),
    ],
    [
      'taken back',
      (s) =>
        s.offers.releases.unshift(
          release(27010602, source, { withdrawn: true })
        ),
    ],
    [
      'taken back',
      (s) => {
        s.offers.blocked = [27010602];
        s.runs.push({ number: '27010602', source, signed: true });
      },
    ],
    ['long enough', (s) => (s.canary = [])],
    ['long enough', (s) => (s.canary = [canary({ source: old })])],
    [
      'long enough',
      (s) => (s.canary = [canary({ offered: { done: true, at: ago(5.9) } })]),
    ],
    [
      'long enough',
      (s) => (s.canary = [canary({ offered: { done: false, at: ago(9) } })]),
    ],
    [
      'took this commit back',
      (s) =>
        (s.canary = [
          { id: 8, withdrawn: { done: true, at: ago(1) } },
          canary({ offered: { done: true, at: ago(9) } }),
        ]),
    ],
    ...[...checks.keys()].map((file) => [
      'No verified main source',
      (s) => (s.red = file),
    ]),
    ['too old', (s) => (s.register.created_at = ago(31))],
    ['no daily look', (s) => (s.register.head_branch = 'other')],
    ['is missing', (s) => (s.found[0].name = 'Other')],
    ['not finished', (s) => (s.found[0].status = 'in_progress')],
    ['did not end well', (s) => (s.found[0].conclusion = 'skipped')],
    ['did not end well', (s) => (s.found[0].conclusion = 'failure')],
    ['did not end well', (s) => (s.findings.blockers = ['one'])],
    [
      'findings are open: 2',
      (s) => {
        s.findings.blockers = ['one', 'two'];
        s.found[0].conclusion = 'failure';
      },
    ],
    [
      'not readable: dependabot was not read',
      (s) => (s.findings.coverage[2].status = 'unavailable'),
    ],
    ['not readable: another form', (s) => (s.findings.sha = old)],
    [
      'not readable: no answer',
      (s) => (s.findings = { ...s.findings, coverage: null }),
    ],
    ['Not newer', (s) => (s.notNewerThan = old)],
    [
      'Not newer',
      (s) => {
        s.offers.releases.unshift(
          release(27010602, older, { withdrawn: true })
        );
        s.notNewerThan = older;
      },
    ],
    ['Nothing has changed', (s) => (s.changes = [])],
    ["reader's mark", (s) => (s.mark = undefined)],
    [
      'No security',
      (s) => (s.mark = (it) => ({ ...markOf(it), security: false })),
    ],
  ];
  for (const [reason, change] of refused)
    await assert.rejects(prove(change), (error) =>
      error.message.includes(reason) ? true : assert.fail(`${reason}: ${error}`)
    );
});

test('a mark belongs to one commit, has a reader, and nobody can set one yet', async () => {
  const check = (mark, needsSecurity = false) =>
    requireMarks([{ commit: source, needsSecurity }], async () => mark, now);
  const mark = markOf(source);
  await check(mark, true);
  await check({ ...mark, security: false });
  for (const wrong of [
    null,
    undefined,
    {},
    { ...mark, commit: old },
    { ...mark, read: 'yes' },
    { ...mark, by: '' },
    { ...mark, at: 'soon' },
    { ...mark, at: ago(-1) },
  ])
    await assert.rejects(check(wrong), JSON.stringify(wrong));
  for (const security of [false, undefined, 'yes'])
    await assert.rejects(check({ ...mark, security }, true));
  assert.throws(() => readMark(source), /No reader's mark/u);
});

test('the rule is off on main, holds for two weeks at most, and a file comes first', () => {
  const check = (changes) =>
    assertStanding(JSON.stringify({ ...rule, ...changes }), now);
  check({});
  check({ valid_from: ago(335), until: ago(-1) });
  for (const wrong of [
    { enabled: false },
    { enabled: 'true' },
    { valid_from: null },
    { until: null },
    { valid_from: ago(-1) },
    { until: ago(1) },
    { valid_from: ago(336), until: ago(-1) },
    { app: 'other' },
    { more: true },
  ])
    assert.throws(() => check(wrong), JSON.stringify(wrong));
  const real = readFileSync(new URL('standing.json', import.meta.url), 'utf8');
  assert.equal(JSON.parse(real).enabled, false);
  assert.throws(() => admission(request).check());
  const read = [];
  const file = (path) => {
    read.push(path);
    return '{}';
  };
  const byHand = admission(request, file, () => true);
  assert.ok(byHand.isByHand && byHand.path.endsWith(`approvals/${build}.json`));
  assert.throws(byHand.check);
  assert.equal(admission(request, file, () => false).path, STANDING);
  assert.deepEqual(read, [byHand.path, STANDING]);
});

test('the list of offers is whole, in order, and nothing unclear counts', async () => {
  const at = Date.now();
  const news = {
    version: '1.1.27010601',
    number: 27010601,
    at: ago(24),
    changes: [{ id: 'one' }],
  };
  const list = {
    schema: 1,
    app: IDENTIFIER,
    complete: true,
    releases: [
      release(27010602, source),
      release(27010601, old, { news, withdrawn: true }),
    ],
    blocked: ['1.1.27010603'],
  };
  const later = Math.max(now, at);
  const check = (changes) =>
    offersIn(JSON.stringify({ ...list, ...changes }), later);
  assert.deepEqual(check({}), {
    releases: list.releases,
    blocked: [27010603],
  });
  // The public history leaves out what does not apply.
  const { withdrawn: _, news: __, ...short } = list.releases[0];
  assert.deepEqual(check({ releases: [short] }).releases, [list.releases[0]]);
  const [first, second] = list.releases;
  for (const wrong of [
    { complete: false },
    { complete: undefined },
    { app: 'other' },
    { releases: [second, first] },
    { releases: [first, first] },
    { releases: [{ ...first, build: 27010603 }] },
    { releases: [{ ...first, source: 'main' }] },
    { releases: [{ ...first, withdrawn: 'no' }] },
    { releases: [{ ...first, published: null }] },
    { releases: [{ ...first, news }] },
    { blocked: ['27010603'] },
    { blocked: null },
  ])
    assert.throws(() => check(wrong), JSON.stringify(wrong));
  assert.equal(ADDRESS, null);
  assert.equal(await readOffers(), null);
  for (const answer of [
    new Response('no', { status: 404 }),
    new Response('{}'),
    new Response('<html>'),
  ])
    await assert.rejects(readOffers('https://example.com', async () => answer));
});

test('the next build is the newest Canary that is ready, with a free number', async () => {
  const next = (change = () => {}) => {
    const state = {
      rule: JSON.stringify(rule),
      stop: false,
      offers: { releases: [release(27010601, old)], blocked: [] },
      runs: [],
      canary: [
        canary({ id: 9, source: older, offered: { done: true, at: ago(1) } }),
        canary({ offered: { done: true, at: ago(8) } }),
      ],
      status: 'ahead',
    };
    change(state);
    const onCanary = canaryOnGitHub(state.canary);
    const read = async (path) => {
      if (path.startsWith('actions/workflows/'))
        return { workflow_runs: state.runs };
      if (path.startsWith('compare/')) return { status: state.status };
      return onCanary(path);
    };
    return nextNightly({ ...state, read, now });
  };
  const run = (number, conclusion, more = {}) => ({
    actor: { login: ACTOR },
    status: 'completed',
    display_title: titleOf({ source, build: number }),
    conclusion,
    ...more,
  });
  assert.deepEqual(await next(), { source, build });
  assert.deepEqual(await next((s) => (s.runs = [run(build, 'failure')])), {
    source,
    build: '27010702',
  });
  for (const [reason, change] of [
    ['stopped', (s) => (s.stop = true)],
    ['stopped', (s) => (s.stop = undefined)],
    ['off or has ended', (s) => (s.rule = '{}')],
    ['unknown which', (s) => (s.offers = null)],
    ['by hand', (s) => (s.offers.releases = [])],
    [
      'not finished',
      (s) => (s.runs = [run(build, null, { status: 'queued' })]),
    ],
    ['signed today', (s) => (s.runs = [run(build, 'success')])],
    [
      'too many',
      (s) => (s.runs = [1, 2, 3].map((i) => run(`2701070${i}`, 'failure'))),
    ],
    ['long enough', (s) => s.canary.pop()],
    [
      'long enough',
      (s) =>
        s.offers.releases.unshift(
          release(27010602, source, { withdrawn: true })
        ),
    ],
    ['nothing is new', (s) => (s.offers.releases[0].source = source)],
    ['older', (s) => (s.status = 'behind')],
  ])
    assert.match((await next(change)).wait ?? '', new RegExp(reason, 'u'));
});

test('every job that proves the rule may read what Canary offered', () => {
  const workflow = readFileSync(
    new URL(
      '../../.github/workflows/desktop-preview-release.yaml',
      import.meta.url
    ),
    'utf8'
  );
  for (const id of ['admit', 'sign', 'verify'])
    assert.match(
      workflow.split(`\n  ${id}:\n`)[1].split(/\n {2}[\w-]+:\n/u)[0],
      /\n {4}permissions:\n {6}contents: read\n {6}actions: read\n {6}deployments: read\n/u,
      id
    );
});
