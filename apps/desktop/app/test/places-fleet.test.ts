import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tasks } from '../src/main/places/apps/tasks.ts';
import { aPlace, BEN, SCHOOL, TEAM } from './places-help.ts';

const task = '30000000-0000-4000-8000-000000000001';
const board = '30000000-0000-4000-8000-000000000002';
const list = '30000000-0000-4000-8000-000000000003';
const given = { task, list, board };
const row = {
  id: task,
  board_id: board,
  list_id: list,
  list_status: 'active',
  name: 'Check report',
  ticket_prefix: 'Q',
  display_number: 42,
  description: 'Private notes',
  needs_user: true,
  needs_user_reason: 'Choose a time',
  updated_at: '2026-11-01T10:00:00Z',
  virtual_assignees: [
    { kind: 'agent', key: 'Second', position: 1 },
    { kind: 'agent', key: 'First', position: 0, extra: 'Private agent fields' },
  ],
  task_resources: [
    { kind: 'link', url: 'https://github.com/example/demo/pull/32?private=1' },
    { kind: 'link', url: 'https://example.com/private' },
    { kind: 'link', url: 'https://private@example.com/' },
    { kind: 'link', url: 'file:///private' },
  ],
};

async function setup(changes = {}, overrides = {}) {
  const saved = { ...row, ...changes };
  const state: { reading?: () => void; status?: number } = {};
  const place = aPlace(tasks, {
    another() {},
    answer({ path }) {
      state.reading?.();
      if (state.status) return { status: state.status, value: {} };
      const value = path.endsWith(`/tasks/${task}`)
        ? {
            task: saved,
            taskWsId: TEAM,
            taskWorkspacePersonal: true,
            ...overrides,
          }
        : { tasks: [saved], view: 'list', count: 1 };
      return { value };
    },
  });
  const key = await place.word();
  return {
    ...place,
    key,
    during: state,
    read: () => place.online.list('tasks', key, 'fleetTask', given),
    open: () =>
      place.online.list('tasks', key, 'some', {
        board: null,
        part: 'open',
        from: 0,
      }),
  };
}

test('open list and selected detail each read once, without notes or addresses', async () => {
  const place = await setup();
  const open = await place.open();
  assert.equal(open.is, 'here');
  const summary = open.value.rows[0]?.fields;
  assert.equal(summary?.fleetCode, 'Q-42');
  assert.equal(summary?.fleetNeeds, true);
  assert.equal(summary?.fleetOwner, 'First');
  assert.equal(summary?.fleetUpdated, Date.parse(row.updated_at));
  assert.doesNotMatch(JSON.stringify(open), /private|choose a time|https:/i);
  assert.equal(place.sent.length, 1);
  const answer = await place.read();
  assert.equal(answer.is, 'here');
  const detail = answer.value.rows[0]?.fields;
  assert.equal(detail?.reason, 'Choose a time');
  assert.equal(detail?.references, 'PR #32');
  assert.equal(detail?.evidence, 2);
  assert.doesNotMatch(JSON.stringify(answer), /private|https:/i);
  assert.equal(place.sent.length, 2);
  assert.equal(
    place.sent[1]?.path,
    `/tasks/api/v1/workspaces/${TEAM}/tasks/${task}`
  );
  assert.deepEqual(place.writes(), []);
  assert.equal(
    await place.online.before('tasks', place.key, {
      list: 'fleetTask',
      given,
    }),
    null
  );
});

test('absent fields remain unknown and false overrides an old label', async () => {
  const place = await setup({
    needs_user: undefined,
    virtual_assignees: null,
    task_resources: undefined,
    updated_at: 'not a date',
  });
  const answer = await place.read();
  assert.equal(answer.is, 'here');
  assert.deepEqual(answer.value.rows[0]?.fields, { fleetCode: 'Q-42' });
  const labeled = await setup({
    needs_user: false,
    labels: [{ name: 'needs-user' }, { name: 'state:blocked' }],
  });
  const result = await labeled.read();
  assert.equal(result.is, 'here');
  const fields = result.value.rows[0]?.fields;
  assert.equal(fields?.fleetNeeds, false);
  assert.equal(fields?.fleetBlocked, true);
  assert.equal(fields?.reason, undefined);
});

test('a workspace, board, task, list or access change invalidates detail', async () => {
  for (const changes of [
    { id: board },
    { board_id: list },
    { list_id: board },
    { deleted_at: 'today' },
    { completed: true },
    { list_status: 'closed' },
    { is_personal_external: true },
  ]) {
    assert.equal((await (await setup(changes)).read()).is, 'closed');
  }
  for (const overrides of [
    { taskWsId: SCHOOL },
    { taskWorkspacePersonal: false },
  ])
    assert.equal((await (await setup({}, overrides)).read()).is, 'closed');
  const place = await setup();
  const other = await place.word('School');
  assert.equal(
    (await place.online.list('tasks', other, 'fleetTask', given)).is,
    'closed'
  );
  assert.equal(place.sent.length, 0);
  place.during.reading = () => place.change(BEN);
  assert.equal((await place.read()).is, 'closed');
  assert.equal((await place.read()).is, 'closed');
  assert.equal(place.sent.length, 1);
});

test('missing cards stay local to one read, while access errors close the view', async () => {
  for (const status of [404, 410, 401, 403]) {
    const place = await setup();
    place.during.status = status;
    const result = await place.read();
    if (status === 404 || status === 410)
      assert.deepEqual(result, { is: 'here', value: { rows: [], next: null } });
    else
      assert.deepEqual(result, {
        is: 'closed',
        why: status === 401 ? 'sign-in' : 'no-access',
      });
    assert.equal(place.sent.length, 1);
  }
});

test('review and CI labels survive the list and evidence never exposes HTTP links', async () => {
  for (const state of ['waiting_review', 'waiting_ci']) {
    const place = await setup({
      labels: [{ name: 'state:' + state }],
      needs_user: null,
      task_resources: [{ kind: 'link', url: 'http://example.com/report' }],
    });
    const open = await place.open();
    assert.equal(open.is, 'here');
    assert.equal(open.value.rows[0]?.fields.fleetState, state);
    const detail = await place.read();
    assert.equal(detail.is, 'here');
    assert.equal(detail.value.rows[0]?.fields.evidence, 1);
    assert.doesNotMatch(JSON.stringify(detail), /example\.com/);
  }
});

test('detail refusal clears previous task lists before retry, even though the detail is never copied', async () => {
  const place = await setup();
  const previous = () =>
    place.online.before('tasks', place.key, {
      list: 'some',
      given: { board: null, part: 'open', from: 0 },
    });
  assert.equal((await place.open()).is, 'here');
  assert.ok(await previous());
  place.during.status = 404;
  await place.read();
  assert.ok(await previous());
  place.during.status = 403;
  assert.equal((await place.read()).is, 'closed');
  assert.equal(await previous(), null);
});
