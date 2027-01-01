import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setLocked } from '../src/main/lock/state.ts';
import { mayAskPlace } from '../src/main/pages/apart.ts';
import type { PlaceApp } from '../src/main/places/app.ts';
import { workspaceCalendar } from '../src/main/places/apps/calendar.ts';
import { placesTable } from '../src/main/places/table.ts';
import type { Previous, Snapshot } from '../src/shared/places/contract.ts';
import { ANNA, aPlace, BEN, TEAM } from './places-help.ts';

const id = '00000000-0000-4000-8000-000000000001';
const given = { from: '2027-01-01T00:00:00Z', to: '2027-01-08T00:00:00Z' };
const range = { list: 'events', given };
const detail = { kind: 'event', id };
const event = {
  id,
  ws_id: TEAM,
  title: 'Private example',
  location: '',
  start_at: given.from,
  end_at: given.to,
  description: '',
};

async function calendar(app = workspaceCalendar) {
  let status = 200;
  let during: (() => void) | undefined;
  const session = aPlace(app, {
    another() {},
    answer({ path }) {
      during?.();
      return {
        status,
        value: path.endsWith(id) ? event : { data: [event], count: 1 },
      };
    },
  });
  const { online } = session;
  const word = await session.word();
  const table = placesTable(online, [app], () => false);
  const before = async (question: Previous = range, place = word) => {
    const answer = await table.run(
      'at.calendar.before',
      { place, question },
      () => true,
      {} as Parameters<typeof table.run>[3]
    );
    assert.ok(answer.ok, 'The page can ask for a previous answer');
    return answer.value as Snapshot | null;
  };
  const list = () => online.list('calendar', word, 'events', given);
  const read = () => online.read('calendar', word, 'event', id);
  return {
    ...session,
    before,
    list,
    read,
    table,
    duringRequest(run: () => void) {
      during = run;
    },
    fail(code: number) {
      status = code;
    },
  };
}

test('previous Calendar range and detail are display copies, without a website request', async () => {
  const page = await calendar();
  assert.equal(await page.before(), null);
  const now = Date.now();
  assert.equal((await page.list()).is, 'here');
  assert.equal((await page.read()).is, 'here');
  const answer = await page.before({
    list: 'events',
    given: { to: given.to, from: given.from },
  });
  assert.ok(answer && answer.at >= now && 'rows' in answer.value);
  assert.equal(answer.value.rows[0]?.fields.title, event.title);
  assert.equal(answer.value.rows[0]?.seen, '');
  answer.value.rows.length = 0;
  const again = await page.before();
  assert.ok(again && 'rows' in again.value && again.value.rows.length === 1);
  const one = await page.before(detail);
  assert.ok(one && 'fields' in one.value);
  assert.equal(one.value.seen, '');
  assert.equal(
    await page.before({ list: 'events', given: { ...given, to: given.from } }),
    null
  );
  assert.equal(await page.before(range, await page.word('School')), null);
  assert.equal(await page.before({ list: 'tasks', given: {} }), null);
  assert.ok(!page.table.names.includes('at.tasks.before'));
  const modes = { tasks: 'read', calendar: 'read' } as const;
  assert.equal(
    mayAskPlace('calendar', 'calendar', 'at.calendar.before', modes),
    true
  );
  assert.equal(
    mayAskPlace('tasks', 'tasks', 'at.calendar.before', modes),
    false
  );
  assert.equal(
    mayAskPlace('calendar', 'tasks', 'at.tasks.before', modes),
    false
  );
  assert.equal(page.sent.length, 2);
});

test('a longer range that was read answers for a shorter one inside it', async () => {
  const page = await calendar();
  await page.list();
  const within = (from: string, to: string) =>
    page.before({ list: 'events', given: { from, to } });
  const [from, to] = ['2027-01-02T00:00:00Z', '2027-01-03T00:00:00Z'];
  const some = await within(from, to);
  assert.ok(some && 'rows' in some.value);
  assert.equal(some.value.rows.length, 1);
  assert.equal(some.value.rows[0]?.seen, '');
  // Nobody has read the days before it, or those after it.
  assert.equal(await within('2026-12-31T00:00:00Z', to), null);
  assert.equal(await within(from, '2027-01-09T00:00:00Z'), null);
  assert.equal(page.sent.length, 1);
  page.change(BEN);
  assert.equal(await within(from, to), null);
});

for (const change of ['lock', 'account', 'sign-out'] as const) {
  test(change + ' forgets all previous data and a late response', async () => {
    const page = await calendar();
    await page.list();
    assert.ok(await page.before());
    page.duringRequest(() => {
      if (change === 'lock') {
        setLocked(true);
        setLocked(false);
      } else {
        page.change(change === 'account' ? BEN : null);
        page.change(ANNA);
      }
    });
    assert.equal((await page.read()).is, 'closed');
    assert.equal(page.sent.length, 2);
    assert.equal(await page.before(detail), null);
    assert.equal(await page.before(), null);
  });
}

test('a temporary failure keeps the time, but denial and deletion clear old answers', async () => {
  for (const code of [403, 404]) {
    const page = await calendar();
    await page.list();
    await page.read();
    const first = await page.before();
    assert.ok(first);
    page.fail(503);
    assert.equal((await page.list()).is, 'closed');
    assert.deepEqual(await page.before(), first);
    page.fail(code);
    assert.notEqual((await page.read()).is, 'here');
    assert.equal(await page.before(), null);
    assert.equal(await page.before(detail), null);
  }
});

async function tasks(wait?: () => Promise<void>) {
  let name = 'First';
  const row = () => ({ id, fields: { name } });
  const app: PlaceApp = {
    app: 'tasks',
    routes: {},
    lists: {
      tasks: {
        given: { next: 'count' },
        async run() {
          const value = row();
          await wait?.();
          return { rows: [{ ...value, kind: 'task' }], next: null };
        },
      },
    },
    kinds: {
      task: {
        notices: 'app',
        async load() {
          return row();
        },
        async change(_ask, _now, fields) {
          name = String(fields.name);
        },
      },
    },
  };
  const { online, word } = aPlace(app, {
    another() {},
    answer() {
      throw new Error('Unexpected request');
    },
  });
  const place = await word();
  return {
    online,
    place,
    list: (next: number) => online.list('tasks', place, 'tasks', { next }),
    before: (next: number) =>
      online.before('tasks', place, { list: 'tasks', given: { next } }),
    rename(value: string) {
      name = value;
    },
  };
}

test('oldest answers go first by count and bytes, including an oversized replacement', async () => {
  const page = await tasks();
  await page.list(0);
  assert.ok(await page.before(0));
  for (let i = 1; i <= 128; i++) await page.list(i);
  assert.equal(await page.before(0), null);
  assert.ok(await page.before(128));
  page.rename('a'.repeat(4 * 1024 * 1024));
  await page.list(1);
  await page.list(2);
  assert.equal(await page.before(1), null);
  assert.ok(await page.before(2));
  page.rename('a'.repeat(8 * 1024 * 1024));
  await page.list(2);
  assert.equal(await page.before(2), null);
});

test('only a fresh read supplies a revision and a save clears the workspace', async () => {
  const page = await tasks();
  await page.list(0);
  const { online, place } = page;
  const old = await page.before(0);
  assert.ok(old && 'rows' in old.value);
  const save = (seen: string) =>
    online.save(
      'tasks',
      place,
      {
        do: 'change',
        kind: 'task',
        id,
        fields: { name: 'Second' },
        seen,
      },
      () => true
    );
  assert.notEqual((await save(old.value.rows[0]!.seen)).is, 'saved');
  await page.list(0);
  const current = await online.read('tasks', place, 'task', id);
  assert.ok(current.is === 'here');
  assert.ok(await page.before(0));
  assert.equal((await save(current.value.seen)).is, 'saved');
  assert.equal(await page.before(0), null);
  assert.equal(await online.before('tasks', place, { kind: 'task', id }), null);
});

function hold() {
  const started = Promise.withResolvers<void>();
  const done = Promise.withResolvers<void>();
  return {
    started: started.promise,
    release: done.resolve,
    wait() {
      started.resolve();
      return done.promise;
    },
  };
}

test('a save lets the pending task list finish without remembering it', async () => {
  const gate = hold();
  const page = await tasks(gate.wait);
  const { online, place } = page;
  const current = await online.read('tasks', place, 'task', id);
  assert.ok(current.is === 'here');
  const list = page.list(0);
  await gate.started;
  const saved = await online.save(
    'tasks',
    place,
    {
      do: 'change',
      kind: 'task',
      id,
      fields: { name: 'Second' },
      seen: current.value.seen,
    },
    () => true
  );
  gate.release();
  assert.equal(saved.is, 'saved');
  const result = await list;
  assert.ok(result.is === 'here');
  assert.equal(result.value.rows[0]?.fields.name, 'First');
  assert.equal(await page.before(0), null);
});

test('a 404 lets the pending calendar range finish without remembering it', async () => {
  const gate = hold();
  const events = workspaceCalendar.lists.events!;
  const page = await calendar({
    ...workspaceCalendar,
    lists: {
      events: {
        ...events,
        async run(ask, fields) {
          const result = await events.run(ask, fields);
          await gate.wait();
          return result;
        },
      },
    },
  });
  const list = page.list();
  await gate.started;
  page.fail(404);
  const missing = await page.read();
  gate.release();
  assert.notEqual(missing.is, 'here');
  assert.equal((await list).is, 'here');
  assert.equal(await page.before(), null);
});
