import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setLocked } from '../src/main/lock/state.ts';
import { tasks } from '../src/main/places/apps/tasks.ts';
import { ANNA, aPlace, BEN, SCHOOL, TEAM } from './places-help.ts';

const clock = '2026-10-23T13:00:00Z';
const headers = {
  'cache-control': 'private, no-store',
  date: new Date(clock).toUTCString(),
};
const lane = {
  id: 'thread-key',
  title: 'QA notes',
  state: 'waiting',
  machineId: 'machine-key',
  updatedAt: clock,
  model: 'internal-only',
};
const machine = {
  id: 'machine-key',
  label: 'Test laptop',
  laneCoverage: 'partial',
  status: 'online',
};
const question = {
  id: 'ask-key',
  laneId: lane.id,
  title: 'Which option?',
  urgency: 'high',
  createdAt: clock,
  flags: { hasDetails: true, hasOptions: true },
  body: 'internal-only',
};
const receipt = {
  action: 'reply',
  revision: 3,
  pickedUp: false,
  answeredAt: clock,
  reply: 'internal-only',
};
const snapshot = {
  version: 1,
  workspaceId: TEAM,
  generatedAt: clock,
  receivedAt: clock,
  orchestrator: { label: 'Coordinator', state: 'running' },
  counts: { idle: 0, running: 2, waiting: 1, queued: 0, failed: 0 },
  lanes: [lane],
  machines: [machine],
  asks: [question],
  receipts: { [question.id]: receipt },
  release: {
    main: { state: 'frozen', headSha: 'abcdef1', reason: 'internal-only' },
    production: { state: 'healthy', sha: 'fedcba1' },
    migrations: { pending: 1, state: 'gated' },
    incidents: [
      {
        id: 'incident-key',
        severity: 'high',
        title: 'Delayed sync',
        openedAt: clock,
      },
    ],
  },
  accounts: ['internal-only'],
};

async function fixture(overrides = {}) {
  const data = {
    status: 200,
    value: { ...snapshot, ...overrides },
    headers: { ...headers } as Record<string, string>,
    during: () => {},
  };
  const site = aPlace(tasks, {
    another() {},
    answer() {
      data.during();
      return data;
    },
  });
  const word = await site.word();
  return {
    ...site,
    word,
    data,
    wordForTeam: () => site.word('School'),
    async read() {
      return site.online.list('tasks', word, 'fleetActivity', {});
    },
  };
}

test('one personal owner read joins only display fields and never keeps the answer', async () => {
  const f = await fixture();
  assert.deepEqual(f.sent, []);
  const result = await f.read();
  assert.equal(result.is, 'here');
  assert.deepEqual(f.sent, [
    {
      method: 'GET',
      body: null,
      person: ANNA,
      path: `/api/v1/workspaces/${TEAM}/mastermind/fleet`,
    },
  ]);
  const rows = result.value.rows;
  assert.deepEqual(
    rows.map((row) => row.kind),
    [
      'fleetSummary',
      'fleetMachine',
      'fleetThread',
      'fleetQuestion',
      'fleetRelease',
      'fleetIncident',
    ]
  );
  assert.equal(new Set(rows.map((one) => one.id)).size, 6);
  assert.equal(rows[0]?.fields.checkedAt, Date.parse(clock));
  assert.equal(rows[0]?.fields.running, 2);
  assert.equal(rows[1]?.fields.coverage, 'partial');
  assert.equal(rows[2]?.fields.machine, 'Test laptop');
  assert.equal(rows[3]?.fields.thread, 'QA notes');
  assert.equal(rows[3]?.fields.action, 'reply');
  assert.equal(rows[3]?.fields.revision, 3);
  assert.equal(rows[3]?.fields.pickedUp, false);
  assert.equal(rows[4]?.fields.head, 'abcdef1');
  assert.equal(rows[4]?.fields.pending, 1);
  assert.equal(rows[5]?.fields.title, 'Delayed sync');
  assert.doesNotMatch(JSON.stringify(result), /internal-only|-key|https?:\/\//);
  assert.equal(JSON.stringify(result).includes(TEAM), false);
  assert.deepEqual(f.online.copied(ANNA), []);
  assert.equal(
    await f.online.before('tasks', f.word, {
      list: 'fleetActivity',
      given: {},
    }),
    null
  );
  assert.deepEqual(f.writes(), []);
});

test('unmatched and inherited receipts never become answers or inferred pickup', async () => {
  for (const id of ['elsewhere', 'constructor']) {
    const f = await fixture({
      asks: [{ ...question, id, laneId: 'missing' }],
      machines: [],
      release: undefined,
    });
    const result = await f.read();
    assert.equal(result.is, 'here');
    const rows = result.value.rows;
    assert.equal(
      rows.find((row) => row.kind === 'fleetThread')?.fields.machine,
      null
    );
    const fields = rows.find((row) => row.kind === 'fleetQuestion')?.fields;
    assert.equal(fields?.thread, null);
    assert.equal(fields?.action, null);
    assert.equal(fields?.revision, null);
    assert.equal(fields?.pickedUp, null);
    assert.ok(!rows.some((row) => row.kind === 'fleetRelease'));
  }
});

test('wrong scope, ambiguous identities and private request kinds fail closed', async () => {
  for (const changes of [
    { workspaceId: SCHOOL },
    { workspaceId: undefined },
    { version: 2 },
    { generatedAt: 'next week' },
    { orchestrator: {} },
    { counts: { ...snapshot.counts, idle: -1 } },
    { machines: [machine, machine] },
    { lanes: [lane, lane] },
    {
      lanes: Array.from({ length: 301 }, (_, i) => ({
        ...lane,
        id: String(i),
      })),
    },
    { asks: [question, question] },
    ...['login', 'secret', 'review'].map((kind) => ({
      asks: [{ ...question, kind }],
    })),
    { asks: [{ ...question, secret: {} }] },
    { receipts: { [question.id]: { ...receipt, revision: 0 } } },
    { receipts: { [question.id]: { ...receipt, action: 'signed_in' } } },
    { receipts: { [question.id]: { ...receipt, pickedUp: 'yes' } } },
  ]) {
    const f = await fixture(changes);
    assert.equal((await f.read()).is, 'closed');
    assert.deepEqual(f.online.copied(ANNA), []);
    assert.equal(f.sent.length, 1);
  }
});

test('a snapshot without fresh private response headers is never used', async () => {
  for (const change of [
    { date: 'out of range' },
    { age: '0' },
    { 'cache-control': 'private' },
    { 'cache-control': 'public, no-store' },
  ]) {
    const f = await fixture();
    Object.assign(f.data.headers, change);
    assert.equal((await f.read()).is, 'closed');
  }
});

test('unavailable owner access and unpublished data are not empty task lists', async () => {
  for (const status of [401, 403, 404, 503]) {
    const f = await fixture();
    f.data.status = status;
    const result = await f.read();
    if (status === 503) {
      assert.equal(result.is, 'closed');
    } else {
      assert.equal(result.is, 'here');
      assert.equal(result.value.rows.length, 1);
      assert.equal(result.value.rows[0]?.kind, 'fleetUnavailable');
      assert.deepEqual(result.value.rows[0]?.fields, {
        reason: status === 404 ? 'absent' : 'access',
      });
    }
    assert.equal(f.sent.length, 1);
    assert.deepEqual(f.writes(), []);
  }
});

test('no activity request from a team, while offline or without a session', async () => {
  const f = await fixture();
  assert.equal(
    (await f.online.list('tasks', await f.wordForTeam(), 'fleetActivity', {}))
      .is,
    'closed'
  );
  f.state.isOffline = true;
  assert.equal((await f.read()).is, 'closed');
  f.state.isOffline = false;
  f.state.hasSignIn = false;
  assert.equal((await f.read()).is, 'closed');
  assert.deepEqual(f.sent, []);
});

test('an activity answer cannot cross a lock, sign-out or account switch', async () => {
  for (const turn of ['lock', 'sign-out', 'change']) {
    const f = await fixture();
    f.data.during = () => {
      if (turn === 'lock') {
        setLocked(true);
        setLocked(false);
      } else f.change(turn === 'change' ? BEN : null);
    };
    assert.equal((await f.read()).is, 'closed');
    assert.equal(f.sent.length, 1);
    assert.deepEqual(f.online.copied(ANNA), []);
  }
});
