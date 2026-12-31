import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { habitsTable } from '../src/main/habits/table.ts';
import { rewards } from '../src/shared/habit-garden.ts';
import type { Layout } from '../src/shared/habit-home.ts';
import { streak } from '../src/shared/habit-plan.ts';
import {
  type Action,
  type Book,
  change,
  emptyBook,
  localDay,
  shiftDay,
  type Snapshot,
  totals,
} from '../src/shared/habits.ts';

const now = new Date(2026, 2, 1, 0, 2);
const day = localDay(now);
const yesterday = shiftDay(day, -1);
const habitOf = (book: Book, id: string) => {
  const habit = book.habits.find((item) => item.id === id);
  assert.ok(habit);
  return habit;
};

test('local dates, calendar rollover and rejected impossible or future dates', () => {
  assert.equal(day, '2026-03-01');
  assert.equal(yesterday, '2026-02-28');
  assert.equal(shiftDay('2024-03-01', -1), '2024-02-29');
  for (const invalid of ['2026-02-29', '2026-03-02', '2026-3-1']) {
    assert.throws(() =>
      change(
        emptyBook(),
        { type: 'add', habit: 'water', day: invalid },
        now,
        '1'
      )
    );
  }
});

test('past corrections and undo leave other days intact', () => {
  const habit = 'water';
  const first = change(
    emptyBook(),
    { type: 'add', habit, day: yesterday },
    now,
    '1'
  );
  const second = change(first, { type: 'add', habit, day }, now, '2');
  const fixed = change(
    second,
    { type: 'set', habit, day: yesterday, value: 600 },
    now,
    '3'
  );
  assert.equal(totals(fixed, habit).get(yesterday), 600);
  assert.deepEqual(
    change(fixed, { type: 'undo', habit, day: yesterday }, now, '4'),
    second
  );
  assert.equal(first.entries[0]?.occurred_at, now.toISOString());
});

test('daily summaries restore overwritten values and unfinished today preserves yesterday', () => {
  const habit = 'mood';
  const first = change(
    emptyBook(),
    { type: 'set', habit, day: yesterday, value: 4 },
    now,
    '1'
  );
  const next = change(
    first,
    { type: 'set', habit, day: yesterday, value: 2 },
    now,
    '2'
  );
  assert.equal(totals(next, habit).get(yesterday), 2);
  assert.deepEqual(
    change(next, { type: 'undo', habit, day: yesterday }, now, '3'),
    first
  );
  assert.equal(streak(habitOf(first, habit), totals(first, habit), day), 1);
  assert.throws(() =>
    change(first, { type: 'set', habit, day, value: 6 }, now, '4')
  );
});

test('yes/no never sums and undo can remove the check', () => {
  const book = change(
    emptyBook(),
    { type: 'create', name: 'Read', kind: 'check', goal: 1 },
    now,
    'read'
  );
  const action = { type: 'add', day, habit: 'read' } as const;
  const logged = change(book, action, now, '2');
  assert.throws(() => change(logged, action, now, '3'));
  assert.deepEqual(change(logged, { ...action, type: 'undo' }, now, '4'), book);
});

test('persisted focus timer allocates elapsed minutes across midnight once', () => {
  const start = change(
    emptyBook(),
    { type: 'start' },
    new Date(2026, 1, 28, 23, 57),
    '1'
  );
  const stop = change(
    JSON.parse(JSON.stringify(start)),
    { type: 'stop' },
    now,
    '2'
  );
  assert.deepEqual(
    [...totals(stop, 'focus')],
    [
      [yesterday, 3],
      [day, 2],
    ]
  );
  assert.throws(() => change(stop, { type: 'stop' }, now, '3'));
});

test('account isolation, stale retries and an account switch during encryption', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'habits-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  let user: string | null | undefined = null;
  let interrupt = false;
  const table = habitsTable(
    folder,
    {
      async encryptStringAsync(text) {
        if (interrupt) user = 'other';
        return Buffer.from(text);
      },
      async decryptStringAsync(data) {
        return { result: data.toString() };
      },
    },
    { person: () => user, actor: () => (user === null ? 'guest' : user) }
  );
  const page = { project: null, isCurrent: () => true };
  const read = async () => {
    const result = await table.run('habits.read', {}, page.isCurrent, page);
    assert.ok(result.ok);
    return result.value as Snapshot;
  };
  const save = (revision: string) =>
    table.run(
      'habits.change',
      {
        revision,
        action: { type: 'add', day: '2020-01-01', habit: 'meals' },
      },
      page.isCurrent,
      page
    );
  const guest = await read();
  assert.equal(guest.guest, true);
  const results = await Promise.all([
    save(guest.revision),
    save(guest.revision),
  ]);
  assert.deepEqual(
    results.map((result) => result.ok),
    [true, false]
  );
  user = 'first';
  assert.equal((await read()).guest, false);
  assert.equal((await read()).book.entries.length, 0);
  assert.equal((await save(guest.revision)).ok, false);
  interrupt = true;
  assert.equal((await save((await read()).revision)).ok, false);
  assert.equal((await read()).book.entries.length, 0);
  user = 'first';
  assert.equal((await read()).book.entries.length, 0);
  user = null;
  assert.equal((await read()).book.entries.length, 1);
  user = undefined;
  assert.equal(
    (await table.run('habits.read', {}, page.isCurrent, page)).ok,
    false
  );
});

test('Home respects Labs and can only change quick logs for today', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'habit-cards-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  let enabled = false;
  let cards: Layout | null = [{ id: 'water', wide: false }];
  const table = habitsTable(
    folder,
    {
      async encryptStringAsync(text) {
        return Buffer.from(text);
      },
      async decryptStringAsync(data) {
        return { result: data.toString() };
      },
    },
    { person: () => 'one', actor: () => 'session' },
    () => enabled,
    async () => () => cards
  );
  const page = { project: null, isCurrent: () => true };
  const call = (name: string, value = {}) =>
    table.run(name, value, page.isCurrent, page);
  assert.equal((await call('home.cards')).ok, false);
  enabled = true;
  const first = await call('home.cards');
  assert.ok(first.ok);
  const { revision } = first.value as Snapshot;
  const today = localDay(new Date());
  for (const action of [
    { type: 'add', habit: 'meals', day: today },
    // Its card is not on this Home.
    { type: 'add', habit: 'focus', day: today },
    { type: 'start' },
    { type: 'add', habit: 'water', day: shiftDay(today, -1) },
    {
      type: 'create',
      name: 'Hidden',
      habit: 'water',
      day: today,
      goal: 1,
      kind: 'check',
    },
    { type: 'rewards', enabled: false },
    { type: 'edit', habit: 'water', goal: 1 },
    { type: 'archive', habit: 'water' },
    { type: 'restore', habit: 'water' },
  ]) {
    assert.equal((await call('home.log', { action, revision })).ok, false);
  }
  const action = { type: 'add', day: today, habit: 'water' };
  const saved = await call('home.log', { action, revision });
  assert.ok(saved.ok);
  assert.equal(totals((saved.value as Snapshot).book, 'water').get(today), 250);
  // Without the Home of anybody, nothing is shown or logged. Habits goes on.
  cards = null;
  assert.equal((await call('home.cards')).ok, false);
  const { revision: latest } = saved.value as Snapshot;
  assert.equal(
    (await call('home.log', { action, revision: latest })).ok,
    false
  );
  cards = [];
  assert.equal((await call('home.cards')).ok, true);
  enabled = false;
  assert.equal((await call('home.cards')).ok, false);
  assert.equal((await call('habits.read')).ok, true);
});

/** Applies one action after another, each with its own id. */
function play(book: Book, at: Date, ...actions: Action[]): Book {
  return actions.reduce(
    (current, action) =>
      change(current, action, at, 'play-' + (current.entries.length + 1)),
    book
  );
}

test('filling in an earlier day twice adds to that day only and earns once', () => {
  const old = '2025-12-31';
  const start = play(
    emptyBook(),
    now,
    { type: 'add', habit: 'water', day },
    { type: 'add', habit: 'water', day: old, value: 1500 }
  );
  assert.equal(rewards(start), 0);
  const twice = play(start, now, {
    type: 'add',
    habit: 'water',
    day: old,
    value: 500,
  });
  assert.equal(totals(twice, 'water').get(old), 2000);
  assert.equal(totals(twice, 'water').get(day), 250);
  assert.equal(rewards(twice), 10);
  const more = play(twice, now, { type: 'add', habit: 'water', day: old });
  assert.equal(rewards(more), 10);
  const undone = play(
    more,
    now,
    { type: 'undo', habit: 'water', day: old },
    { type: 'undo', habit: 'water', day: old }
  );
  assert.equal(rewards(undone), 0);
  assert.equal(
    rewards(
      play(undone, now, { type: 'add', habit: 'water', day: old, value: 500 })
    ),
    10
  );
  assert.deepEqual(undone.entries, start.entries);
});

test('a filled gap joins the streak across a month, for every kind of habit', () => {
  const before = shiftDay(day, -2);
  const made = play(emptyBook(), now, {
    type: 'create',
    name: 'Read',
    kind: 'check',
    goal: 1,
  });
  const read = made.habits.at(-1);
  assert.ok(read);
  for (const [habit, log] of [
    [read.id, { type: 'add', habit: read.id }],
    ['sleep', { type: 'add', habit: 'sleep', value: 420 }],
    ['mood', { type: 'set', habit: 'mood', value: 1 }],
    ['pushups', { type: 'set', habit: 'pushups', value: 10 }],
  ] as const) {
    const gap = play(made, now, { ...log, day }, { ...log, day: before });
    assert.equal(streak(habitOf(gap, habit), totals(gap, habit), day), 1);
    const filled = play(gap, now, { ...log, day: yesterday });
    assert.equal(streak(habitOf(filled, habit), totals(filled, habit), day), 3);
    assert.equal(rewards(filled), 30);
    assert.deepEqual(
      play(filled, now, { type: 'undo', habit, day: yesterday }),
      gap
    );
  }
});

test('an added amount is whole, above zero, within the day and never in the future', () => {
  for (const value of [0, -1, 1.5, Number.NaN, '5' as unknown as number, 1441])
    assert.throws(() =>
      play(emptyBook(), now, { type: 'add', habit: 'sleep', day, value })
    );
  assert.throws(() =>
    play(emptyBook(), now, {
      type: 'add',
      habit: 'sleep',
      day: shiftDay(day, 1),
      value: 1,
    })
  );
  assert.throws(() =>
    play(emptyBook(), now, { type: 'add', habit: 'mood', day, value: 3 })
  );
});

test('undo takes back a whole timer over midnight, but an older day never changes today', () => {
  const started = change(
    emptyBook(),
    { type: 'start' },
    new Date(2026, 1, 28, 23, 57),
    '1'
  );
  const saved = change(started, { type: 'stop' }, now, 'run');
  const undone = play(saved, now, { type: 'undo', habit: 'focus', day });
  assert.deepEqual(undone.entries, []);
  const older = play(saved, now, {
    type: 'undo',
    habit: 'focus',
    day: yesterday,
  });
  assert.deepEqual([...totals(older, 'focus')], [[day, 2]]);
  // Another timer that ends in the same way stays.
  const both = play({ ...saved, started: started.started }, now, {
    type: 'stop',
  });
  assert.deepEqual(
    play(both, now, { type: 'undo', habit: 'focus', day }).entries,
    saved.entries
  );
});

test('time that a timer cannot save is entered by hand, once', () => {
  const started = change(
    emptyBook(),
    { type: 'start' },
    new Date(2026, 1, 27, 0, 0),
    '1'
  );
  assert.throws(() => change(started, { type: 'stop' }, now, '2'));
  const stop = { type: 'stop', day: yesterday, value: 90 } as const;
  const saved = change(started, stop, now, '2');
  assert.deepEqual([...totals(saved, 'focus')], [[yesterday, 90]]);
  assert.equal(saved.started, null);
  assert.throws(() => change(saved, stop, now, '3'));
  assert.throws(() => change(started, { ...stop, value: 1441 }, now, '3'));
  assert.equal(started.entries.length, 0);
});

test('a change of time zone keeps the days that were logged', () => {
  const zone = process.env.TZ;
  try {
    const moment = new Date('2026-03-01T18:30:00Z');
    process.env.TZ = 'Asia/Ho_Chi_Minh';
    const east = localDay(moment);
    const logged = play(emptyBook(), moment, {
      type: 'set',
      habit: 'mood',
      day: east,
      value: 2,
    });
    process.env.TZ = 'America/Los_Angeles';
    const west = localDay(moment);
    assert.deepEqual([east, west], ['2026-03-02', '2026-03-01']);
    assert.throws(() =>
      play(logged, moment, { type: 'set', habit: 'mood', day: east, value: 3 })
    );
    const both = play(logged, moment, {
      type: 'set',
      habit: 'mood',
      day: west,
      value: 3,
    });
    assert.deepEqual(
      [...totals(both, 'mood')],
      [
        [east, 2],
        [west, 3],
      ]
    );
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});

test('an entry for an earlier day survives a restart and one retry saves it once', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'habit-restart-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const page = { project: null, isCurrent: () => true };
  // A new table on the same folder is what a restart of the app makes.
  const open = () => {
    const table = habitsTable(
      folder,
      {
        async encryptStringAsync(text) {
          return Buffer.from(text);
        },
        async decryptStringAsync(data) {
          return { result: data.toString() };
        },
      },
      { person: () => 'one', actor: () => 'session' },
      () => true,
      async () => () => [{ id: 'focus', wide: false }]
    );
    return (name: string, value = {}) =>
      table.run(name, value, page.isCurrent, page);
  };
  const first = await open()('habits.read');
  assert.ok(first.ok);
  const { revision } = first.value as Snapshot;
  const old = shiftDay(localDay(new Date()), -40);
  const action = { type: 'add', habit: 'sleep', day: old, value: 420 };
  const call = open();
  const saved = await call('habits.change', { revision, action });
  assert.ok(saved.ok);
  assert.equal((await call('habits.change', { revision, action })).ok, false);
  const again = await open()('habits.read');
  assert.ok(again.ok);
  const { book, revision: latest } = again.value as Snapshot;
  assert.equal(totals(book, 'sleep').get(old), 420);
  assert.equal(rewards(book), 10);
  // Home can enter time for a timer, but only for today.
  const started = await call('home.log', {
    revision: latest,
    action: { type: 'start' },
  });
  assert.ok(started.ok);
  const running = (started.value as Snapshot).revision;
  const stop = (on: string) =>
    call('home.log', {
      revision: running,
      action: { type: 'stop', day: on, value: 5 },
    });
  assert.equal((await stop(old)).ok, false);
  assert.equal((await stop(localDay(new Date()))).ok, true);
});

test('Home refuses a timer over midnight, to save and to undo, and nothing is written', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'habit-midnight-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 2, 1, 23, 57) });
  const table = habitsTable(
    folder,
    {
      async encryptStringAsync(text) {
        return Buffer.from(text);
      },
      async decryptStringAsync(data) {
        return { result: data.toString() };
      },
    },
    { person: () => 'one', actor: () => 'session' },
    () => true,
    async () => () => [{ id: 'focus', wide: false }]
  );
  const page = { project: null, isCurrent: () => true };
  const read = async () => {
    const answer = await table.run('habits.read', {}, page.isCurrent, page);
    assert.ok(answer.ok);
    return answer.value as Snapshot;
  };
  const send = async (name: string, action: Action) => {
    const { revision } = await read();
    const value = { action, revision };
    return (await table.run(name, value, page.isCurrent, page)).ok;
  };
  assert.equal(await send('home.log', { type: 'start' }), true);
  t.mock.timers.setTime(new Date(2026, 2, 2, 0, 2).getTime());
  const running = await read();
  assert.equal(await send('home.log', { type: 'stop' }), false);
  assert.deepEqual(await read(), running);
  assert.equal(await send('habits.change', { type: 'stop' }), true);
  const saved = await read();
  assert.deepEqual(
    saved.book.entries.map(({ day, value }) => [day, value]),
    [
      ['2026-03-01', 3],
      ['2026-03-02', 2],
    ]
  );
  const undo: Action = { type: 'undo', habit: 'focus', day: '2026-03-02' };
  assert.equal(await send('home.log', undo), false);
  assert.deepEqual(await read(), saved);
  // What belongs to today alone still works on Home.
  const add: Action = { type: 'add', habit: 'focus', day: '2026-03-02' };
  assert.equal(await send('home.log', add), true);
  assert.equal(await send('home.log', undo), true);
  assert.deepEqual((await read()).book, saved.book);
  assert.equal(await send('habits.change', undo), true);
  assert.deepEqual((await read()).book.entries, []);
});

test('a correction without a real number is refused', () => {
  for (const value of [undefined, null, '5', Number.NaN, 0.5, -1])
    for (const habit of ['water', 'mood'])
      assert.throws(() =>
        play(emptyBook(), now, { type: 'set', habit, day, value } as Action)
      );
  assert.throws(() =>
    play(emptyBook(), now, {
      type: 'add',
      habit: 'water',
      day,
      value: null,
    } as unknown as Action)
  );
});
