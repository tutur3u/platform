import assert from 'node:assert/strict';
import test from 'node:test';
import {
  checkedLayout,
  defaults,
  forHome,
  type Layout,
  move,
} from '../src/shared/habit-home.ts';
import { change, emptyBook } from '../src/shared/habits.ts';

test('layout preserves order, widths and removal across restart, reset is fresh', () => {
  const layout = move(defaults(), 1, -1).slice(0, 2);
  layout[0]!.wide = true;
  assert.deepEqual(checkedLayout(JSON.parse(JSON.stringify(layout))), [
    { id: 'tasks', wide: true },
    { id: 'calendar', wide: false },
  ]);
  assert.equal(defaults()[0]?.wide, false);
  assert.throws(() => checkedLayout([...layout, ...layout]));
  assert.throws(() => checkedLayout([{ id: 'mood', wide: false }]));
});

test('Home sees quick logs without private entries or custom names', () => {
  const now = new Date(2026, 5, 1, 12);
  const day = '2026-06-01';
  const custom = change(
    emptyBook(),
    { type: 'create', kind: 'check', name: 'Private', goal: 1 },
    now,
    'custom'
  );
  const book = change(
    custom,
    { type: 'add', day, habit: 'meals' },
    now,
    'secret'
  );
  const others = defaults().filter(({ id }) => id !== 'habits');
  assert.deepEqual(forHome(book, day, others).habits, []);
  const home = forHome(book, day, [
    { id: 'water', wide: false },
    { id: 'focus', wide: false },
  ]);
  assert.deepEqual(
    home.habits.map(({ id }) => id),
    ['water', 'focus']
  );
  assert.deepEqual(home.entries, []);
  assert.doesNotMatch(JSON.stringify(home), /Private|secret|meals|sleep|mood/);
});

test('XP follows completed days, undo and the local opt-out', () => {
  const now = new Date(2026, 5, 1, 12);
  const day = '2026-06-01';
  const add = { type: 'add', habit: 'meals', day } as const;
  const first = change(emptyBook(), add, now, 'first');
  const second = change(first, add, now, 'second');
  assert.equal(forHome(second, day, []).xp, 10);
  assert.equal(forHome(first, '2026-06-15', []).xp, 10);
  assert.equal(
    forHome(change(first, { ...add, type: 'undo' }, now, 'undo'), day, []).xp,
    0
  );
  const hidden = change(first, { type: 'rewards', enabled: false }, now, 'off');
  assert.equal(forHome(hidden, day, []).xp, 0);
  assert.equal(forHome(hidden, day, []).rewardsOff, true);
});

test('Home preserves a streak longer than the visible week across midnight', () => {
  const now = new Date(2026, 5, 10, 12);
  let book = emptyBook();
  for (let i = 1; i <= 10; i++) {
    const day = '2026-06-' + String(i).padStart(2, '0');
    book = change(
      book,
      { type: 'set', habit: 'water', day, value: 2000 },
      now,
      day
    );
  }
  const cards: Layout = [{ id: 'water', wide: false }];
  const home = forHome(book, '2026-06-10', cards);
  assert.equal(home.entries.length, 7);
  assert.equal(home.streaks?.water, 10);
  assert.equal(forHome(book, '2026-06-11', cards).streaks?.water, 10);
  assert.equal(forHome(book, '2026-06-12', cards).streaks?.water, 0);
});
