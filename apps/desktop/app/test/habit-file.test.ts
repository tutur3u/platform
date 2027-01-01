import assert from 'node:assert/strict';
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { habitsTable } from '../src/main/habits/table.ts';
import { fromFile, type Stored, toFile } from '../src/shared/habit-file.ts';
import { rewards } from '../src/shared/habit-garden.ts';
import { type Card, forHome, type Layout } from '../src/shared/habit-home.ts';
import { isArchived, onDay, streak } from '../src/shared/habit-plan.ts';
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

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const now = new Date(2026, 6, 15, 9);
const day = localDay(now);
let count = 0;
const play = (book: Book, at: Date, ...actions: Action[]) =>
  actions.reduce((all, act) => change(all, act, at, `id-${++count}`), book);
const habitOf = (book: Book, id: string) => {
  const habit = book.habits.find((item) => item.id === id);
  assert.ok(habit);
  return habit;
};

/** The real table on a folder of its own, with a keychain that hides nothing. */
function start(t: TestContext) {
  const folder = mkdtempSync(join(tmpdir(), 'habit-file-'));
  let cards: Layout = [];
  t.after(() => rmSync(folder, { recursive: true, force: true }));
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
    async () => () => cards
  );
  const page = { project: null, isCurrent: () => true };
  const call = (name: string, value = {}) =>
    table.run(name, value, page.isCurrent, page);
  const read = async (name = 'habits.read') => {
    const answer = await call(name);
    assert.ok(answer.ok);
    return answer.value as Snapshot;
  };
  const send = async (action: unknown, name = 'habits.change') =>
    call(name, { action, revision: (await read()).revision });
  const path = () => join(folder, readdirSync(folder)[0] ?? '');
  const stored = () => JSON.parse(readFileSync(path(), 'utf8'));
  const store = (book: unknown) => {
    const file = stored();
    file.state.book = book;
    writeFileSync(path(), JSON.stringify(file));
  };
  const arrange = (next: Layout) => {
    cards = next;
  };
  return { read, send, stored, store, arrange };
}

const both: Layout = [
  { id: 'water', wide: false },
  { id: 'focus', wide: false },
];

test('what is private or came later is kept beside the habits', () => {
  const book = play(
    emptyBook(),
    now,
    {
      type: 'edit',
      habit: 'focus',
      name: 'Secret',
      goal: 50,
      rest: [0],
      weekly: 3,
    },
    { type: 'archive', habit: 'water' },
    { type: 'create', name: 'Read', kind: 'check', goal: 1, rest: [6] }
  );
  const file = copy(toFile(book));
  assert.equal(file.habits.length, 7);
  for (const habit of file.habits)
    assert.deepEqual(
      Object.keys(habit).filter(
        (key) => !['id', 'kind', 'step', 'goal'].includes(key)
      ),
      Object.hasOwn(file.plans ?? {}, habit.id) && habit.name === 'Read'
        ? ['name']
        : []
    );
  assert.equal(habitOf(file, 'focus').goal, 50);
  assert.deepEqual(copy(fromFile(file)), copy(book));
  // A book without any of it looks as it always did.
  assert.deepEqual(copy(toFile(emptyBook())), copy(emptyBook()));
});

test('whatever can be done on any date can be read again', () => {
  // The same row of numbers each time.
  let seed = 7;
  const pick = (below: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % below;
  };
  let done = 0;
  for (let round = 0; round < 40; round++) {
    let book = emptyBook();
    let at = 15;
    for (let step = 0; step < 40; step++) {
      // The date goes back as often as a traveller could make it.
      at += pick(5) - 1;
      const date = new Date(2026, 6, at, 12);
      const habit = ['water', 'focus', 'mood'][pick(3)] ?? 'water';
      const edit: Action = {
        type: 'edit',
        habit,
        name: pick(2) ? 'Mine' : undefined,
        goal: habit === 'mood' ? 1 : 1 + pick(3),
        rest: pick(2) ? [pick(7)] : [],
        weekly: pick(2) ? 1 + pick(7) : undefined,
      };
      const action: Action =
        pick(3) > 0 ? edit : { type: pick(2) ? 'archive' : 'restore', habit };
      try {
        book = play(book, date, action);
        done++;
      } catch {
        continue;
      }
      const again = fromFile(copy(toFile(book)));
      assert.ok(again.habits.every((item) => !item.damaged));
      assert.deepEqual(copy(again), copy(book));
      if (action.type === 'edit')
        assert.equal(
          onDay(habitOf(book, habit), localDay(date)).goal,
          action.goal
        );
    }
  }
  assert.ok(done > 800, String(done));
});

test('a date that went back changes the plan from that date on', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 2, 2, 9) });
  const { read, send } = start(t);
  const edit = { type: 'edit', habit: 'water' };
  assert.ok((await send({ ...edit, goal: 3000 })).ok);
  t.mock.timers.setTime(new Date(2026, 2, 1, 22).getTime());
  assert.equal(
    onDay(habitOf((await read()).book, 'water'), '2026-03-01').goal,
    2000
  );
  assert.ok((await send({ ...edit, goal: 2500 })).ok);
  const water = habitOf((await read()).book, 'water');
  assert.deepEqual(
    ['2026-02-28', '2026-03-01', '2026-03-02', '2026-03-03'].map(
      (date) => onDay(water, date).goal
    ),
    [2000, 2500, 2500, 2500]
  );
});

test('damaged plans earn nothing, keep every entry and are written back as they were', async (t) => {
  const { read, send, stored, store } = start(t);
  assert.ok(
    (
      await send({
        type: 'set',
        habit: 'mood',
        day: localDay(new Date()),
        value: 3,
      })
    ).ok
  );
  const good = stored().state.book as Stored;
  assert.equal(rewards((await read()).book), 10);
  const plans = [
    { weekly: 0 },
    { weekly: '1' },
    { rest: [99] },
    { rest: 'no' },
    { rest: [0, 0, 0, 0, 0, 0] },
    { was: [{ until: '2026-02-01', goal: 1, rest: [0, 0] }] },
    { damaged: true },
    { damaged: { kept: null } },
    { was: 'no' },
    { was: [{ until: '2999-01-01', goal: 0 }] },
    { was: [{ until: 'x', goal: 1 }] },
    {
      was: [
        { until: '2026-02-02', goal: 1 },
        { until: '2026-02-01', goal: 1 },
      ],
    },
    { pauses: [{ from: '2026-02-30' }] },
    { pauses: [{ from: '2026-02-02' }, { from: '2026-02-03' }] },
    { pauses: [{ from: '2026-02-02', to: '2026-02-01' }] },
    { name: 5 },
    7,
    null,
  ].map((mood) => ({ ...good, plans: { mood } }));
  const goals = [0, -5, null, '1', 1.5].map((goal) => ({
    ...good,
    habits: good.habits.map((habit) =>
      habit.id === 'mood' ? { ...habit, goal } : habit
    ),
  }));
  for (const [index, wrong] of [...plans, ...goals].entries()) {
    store(wrong);
    const { book } = await read();
    const what = JSON.stringify(
      index < plans.length
        ? plans[index]?.plans
        : goals[index - plans.length]?.habits.at(-1)
    );
    const mood = habitOf(book, 'mood');
    assert.ok(mood.damaged, what);
    assert.equal(rewards(book), 0, what);
    assert.equal(streak(mood, totals(book, 'mood'), localDay(new Date())), 0);
    assert.deepEqual(book.entries, good.entries);
    // Other habits go on, and nothing is written over what is wrong.
    assert.ok(
      (await send({ type: 'add', habit: 'water', day: localDay(new Date()) }))
        .ok
    );
    for (const action of [
      { type: 'undo', habit: 'mood', day: localDay(new Date()) },
      { type: 'add', habit: 'mood', day: localDay(new Date()), value: 1 },
      { type: 'set', habit: 'mood', day: localDay(new Date()), value: 1 },
      { type: 'edit', habit: 'mood', goal: 1 },
      { type: 'archive', habit: 'mood' },
      { type: 'restore', habit: 'mood' },
    ])
      assert.equal((await send(action)).ok, false, what);
    const after = stored().state.book;
    assert.deepEqual(after.habits, copy(wrong.habits), what);
    assert.deepEqual(
      after.plans,
      'plans' in wrong ? copy(wrong.plans) : undefined
    );
    assert.equal(after.entries.length, 2);
  }
});

test('Home gets no name, plan, break or entry that it does not draw', async (t) => {
  const { read, send, arrange } = start(t);
  const today = localDay(new Date());
  const back = (days: number) => shiftDay(today, -days);
  const private_ = /Secret|name|was|weekly|rest"|pauses|until|damaged|plans/;
  for (const action of [
    { type: 'set', habit: 'water', day: back(1), value: 2000 },
    { type: 'set', habit: 'focus', day: back(2), value: 25 },
    { type: 'edit', habit: 'water', name: 'Secret', goal: 3000, weekly: 2 },
    { type: 'edit', habit: 'focus', name: 'Secret', goal: 50 },
  ])
    assert.ok((await send(action)).ok);
  arrange(both);
  const answers = async () => {
    const cards = await read('home.cards');
    const log = await send(
      { type: 'add', habit: 'water', day: today },
      'home.log'
    );
    return [cards, log.ok ? log.value : null] as (Snapshot | null)[];
  };
  for (const answer of await answers()) {
    assert.ok(answer);
    assert.doesNotMatch(JSON.stringify(answer), private_);
    const { book } = answer;
    assert.deepEqual(Object.keys(habitOf(book, 'water')), [
      'id',
      'kind',
      'step',
      'goal',
    ]);
    assert.equal(habitOf(book, 'water').goal, 3000);
    // Yesterday was reached by the goal it had.
    assert.equal(book.marks?.water?.[back(1)], 'reached');
    assert.equal(Object.keys(book.marks?.water ?? {}).length, 7);
  }
  assert.ok((await send({ type: 'archive', habit: 'water' })).ok);
  assert.ok((await send({ type: 'archive', habit: 'focus' })).ok);
  const [answer, log] = await answers();
  assert.equal(log, null);
  assert.ok(answer);
  assert.deepEqual(answer.book.habits, []);
  assert.deepEqual(answer.book.entries, []);
  assert.deepEqual(answer.book.marks, {});
  assert.deepEqual(answer.book.streaks, {});
  assert.doesNotMatch(JSON.stringify(answer), private_);
  assert.ok((await send({ type: 'restore', habit: 'water' })).ok);
  const restored = await read('home.cards');
  assert.deepEqual(
    restored.book.habits.map(({ id }) => id),
    ['water']
  );
  assert.ok(restored.book.entries.every(({ habit }) => habit === 'water'));
  assert.doesNotMatch(JSON.stringify(restored), private_);
});

test('a timer that an older app started on an archived habit is saved in Habits only', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now });
  const { read, send, stored, store, arrange } = start(t);
  assert.ok((await send({ type: 'archive', habit: 'focus' })).ok);
  const book = stored().state.book;
  const running = { ...book, started: now.getTime() - 30 * 60000 };
  arrange(both);
  store(running);
  const home = (await read('home.cards')).book;
  assert.equal(home.started, null);
  // Water is there, so nothing below is refused for want of its card.
  assert.deepEqual(
    home.habits.map(({ id }) => id),
    ['water']
  );
  const before = stored();
  for (const action of [
    { type: 'stop' },
    { type: 'cancel' },
    { type: 'stop', day, value: 5 },
    { type: 'cancel', habit: 'water' },
    { type: 'stop', habit: 'water' },
    { type: 'stop', habit: 'water', day, value: 5 },
  ]) {
    assert.equal((await send(action, 'home.log')).ok, false);
    assert.deepEqual(stored(), before);
  }
  const drink = { type: 'add', habit: 'water', day };
  assert.ok((await send(drink, 'home.log')).ok);
  for (const [action, value] of [
    [{ type: 'stop' }, 30],
    [{ type: 'stop', day, value: 20 }, 20],
  ] as const) {
    store(running);
    assert.ok((await send(action)).ok);
    const saved = (await read()).book;
    assert.equal(saved.started, null);
    assert.equal(totals(saved, 'focus').get(day), value);
    assert.equal(isArchived(habitOf(saved, 'focus')), true);
    assert.deepEqual(saved.habits, fromFile(book).habits);
  }
  assert.deepEqual(forHome((await read()).book, day, both).entries, []);
});

test('a timer that names another habit does nothing on Home', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now });
  const { read, send, stored, store, arrange } = start(t);
  assert.ok((await send({ type: 'add', habit: 'water', day })).ok);
  arrange(both);
  const { book } = stored().state;
  const running = { ...book, started: now.getTime() - 30 * 60000 };
  for (const [from, action] of [
    [book, { type: 'start' }],
    [running, { type: 'stop' }],
    [running, { type: 'stop', day, value: 5 }],
    [running, { type: 'cancel' }],
  ]) {
    store(from);
    const before = stored();
    const other = { ...action, habit: 'water' };
    assert.equal((await send(other, 'home.log')).ok, false);
    assert.deepEqual(stored(), before);
    // Without the name it is a usual press.
    assert.ok((await send(action, 'home.log')).ok);
    assert.equal(
      (await read()).book.started,
      action.type === 'start' ? now.getTime() : null
    );
  }
});

test('Home changes no goal, archive or points of the cards it shows', async (t) => {
  const { send, stored, store, arrange } = start(t);
  assert.ok((await send({ type: 'start' })).ok);
  arrange(both);
  for (const action of [
    { type: 'rewards', enabled: false },
    { type: 'edit', habit: 'water', goal: 3000 },
    { type: 'archive', habit: 'water' },
    { type: 'create', name: 'Read', kind: 'check', goal: 1 },
  ]) {
    const before = stored();
    assert.equal((await send(action, 'home.log')).ok, false);
    assert.deepEqual(stored(), before);
    // Habits itself may do the same.
    assert.ok((await send(action)).ok);
    assert.notDeepEqual(stored().state.book, before.state.book);
    store(before.state.book);
  }
});

test('without a readable list the habits still open, count and save', async (t) => {
  const { read, send, stored, store } = start(t);
  const today = localDay(new Date());
  assert.ok(
    (await send({ type: 'set', habit: 'mood', day: today, value: 2 })).ok
  );
  assert.ok(
    (await send({ type: 'edit', habit: 'water', name: 'Secret', goal: 3000 }))
      .ok
  );
  const good = stored().state.book as Stored;
  for (const list of [
    undefined,
    null,
    'no',
    5,
    true,
    [],
    [{ name: 'Secret' }],
  ]) {
    store({ ...good, plans: list });
    const { book } = await read();
    assert.ok(book.habits.every((habit) => !habit.damaged));
    assert.equal(habitOf(book, 'water').goal, 3000);
    assert.deepEqual(book.entries, good.entries);
    assert.equal(rewards(book), 10);
    assert.equal((await read('home.cards')).book.xp, 10);
    assert.ok((await send({ type: 'add', habit: 'water', day: today })).ok);
    assert.ok((await send({ type: 'edit', habit: 'water', goal: 2500 })).ok);
    assert.equal(habitOf((await read()).book, 'water').goal, 2500);
  }
});

test('the plan of a habit that is gone or changed harms nothing', async (t) => {
  const { read, send, stored, store, arrange } = start(t);
  const today = localDay(new Date());
  for (const action of [
    { type: 'set', habit: 'water', day: today, value: 3000 },
    { type: 'edit', habit: 'water', name: 'Secret', goal: 3000, weekly: 1 },
    { type: 'set', habit: 'mood', day: today, value: 2 },
  ])
    assert.ok((await send(action)).ok);
  const good = stored().state.book as Stored;
  // Ten for each of the two days, and the week of one day.
  assert.equal(rewards((await read()).book), 40);
  store({ ...good, habits: good.habits.filter(({ id }) => id !== 'water') });
  const gone = (await read()).book;
  assert.equal(rewards(gone), 10);
  assert.ok(gone.habits.every(({ name }) => name === undefined));
  arrange([{ id: 'focus', wide: true }]);
  const home = await read('home.cards');
  assert.deepEqual(
    home.book.habits.map(({ id }) => id),
    ['focus']
  );
  assert.doesNotMatch(JSON.stringify(home), /Secret|water/);
  assert.ok((await send({ type: 'start' })).ok);
  assert.equal(stored().state.book.entries.length, 2);
  // Another target counts from then on, and earlier days keep theirs.
  store({
    ...good,
    habits: good.habits.map((habit) =>
      habit.id === 'water' ? { ...habit, goal: 4000 } : habit
    ),
  });
  const changed = await read();
  const water = habitOf(changed.book, 'water');
  assert.deepEqual(
    [onDay(water, today).goal, onDay(water, shiftDay(today, -1)).goal],
    [4000, 2000]
  );
  assert.equal(rewards(changed.book), 10);
  // Another kind makes the plan impossible, so it earns nothing.
  store({
    ...good,
    habits: good.habits.map((habit) =>
      habit.id === 'water' ? { ...habit, kind: 'check', goal: 1 } : habit
    ),
  });
  assert.equal(rewards((await read()).book), 10);
  assert.doesNotMatch(JSON.stringify(await read('home.cards')), /Secret/);
});

test('signed out, a new goal and quick add survive a restart with backfill and undo', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'habit-guest-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const page = { project: null, isCurrent: () => true };
  const today = localDay(new Date());
  const past = shiftDay(today, -1);
  // Every call opens the app again.
  const call = (name: string, value: object) =>
    habitsTable(
      folder,
      {
        async encryptStringAsync(text) {
          return Buffer.from(text);
        },
        async decryptStringAsync(data) {
          return { result: data.toString() };
        },
      },
      { person: () => null, actor: () => 'guest' },
      () => true
    ).run(name, value, page.isCurrent, page);
  const read = async () => {
    const answer = await call('habits.read', {});
    assert.ok(answer.ok);
    return answer.value as Snapshot;
  };
  const send = async (action: Action) => {
    const { revision } = await read();
    assert.ok((await call('habits.change', { action, revision })).ok);
  };
  await send({ type: 'set', habit: 'meals', day: past, value: 1 });
  const points = rewards((await read()).book);
  await send({ type: 'edit', habit: 'meals', goal: 3, step: 2 });
  assert.equal(rewards((await read()).book), points);
  await send({ type: 'add', habit: 'meals', day: today });
  await send({ type: 'add', habit: 'meals', day: past });
  const added = (await read()).book;
  assert.equal(totals(added, 'meals').get(today), 2);
  assert.equal(totals(added, 'meals').get(past), 3);
  await send({ type: 'undo', habit: 'meals', day: past });
  const { book } = await read();
  assert.equal(totals(book, 'meals').get(past), 1);
  assert.equal(onDay(habitOf(book, 'meals'), past).goal, 1);
  assert.equal(onDay(habitOf(book, 'meals'), today).goal, 3);
  assert.equal(rewards(book), points);
});

test('a quick add that nobody can press is damaged', () => {
  for (const step of [0, 1.5, '5', undefined, 1000000]) {
    const file = copy(toFile(emptyBook()));
    Object.assign(habitOf(file, 'water'), { step });
    const book = fromFile(file);
    assert.ok(habitOf(book, 'water').damaged, String(step));
    assert.deepEqual(toFile(book).habits, file.habits);
  }
});

test('a file that says itself that something is damaged is written back whole', async (t) => {
  const { read, send, stored, store } = start(t);
  const today = localDay(new Date());
  assert.ok((await send({ type: 'add', habit: 'water', day: today })).ok);
  const good = stored().state.book as Stored;
  for (const damaged of [true, null, undefined, { kept: null, plan: 1 }]) {
    const inHabit = {
      ...good,
      habits: good.habits.map((habit) =>
        habit.id === 'mood' ? { ...habit, damaged: damaged ?? null } : habit
      ),
    };
    const inPlan = {
      ...good,
      plans: { mood: { weekly: 3, damaged: damaged ?? null } },
    };
    for (const wrong of [inHabit, inPlan]) {
      store(wrong);
      assert.ok((await send({ type: 'add', habit: 'water', day: today })).ok);
      const { book } = await read();
      assert.ok(habitOf(book, 'mood').damaged);
      assert.equal(book.habits.length, good.habits.length);
      assert.deepEqual(stored().state.book.habits, copy(wrong.habits));
      assert.deepEqual(
        stored().state.book.plans,
        'plans' in wrong ? copy(wrong.plans) : undefined
      );
    }
  }
});

test('Home gets a log only while its card is there', async (t) => {
  const { read, send, arrange } = start(t);
  const today = localDay(new Date());
  const log = (habit: string) => ({ type: 'add', habit, day: today });
  assert.ok((await send(log('water'))).ok);
  assert.ok((await send(log('focus'))).ok);
  assert.ok((await send({ type: 'start' })).ok);
  const check = async (ids: string[]) => {
    const { book } = await read('home.cards');
    const names = [...book.habits.map(({ id }) => id)].sort();
    assert.deepEqual(names, ids);
    assert.deepEqual(
      [...new Set(book.entries.map((e) => e.habit))].sort(),
      ids
    );
    assert.deepEqual(Object.keys(book.marks ?? {}).sort(), ids);
    assert.deepEqual(Object.keys(book.streaks ?? {}).sort(), ids);
    assert.equal(book.started !== null, ids.includes('focus'));
  };
  await check([]);
  assert.equal((await send(log('water'), 'home.log')).ok, false);
  for (const ids of [
    ['water'],
    ['focus', 'water'],
    ['focus'],
    [],
  ] satisfies Card[][]) {
    arrange(ids.map((id) => ({ id, wide: false })));
    await check(ids);
    for (const id of ['water', 'focus'])
      assert.equal(
        (await send(log(id), 'home.log')).ok,
        ids.some((card) => card === id)
      );
  }
  // Nothing was lost on the way.
  assert.equal((await read()).book.entries.length, 6);
});

test('a damaged Focus starts no timer, and one that runs can end', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now });
  const { read, send, stored, store } = start(t);
  assert.ok((await send({ type: 'add', habit: 'focus', day })).ok);
  const book = { ...stored().state.book, plans: { focus: 5 } };
  store(book);
  assert.equal((await send({ type: 'start' })).ok, false);
  assert.deepEqual(stored().state.book, book);
  for (const [action, value] of [
    [{ type: 'cancel' }, 5],
    [{ type: 'stop' }, 35],
    [{ type: 'stop', day, value: 20 }, 25],
  ] as const) {
    store({ ...book, started: now.getTime() - 30 * 60000 });
    assert.ok((await send(action)).ok);
    const saved = (await read()).book;
    assert.equal(saved.started, null);
    assert.equal(totals(saved, 'focus').get(day), value);
    assert.deepEqual(stored().state.book.plans, book.plans);
    assert.deepEqual(stored().state.book.habits, book.habits);
  }
});

test('a usual habit of another kind is damaged', () => {
  const file = copy(toFile(emptyBook()));
  Object.assign(habitOf(file, 'meals'), { kind: 'check' });
  const meals = habitOf(fromFile(file), 'meals');
  assert.ok(meals.damaged);
  assert.equal(meals.kind, 'count');
  assert.deepEqual(toFile(fromFile(file)).habits, file.habits);
});
