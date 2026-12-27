import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { habitsTable } from '../src/main/habits/table.ts';
import {
  change,
  emptyBook,
  localDay,
  shiftDay,
  type Snapshot,
  streak,
  totals,
} from '../src/shared/habits.ts';

const now = new Date(2026, 2, 1, 0, 2);
const day = localDay(now);
const yesterday = shiftDay(day, -1);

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
  assert.equal(streak(totals(first, habit), 1, day), 1);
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
  const results = await Promise.all([
    save(guest.revision),
    save(guest.revision),
  ]);
  assert.deepEqual(
    results.map((result) => result.ok),
    [true, false]
  );
  user = 'first';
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
    () => enabled
  );
  const page = { project: null, isCurrent: () => true };
  const call = (name: string, value = {}) =>
    table.run(name, value, page.isCurrent, page);
  assert.equal((await call('home.cards')).ok, false);
  enabled = true;
  const initial = await call('home.cards');
  assert.ok(initial.ok);
  const { revision } = initial.value as Snapshot;
  const today = localDay(new Date());
  for (const action of [
    { type: 'add', habit: 'meals', day: today },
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
  ]) {
    assert.equal((await call('home.log', { action, revision })).ok, false);
  }
  const action = { type: 'add', day: today, habit: 'water' };
  const saved = await call('home.log', { action, revision });
  assert.ok(saved.ok);
  assert.equal(totals((saved.value as Snapshot).book, 'water').get(today), 250);
  assert.equal(
    (await call('home.arrange', { action: [], revision })).ok,
    false
  );
  enabled = false;
  assert.equal((await call('home.cards')).ok, false);
  assert.equal((await call('habits.read')).ok, true);
});
