import assert from 'node:assert/strict';
import test from 'node:test';
import {
  levelOf,
  rewards,
  stageOf,
  startOf,
} from '../src/shared/habit-garden.ts';
import { forHome } from '../src/shared/habit-home.ts';
import {
  isArchived,
  isOff,
  isReached,
  LIMIT,
  onDay,
  streak,
  weeklyGoal,
  weekStart,
} from '../src/shared/habit-plan.ts';
import {
  type Action,
  type Book,
  change,
  emptyBook,
  localDay,
  shiftDay,
  totals,
} from '../src/shared/habits.ts';

// A Wednesday, just after midnight.
const now = new Date(2026, 6, 15, 0, 2);
const today = localDay(now);
let count = 0;
const play = (book: Book, at: Date, ...actions: Action[]) =>
  actions.reduce((all, act) => change(all, act, at, `id-${++count}`), book);
const log = (habit: string, day: string, value: number): Action => ({
  type: 'set',
  habit,
  day,
  value,
});
const habitOf = (book: Book, id: string) => {
  const habit = book.habits.find((item) => item.id === id);
  assert.ok(habit);
  return habit;
};
const later = (days: number) => new Date(2026, 6, 15 + days, 9);

test('a new goal applies from today and earlier days keep theirs', () => {
  const before = play(
    emptyBook(),
    now,
    log('water', shiftDay(today, -1), 2000),
    log('water', today, 2000)
  );
  assert.equal(rewards(before), 20);
  const edit: Action = { type: 'edit', habit: 'water', goal: 3000 };
  const raised = play(before, now, edit);
  const water = habitOf(raised, 'water');
  const yesterday = shiftDay(today, -1);
  assert.equal(onDay(water, yesterday).goal, 2000);
  assert.equal(onDay(water, today).goal, 3000);
  assert.equal(isReached(water, yesterday, 2000), true);
  assert.equal(isReached(water, today, 2000), false);
  assert.equal(rewards(raised), 10);
  assert.equal(streak(water, totals(raised, 'water'), today), 1);
  // Filling in an even older day is judged by the goal of that day.
  const filled = play(raised, now, log('water', shiftDay(today, -2), 2000));
  assert.equal(rewards(filled), 20);
  // Twice on one day keeps one earlier plan, and the first one.
  const again = habitOf(play(raised, now, { ...edit, goal: 500 }), 'water');
  assert.deepEqual(
    again.was?.map(({ until, goal }) => [until, goal]),
    [[yesterday, 2000]]
  );
  // Another day adds a second one.
  const next = habitOf(play(raised, later(3), { ...edit, goal: 500 }), 'water');
  assert.deepEqual(
    next.was?.map(({ until, goal }) => [until, goal]),
    [
      [yesterday, 2000],
      [shiftDay(today, 2), 3000],
    ]
  );
  // The same plan again changes nothing.
  assert.deepEqual(habitOf(play(raised, now, edit), 'water'), water);
});

test('a day off keeps the streak, and a day missed does not', () => {
  const days = [1, 2, 4, 5].map((back) =>
    log('pushups', shiftDay(today, -back), 10)
  );
  const book = play(emptyBook(), now, ...days);
  const plain = habitOf(book, 'pushups');
  assert.equal(streak(plain, totals(book, 'pushups'), today), 2);
  // Three days back is a Sunday.
  const resting = { ...plain, rest: [0] };
  assert.equal(isOff(resting, shiftDay(today, -3)), true);
  assert.equal(streak(resting, totals(book, 'pushups'), today), 4);
  assert.equal(
    streak({ ...plain, rest: [1] }, totals(book, 'pushups'), today),
    2
  );
  assert.equal(streak(resting, new Map(), today), 0);
});

test('weeks run from Monday to Sunday, across a year too', () => {
  assert.equal(weekStart('2026-07-13'), '2026-07-13');
  assert.equal(weekStart('2026-07-19'), '2026-07-13');
  assert.equal(weekStart('2027-01-01'), '2026-12-28');
});

test('a weekly goal earns once, whatever is logged, undone or logged again', () => {
  const monday = shiftDay(weekStart(today), -7);
  const five = [0, 1, 2, 3, 4].map((day) =>
    log('mood', shiftDay(monday, day), 1 + day)
  );
  const four = play(emptyBook(), now, ...five.slice(0, 4));
  assert.equal(rewards(four), 40);
  const met = play(four, now, ...five.slice(4));
  assert.equal(rewards(met), 70);
  const undo: Action = {
    type: 'undo',
    habit: 'mood',
    day: shiftDay(monday, 4),
  };
  assert.equal(rewards(play(met, now, undo)), 40);
  assert.equal(rewards(play(met, now, undo, ...five.slice(4))), 70);
  // A sixth day earns its own points, not the week again.
  assert.equal(
    rewards(play(met, now, log('mood', shiftDay(monday, 5), 1))),
    80
  );
  // Days on both sides of a Sunday belong to two weeks.
  const split = [2, 3, 4, 5, 7].map((day) =>
    log('mood', shiftDay(monday, day), 3)
  );
  assert.equal(rewards(play(emptyBook(), now, ...split)), 50);
});

test('days off lower the usual weekly goal, and a past week keeps its own', () => {
  const plan: Action = {
    type: 'edit',
    habit: 'mood',
    goal: 1,
    rest: [0, 2, 6],
  };
  const rested = habitOf(play(emptyBook(), now, plan), 'mood');
  const monday = weekStart(today);
  assert.equal(weeklyGoal(rested, monday), 4);
  assert.equal(weeklyGoal(rested, shiftDay(monday, -7)), 5);
  const own = habitOf(play(emptyBook(), now, { ...plan, weekly: 2 }), 'mood');
  assert.equal(weeklyGoal(own, monday), 2);
});

test('archiving keeps history and points, hides from Home and pauses the streak', () => {
  const book = play(
    emptyBook(),
    now,
    log('water', shiftDay(today, -1), 2000),
    log('water', today, 2000)
  );
  const archived = play(book, now, { type: 'archive', habit: 'water' });
  const water = habitOf(archived, 'water');
  assert.equal(isArchived(water), true);
  assert.equal(rewards(archived), 20);
  assert.deepEqual(archived.entries, book.entries);
  const home = forHome(archived, today, [
    { id: 'water', wide: false },
    { id: 'focus', wide: false },
  ]);
  assert.deepEqual(
    home.habits.map(({ id }) => id),
    ['focus']
  );
  assert.equal(home.completed, 0);
  for (const action of [
    log('water', today, 1),
    { type: 'add', habit: 'water', day: today },
    { type: 'undo', habit: 'water', day: today },
    { type: 'archive', habit: 'water' },
  ] as Action[])
    assert.throws(() => play(archived, now, action));
  // Restored on the same day, nothing is left behind.
  const same = play(archived, now, { type: 'restore', habit: 'water' });
  assert.deepEqual(habitOf(same, 'water').pauses, []);
  // Four days later the streak goes on where it stopped.
  const back = play(archived, later(4), { type: 'restore', habit: 'water' });
  const day = localDay(later(4));
  assert.equal(isArchived(habitOf(back, 'water')), false);
  assert.equal(streak(habitOf(back, 'water'), totals(back, 'water'), day), 2);
  const logged = play(back, later(4), log('water', day, 2000));
  assert.equal(
    streak(habitOf(logged, 'water'), totals(logged, 'water'), day),
    3
  );
  assert.throws(() => play(back, now, { type: 'restore', habit: 'water' }));
});

test('a running timer keeps its habit, and an archived one starts no timer', () => {
  const running = play(emptyBook(), now, { type: 'start' });
  const archive: Action = { type: 'archive', habit: 'focus' };
  assert.throws(() => play(running, now, archive));
  const archived = play(running, now, { type: 'cancel' }, archive);
  assert.throws(() => play(archived, now, { type: 'start' }));
});

test('impossible plans are refused and nothing changes', () => {
  const book = emptyBook();
  const edit = { type: 'edit', habit: 'water', goal: 2000 };
  for (const wrong of [
    { ...edit, goal: 0 },
    { ...edit, goal: 1.5 },
    { ...edit, goal: 1000000 },
    { ...edit, goal: '5' },
    { ...edit, habit: 'none' },
    { ...edit, habit: 'mood', goal: 2 },
    { ...edit, habit: 'sleep', goal: 1441 },
    { ...edit, step: 0 },
    { ...edit, step: 1.5 },
    { ...edit, step: 1000000 },
    { ...edit, step: '5' },
    { ...edit, habit: 'mood', goal: 1, step: 2 },
    { ...edit, habit: 'sleep', goal: 420, step: 1441 },
    { ...edit, name: '  ' },
    { ...edit, name: 'x'.repeat(61) },
    { ...edit, weekly: 0 },
    { ...edit, weekly: 8 },
    { ...edit, rest: [7] },
    { ...edit, rest: [-1] },
    { ...edit, rest: 'no' },
    { ...edit, rest: [0, 1, 2, 3, 4, 5, 6] },
    { type: 'create', name: 'A', kind: 'count', goal: 1, rest: [9] },
    { type: 'create', name: 'A', kind: 'rating', goal: 1 },
    { type: 'restore', habit: 'water' },
  ])
    assert.throws(
      () => play(book, now, wrong as Action),
      JSON.stringify(wrong)
    );
  assert.deepEqual(book, emptyBook());
});

test('names can change, and a usual one can come back', () => {
  const edit: Action = { type: 'edit', habit: 'water', goal: 2000 };
  const named = play(emptyBook(), now, { ...edit, name: ' Tea ' });
  assert.equal(habitOf(named, 'water').name, 'Tea');
  assert.equal(habitOf(named, 'water').was, undefined);
  assert.equal(habitOf(play(named, now, edit), 'water').name, undefined);
  const own = play(emptyBook(), now, {
    type: 'create',
    name: 'Read',
    kind: 'check',
    goal: 1,
  });
  const id = own.habits.at(-1)?.id ?? '';
  // Your own habit has no usual name.
  assert.throws(() => play(own, now, { type: 'edit', habit: id, goal: 1 }));
});

test('earlier plans have a limit and the last change past it is refused', () => {
  let book = emptyBook();
  const set = (index: number): Action => ({
    type: 'edit',
    habit: 'water',
    goal: 100 + index,
  });
  for (let index = 0; index < LIMIT; index++)
    book = play(book, later(index), set(index));
  assert.equal(habitOf(book, 'water').was?.length, LIMIT);
  assert.throws(() => play(book, later(LIMIT), set(LIMIT)));
});

test('damaged values never earn points and never lose an entry', () => {
  const book = play(emptyBook(), now, log('water', today, 2000));
  for (const wrong of [
    { goal: 0 },
    { goal: -5 },
    { goal: null },
    { goal: 'x' },
    { goal: 9000, rest: [99], weekly: 0 },
    { goal: 9000, was: [{ until: '2999-01-01', goal: 0 }] },
  ]) {
    const water = { ...habitOf(book, 'water'), ...wrong } as never;
    const broken = { ...book, habits: [water] };
    assert.equal(rewards(broken), 0, JSON.stringify(wrong));
    assert.equal(broken.entries.length, 1);
  }
});

test('levels need more and more points, and plants grow with reached days', () => {
  assert.deepEqual([1, 2, 3, 4, 5].map(startOf), [0, 50, 150, 300, 500]);
  for (let level = 1; level < 40; level++) {
    assert.equal(levelOf(startOf(level)), level);
    if (level > 1) assert.equal(levelOf(startOf(level) - 1), level - 1);
  }
  assert.deepEqual(
    [0, 1, 2, 3, 7, 14, 29, 30, 999].map(stageOf),
    [0, 1, 1, 2, 3, 4, 4, 5, 5]
  );
});

test('the quick add changes on its own and no earlier entry with it', () => {
  const past = shiftDay(today, -1);
  const add = (day: string): Action => ({ type: 'add', habit: 'water', day });
  const before = play(emptyBook(), now, log('water', past, 2000), add(today));
  const edit: Action = { type: 'edit', habit: 'water', goal: 2000, step: 350 };
  const changed = play(before, now, edit);
  const water = habitOf(changed, 'water');
  assert.deepEqual([water.step, water.goal, water.was], [350, 2000, undefined]);
  assert.deepEqual(changed.entries, before.entries);
  assert.equal(rewards(changed), rewards(before));
  // Today, an earlier day, and undo.
  const added = play(changed, now, add(today), add(past));
  assert.equal(totals(added, 'water').get(today), 600);
  assert.equal(totals(added, 'water').get(past), 2350);
  const undone = play(added, now, { type: 'undo', habit: 'water', day: past });
  assert.equal(totals(undone, 'water').get(past), 2000);
  // A change of the goal alone keeps the quick add.
  const goal = play(changed, now, { type: 'edit', habit: 'water', goal: 2500 });
  assert.deepEqual(
    [habitOf(goal, 'water').step, habitOf(goal, 'water').goal],
    [350, 2500]
  );
  const own = play(emptyBook(), now, {
    type: 'create',
    name: 'Tea',
    kind: 'count',
    goal: 4,
    step: 2,
  });
  assert.equal(own.habits.at(-1)?.step, 2);
});
