import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { choose, dueSlot, markName, STARTS, start } from './timer-starter.mjs';

const require = createRequire(import.meta.url);
const { readWorkflow } = require('./workflow-yaml-test-helper');

const REPOSITORY_ID = 536896722;
const OWN_RUN = 7001;
const NOW = Date.parse('2026-12-31T06:00:00Z');
const SWEEP = 'security-review-sweep.yaml';
const SCAN = 'security-scan.yaml';
const SCAN_SLOT = '2026-12-30T20:15:00Z';

// GitHub as the starter sees it. `runs` and `marks` are keyed by file and name.
function fakeGitHub({
  answer = 204,
  marks = {},
  override = () => undefined,
  runs = {},
  states = {},
} = {}) {
  const calls = [];
  const json = (body, status = 200) => ({ json: async () => body, status });
  const fetch = async (address, options = {}) => {
    const url = new URL(address);
    const method = options.method ?? 'GET';
    calls.push({ body: options.body, method, url });
    assert.equal(url.origin, 'https://api.github.com');
    assert.equal(options.headers.Authorization, 'Bearer token');
    const path = url.pathname.replace('/repos/tutur3u/platform/actions/', '');
    const special = override({ method, path, url });
    if (special !== undefined) return special;
    if (method === 'POST') {
      if (answer instanceof Error) throw answer;
      return { status: answer };
    }
    if (path === 'artifacts') {
      const artifacts = marks[url.searchParams.get('name')] ?? [];
      return json({ artifacts, total_count: artifacts.length });
    }
    const [, file, list] = path.split('/');
    if (!list) return json({ state: states[file] ?? 'active' });
    const event = url.searchParams.get('event');
    const found = (runs[file] ?? []).filter((run) => run.event === event);
    return json({ total_count: found.length, workflow_runs: found });
  };
  return {
    calls,
    github: { fetch, repositoryId: REPOSITORY_ID, token: 'token' },
    posts: () => calls.filter(({ method }) => method === 'POST'),
  };
}

const run = (created_at, event = 'schedule', head_branch = 'main') => ({
  created_at,
  event,
  head_branch,
});
const mark = (file, slot, id = OWN_RUN, extra = {}) => ({
  name: markName(file, slot),
  workflow_run: {
    head_branch: 'main',
    head_repository_id: REPOSITORY_ID,
    id,
    repository_id: REPOSITORY_ID,
    ...extra,
  },
});
const allRan = Object.fromEntries(
  STARTS.map(({ file }) => [file, [run('2026-12-31T05:59:00Z')]])
);
const look = (fake) => choose({ ...fake.github, log: () => {}, now: NOW });
const pick = async (fake) => {
  const { next, unread } = await look(fake);
  assert.deepEqual(unread, []);
  return next;
};

test('the list holds only these reviewed workflows', () => {
  // A new entry needs both readers and Iris: it must publish nothing, take no
  // input and be no evidence for a release.
  assert.deepEqual(STARTS, [
    { file: 'desktop-staged-cleanup.yaml', hour: 18, minute: 15, wait: 540 },
    { file: 'route-permissions.yaml', hour: 20, minute: 0, wait: 540 },
    { file: 'security-scan.yaml', hour: 20, minute: 15, wait: 540 },
    { file: 'security-review-sweep.yaml', hour: null, minute: 30, wait: 20 },
    { file: 'release-schedule-status.yaml', hour: null, minute: 0, wait: 10 },
  ]);
  assert.ok(Object.isFrozen(STARTS) && STARTS.every(Object.isFrozen));
});

test('each entry has the time of its file and a manual start without inputs', () => {
  for (const { file, hour, minute } of STARTS) {
    const { on } = readWorkflow(file);
    assert.deepEqual(
      on.schedule,
      [{ cron: `${minute} ${hour ?? '*'} * * *` }],
      file
    );
    assert.ok(Object.hasOwn(on, 'workflow_dispatch'), file);
    assert.equal(on.workflow_dispatch?.inputs, undefined, file);
  }
});

test('a slot is due when its wait is over', () => {
  const at = (entry, time) => dueSlot(entry, Date.parse(time));
  const hourly = { hour: null, minute: 30, wait: 20 };
  const daily = { hour: 20, minute: 15, wait: 540 };
  assert.equal(at(hourly, '2026-12-30T10:49:59Z'), '2026-12-30T09:30:00Z');
  assert.equal(at(hourly, '2026-12-30T10:50:00Z'), '2026-12-30T10:30:00Z');
  assert.equal(at(hourly, '2027-01-01T00:10:00Z'), '2026-12-31T23:30:00Z');
  assert.equal(at(daily, '2026-12-31T05:14:59Z'), '2026-12-29T20:15:00Z');
  assert.equal(at(daily, '2026-12-31T05:15:00Z'), SCAN_SLOT);
  assert.equal(at(daily, '2027-01-01T05:15:00Z'), '2026-12-31T20:15:00Z');
});

test('it chooses the first overdue workflow and only reads', async () => {
  const fake = fakeGitHub({ runs: { ...allRan, [SCAN]: [], [SWEEP]: [] } });
  assert.deepEqual(await pick(fake), {
    file: SCAN,
    mark: 'timer-start-security-scan.yaml-2026-12-30T201500Z',
    slot: SCAN_SLOT,
  });
  assert.equal(fake.posts().length, 0);
  for (const { url } of fake.calls)
    if (url.pathname.endsWith('/runs')) {
      assert.equal(url.searchParams.get('branch'), 'main');
      assert.match(url.searchParams.get('created'), /^>=2026-12-3[01]T\d\d:/u);
    }
});

test('a run by the timer or by hand closes the slot', async () => {
  assert.equal(await pick(fakeGitHub({ runs: allRan })), null);
  const byHand = [run('2026-12-31T05:31:00Z', 'workflow_dispatch')];
  const fake = fakeGitHub({ runs: { ...allRan, [SWEEP]: byHand } });
  assert.equal(await pick(fake), null);
});

test('a late run by the timer keeps the starter from running the slot again', async () => {
  const late = [run('2026-12-31T04:50:00Z')];
  const fake = fakeGitHub({ runs: { ...allRan, [SCAN]: late } });
  assert.equal(await pick(fake), null);
  assert.equal(fake.posts().length, 0);
});

test('a mark closes the slot, also when no run is visible', async () => {
  const fake = fakeGitHub({
    marks: { [markName(SCAN, SCAN_SLOT)]: [mark(SCAN, SCAN_SLOT, 1)] },
    runs: { ...allRan, [SCAN]: [] },
  });
  assert.equal(await pick(fake), null);
});

test('marks from forks, pull requests and the merge queue do not count', async () => {
  const foreign = [
    { head_repository_id: 1 },
    { head_branch: 'feature' },
    { head_branch: 'gh-readonly-queue/main/pr-1-abc' },
    { repository_id: 1 },
  ].map((extra) => mark(SCAN, SCAN_SLOT, 1, extra));
  const fake = fakeGitHub({
    marks: { [markName(SCAN, SCAN_SLOT)]: foreign },
    runs: { ...allRan, [SCAN]: [] },
  });
  assert.equal((await pick(fake)).file, SCAN);
});

test('a workflow switched off in GitHub stays off', async () => {
  const fake = fakeGitHub({
    runs: { ...allRan, [SCAN]: [] },
    states: { [SCAN]: 'disabled_manually' },
  });
  assert.equal(await pick(fake), null);
});

test('an unreadable or incomplete answer chooses nothing', async () => {
  const json = (body, status = 200) => ({ json: async () => body, status });
  const answers = {
    'a refused run list': ['runs', json({}, 500)],
    'a run list without a count': ['runs', json({ workflow_runs: [] })],
    'a run that is not shown': [
      'runs',
      json({ total_count: 1, workflow_runs: [] }),
    ],
    'marks that are not shown': [
      'artifacts',
      json({ artifacts: [], total_count: 1 }),
    ],
    'too many foreign marks': [
      'artifacts',
      json({
        artifacts: Array(100).fill(
          mark(SCAN, SCAN_SLOT, 1, { head_branch: 'x' })
        ),
        total_count: 900,
      }),
    ],
  };
  for (const [label, [end, answer]] of Object.entries(answers)) {
    const fake = fakeGitHub({
      override: ({ path }) => (path.endsWith(end) ? answer : undefined),
    });
    assert.deepEqual(
      await look(fake),
      { next: null, unread: STARTS.map(({ file }) => file) },
      label
    );
    assert.equal(fake.posts().length, 0, label);
  }
});

test('an unreadable entry is named and does not block the others', async () => {
  const [{ file: cleanup }] = STARTS;
  const flooded = markName(cleanup, '2026-12-30T18:15:00Z');
  const fake = fakeGitHub({
    override: ({ path, url }) =>
      path === 'artifacts' && url.searchParams.get('name') === flooded
        ? {
            json: async () => ({ artifacts: [], total_count: 900 }),
            status: 200,
          }
        : undefined,
    runs: { ...allRan, [cleanup]: [], [SWEEP]: [] },
  });
  const { next, unread } = await look(fake);
  assert.equal(next.file, SWEEP);
  assert.deepEqual(unread, [cleanup]);
});

const ask = (fake, extra = {}) =>
  start({
    ...fake.github,
    file: SCAN,
    runId: OWN_RUN,
    slot: SCAN_SLOT,
    ...extra,
  });
const ownMark = { [markName(SCAN, SCAN_SLOT)]: [mark(SCAN, SCAN_SLOT)] };

test('it asks once, for main and without inputs', async () => {
  for (const answer of [200, 204]) {
    const fake = fakeGitHub({ answer, marks: ownMark });
    await ask(fake);
    assert.equal(fake.posts().length, 1);
    const [{ body, url }] = fake.posts();
    assert.equal(
      url.pathname,
      '/repos/tutur3u/platform/actions/workflows/security-scan.yaml/dispatches'
    );
    assert.deepEqual(JSON.parse(body), { ref: 'main' });
  }
});

test('without its own single mark it asks for nothing', async () => {
  const other = mark(SCAN, SCAN_SLOT, 1);
  for (const marks of [[], [other], [other, mark(SCAN, SCAN_SLOT)]]) {
    const fake = fakeGitHub({ marks: { [markName(SCAN, SCAN_SLOT)]: marks } });
    await assert.rejects(ask(fake), /only mark/u);
    assert.equal(fake.posts().length, 0);
  }
});

test('nothing outside the list can be started', async () => {
  for (const extra of [
    { file: 'security-checks.yaml' },
    { file: '../workflows/security-scan.yaml' },
    { file: undefined },
    { slot: 'now' },
  ]) {
    const fake = fakeGitHub({ marks: ownMark });
    await assert.rejects(ask(fake, extra), /not on the list/u);
    assert.equal(fake.calls.length, 0);
  }
});

test('a refused or uncertain start fails after one request', async () => {
  for (const [answer, message] of [
    [403, /refused start .* 403/u],
    [422, /refused start .* 422/u],
    [408, /uncertain start .* 408/u],
    [502, /uncertain start .* 502/u],
    [302, /uncertain start .* 302/u],
    [new Error('socket token'), /uncertain start .* no answer/u],
  ]) {
    const fake = fakeGitHub({ answer, marks: ownMark });
    await assert.rejects(ask(fake), (error) => {
      assert.match(error.message, message);
      assert.doesNotMatch(error.message, /token/u);
      return true;
    });
    assert.equal(fake.posts().length, 1);
  }
});

test('the script takes nothing from the run that woke it', () => {
  const source = readFileSync(
    new URL('./timer-starter.mjs', import.meta.url),
    'utf8'
  );
  assert.doesNotMatch(source, /GITHUB_EVENT|GITHUB_HEAD|child_process/u);
  assert.equal(source.match(/method: 'POST'/gu).length, 1);
});
