import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { habitsTable } from '../src/main/habits/table.ts';
import { forHome, type Layout } from '../src/shared/habit-home.ts';
import {
  type Action,
  type Book,
  change,
  emptyBook,
  localDay,
  shiftDay,
  type Snapshot,
} from '../src/shared/habits.ts';

const HABITS: Layout = [{ id: 'habits', wide: true }];
const now = new Date(2026, 6, 15, 9);
const day = localDay(now);
let count = 0;
const play = (book: Book, ...actions: Action[]) =>
  actions.reduce((all, one) => change(all, one, now, `id-${++count}`), book);
const read: Action = { type: 'create', kind: 'check', name: 'Read', goal: 1 };

/** The real table on a folder of its own, and a clock that the test moves. */
function start(t: TestContext, at = now) {
  const folder = mkdtempSync(join(tmpdir(), 'home-habits-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  t.mock.timers.enable({ apis: ['Date'], now: at });
  let layout: Layout = HABITS;
  const table = habitsTable(
    folder,
    {
      encryptStringAsync: async (text) => Buffer.from(text),
      decryptStringAsync: async (data) => ({ result: data.toString() }),
    },
    { person: () => 'one', actor: () => 'session' },
    () => true,
    async () => () => layout
  );
  const page = { project: null, isCurrent: () => true };
  const ask = (name: string, value = {}) =>
    table.run(name, value, page.isCurrent, page);
  const see = async (name = 'habits.read') => {
    const answer = await ask(name);
    assert.ok(answer.ok);
    return answer.value as Snapshot;
  };
  return {
    ask,
    see,
    arrange: (next: Layout) => void (layout = next),
    send: async (action: Action, name = 'home.log') =>
      (await ask(name, { action, revision: (await see()).revision })).ok,
  };
}

test('the card Habits brings names and today, and nothing of other days or plans', () => {
  const [id] = play(emptyBook(), read).habits.slice(-1);
  assert.ok(id);
  const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
  const book = play(
    { ...emptyBook(), habits: [...emptyBook().habits, id] },
    { type: 'add', habit: id.id, day: shiftDay(day, -1) },
    { type: 'add', habit: 'water', day: shiftDay(day, -2) },
    { type: 'add', habit: 'water', day },
    { type: 'edit', habit: 'meals', goal: 1, rest: [weekday] },
    { type: 'archive', habit: 'sleep' }
  );
  const home = forHome(book, day, HABITS);
  assert.deepEqual(
    home.habits.map(({ id, name }) => name ?? id),
    ['water', 'meals', 'pushups', 'focus', 'mood', 'Read']
  );
  assert.deepEqual(
    home.entries.map(({ habit, day }) => [habit, day]),
    [['water', day]]
  );
  assert.deepEqual(home.marks?.meals, { [day]: 'off' });
  assert.deepEqual(home.streaks, {});
  assert.doesNotMatch(JSON.stringify(home), /rest|was|pauses|sleep/);
  // Water with a card of its own keeps its seven days. Without the card Habits, no name comes.
  const both = forHome(book, day, [...HABITS, { id: 'water', wide: false }]);
  assert.equal(both.entries.length, 2);
  assert.equal(Object.keys(both.marks?.water ?? {}).length, 7);
  assert.equal(Object.keys(both.marks?.pushups ?? {}).length, 1);
  const alone = forHome(book, day, [{ id: 'water', wide: false }]);
  assert.doesNotMatch(JSON.stringify(alone), /Read|pushups/);
});

test('Home logs and undoes every habit it shows, and only while the card is there', async (t) => {
  const { arrange, see, send } = start(t);
  assert.ok(await send(read, 'habits.change'));
  const own = (await see()).book.habits.at(-1)?.id ?? '';
  for (const habit of ['water', 'meals', 'pushups', 'sleep', own]) {
    assert.ok(await send({ type: 'add', habit, day }), habit);
    const { entries } = (await see()).book;
    assert.deepEqual(
      entries.map((one) => [one.habit, one.day]),
      [[habit, day]]
    );
    assert.ok(await send({ type: 'undo', habit, day }), habit);
    assert.deepEqual((await see()).book.entries, []);
  }
  assert.ok(await send({ type: 'set', habit: 'mood', day, value: 4 }));
  const before = await see();
  // An earlier day, a habit in the archive and anything but a log stay in Habits.
  const yesterday = shiftDay(day, -1);
  assert.equal(await send({ type: 'add', habit: own, day: yesterday }), false);
  assert.equal(await send({ type: 'edit', habit: own, goal: 1 }), false);
  assert.equal(await send({ type: 'archive', habit: own }), false);
  assert.deepEqual(await see(), before);
  assert.ok(await send({ type: 'archive', habit: own }, 'habits.change'));
  assert.equal(await send({ type: 'add', habit: own, day }), false);
  arrange([{ id: 'water', wide: false }]);
  assert.equal(await send({ type: 'add', habit: 'meals', day }), false);
  assert.deepEqual((await see('home.cards')).book.habits.length, 1);
  assert.ok(await send({ type: 'add', habit: 'water', day }));
});

test('the same press sent twice is saved once', async (t) => {
  const { ask, see } = start(t);
  const { revision } = await see('home.cards');
  const press = () =>
    ask('home.log', { revision, action: { type: 'add', habit: 'water', day } });
  const answers = await Promise.all([press(), press()]);
  assert.deepEqual(
    answers.map(({ ok }) => ok),
    [true, false]
  );
  assert.equal((await see()).book.entries.length, 1);
});

test('a press around midnight lands on its own day or nowhere', async (t) => {
  const { see, send } = start(t, new Date(2026, 6, 15, 23, 59, 59));
  const next = shiftDay(day, 1);
  assert.ok(await send({ type: 'add', habit: 'water', day }));
  // Not yet tomorrow.
  assert.equal(await send({ type: 'add', habit: 'water', day: next }), false);
  t.mock.timers.setTime(new Date(2026, 6, 16, 0, 0, 1).getTime());
  const before = await see();
  // The page still shows yesterday. Home changes only today, so nothing is saved.
  for (const type of ['add', 'undo'] as const)
    assert.equal(await send({ type, habit: 'water', day }), false);
  assert.deepEqual(await see(), before);
  assert.deepEqual((await see('home.cards')).book.entries, []);
  assert.ok(await send({ type: 'add', habit: 'water', day: next }));
  assert.deepEqual(
    (await see()).book.entries.map((one) => one.day),
    [day, next]
  );
});
