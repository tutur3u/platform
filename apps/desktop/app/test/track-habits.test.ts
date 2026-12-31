import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { hasLocalHabits } from '../src/main/habits/table.ts';
import { shiftDay, totals } from '../src/shared/habits.ts';
import { minute } from '../src/shared/pomodoro.ts';
import { notes } from './fake-electron.ts';
import {
  trackerClock,
  windowOr,
  setLocked,
  start,
  day,
  settle,
  open,
  begin,
  ok,
} from './track-habits-help.ts';

test('a finished block is in Habits once, whichever page asks first', async (t) => {
  const app = open(t);
  await ok(app.change('timer.change', begin));
  app.at(30);
  for (let i = 0; i < 2; i++) {
    const { book } = await app.habits();
    assert.equal(totals(book, 'focus').get(day), 25);
  }
  assert.deepEqual(app.events, ['begin', 'finished']);
  const { history } = await app.track();
  assert.deepEqual(
    history.map(({ linked, minutes }) => [linked, minutes]),
    [[true, 25]]
  );
  assert.equal(await app.manual(10, 20), false);
  assert.equal(await app.manual(25, 28), true);

  // Taken back in Habits, its time is free in Track at once.
  await ok(app.change('habits.change', { type: 'undo', habit: 'focus', day }));
  assert.equal(await app.manual(10, 20), true);
});

test('a Habits change with an old revision never lands on top of a new credit', async (t) => {
  const app = open(t);
  const { revision } = await app.habits();
  await ok(app.change('timer.change', begin));
  app.at(26);
  const action = { type: 'undo', habit: 'focus', day };
  const late = await app.run('habits.change', { revision, action });
  assert.deepEqual(late, { ok: false, why: 'changed' });
  assert.equal(totals((await app.habits()).book, 'focus').get(day), 25);
});

test('a stopwatch that Habits or Home stops is guarded as in Track', async (t) => {
  for (const name of ['habits.change', 'home.log', 'timer.change'])
    await t.test(name, async (t) => {
      const app = open(t);
      await ok(app.change('timer.change', { type: 'start', linked: true }));
      app.at(10);
      await ok(app.change(name, { type: 'stop' }));
      app.at(20);
      assert.equal(await app.manual(5, 8), false);
      assert.equal(await app.manual(10, 12), true);
      assert.equal(totals((await app.habits()).book, 'focus').get(day), 10);
    });
});

test('Habits alone makes no file of Track', async (t) => {
  const app = open(t);
  await ok(app.change('habits.change', { type: 'start' }));
  app.at(10);
  await ok(app.change('habits.change', { type: 'stop' }));
  await app.track();
  assert.deepEqual(app.files(), []);
});

test('unreadable habits stop Track, and nothing of Track is forgotten', async (t) => {
  const app = open(t);
  await ok(app.change('timer.change', begin));
  app.at(30);
  await app.track();
  const file = join(app.folder, app.files()[0] ?? '');
  const before = readFileSync(file);
  const book = readdirSync(app.folder).find((n) => n.startsWith('habits-'));
  assert.ok(book);
  const kept = readFileSync(join(app.folder, book));
  writeFileSync(join(app.folder, book), 'broken');
  assert.equal((await app.run('timer.read')).ok, false);
  assert.equal((await app.run('habits.read')).ok, false);
  assert.deepEqual(readFileSync(file), before);
  writeFileSync(join(app.folder, book), kept);
  assert.equal(await app.manual(10, 20), false);
});

test('a timer that cannot be saved hides no habits and counts once later', async (t) => {
  const app = open(t);
  await ok(app.change('timer.change', begin));
  app.at(30);
  app.state.refuses = (text) => 'plan' in JSON.parse(text).state;
  assert.equal(totals((await app.habits()).book, 'focus').get(day), undefined);
  assert.equal((await app.run('timer.read')).ok, false);
  assert.ok((await app.run('home.cards')).ok);
  const water = { type: 'add', habit: 'water', day };
  await ok(app.change('habits.change', water));
  await ok(app.change('home.log', water));
  const focus = { type: 'add', habit: 'focus', day };
  for (const action of [focus, { type: 'start' }])
    assert.equal((await app.change('habits.change', action)).ok, false);
  app.state.refuses = () => false;
  assert.equal(totals((await app.habits()).book, 'focus').get(day), 25);
  assert.equal((await app.track()).history.length, 1);
  assert.equal(totals((await app.habits()).book, 'water').get(day), 500);
  await ok(app.change('habits.change', focus));
});

test('habits are ticked, edited and logged without Track and with a broken file of it', async (t) => {
  for (const file of ['none', 'broken'] as const)
    await t.test(file, async (t) => {
      const app = open(t);
      let at = '';
      if (file === 'broken') {
        await ok(app.change('timer.change', begin));
        at = join(app.folder, app.files()[0] ?? '');
        writeFileSync(at, 'broken');
        assert.equal((await app.track()).unreadable, true);
      }
      const create = { type: 'create', name: 'Read', kind: 'check', goal: 1 };
      await ok(app.change('habits.change', create));
      const { book } = await app.habits();
      const habit = book.habits.at(-1)?.id ?? '';
      await ok(app.change('habits.change', { type: 'add', habit, day }));
      const edit = { type: 'edit', habit, name: 'Read more', goal: 1 };
      await ok(app.change('habits.change', edit));
      const water = { type: 'add', habit: 'water', day };
      await ok(app.change('habits.change', water));
      await ok(app.change('home.log', water));
      await ok(app.change('habits.change', { type: 'start' }));
      app.at(10);
      await ok(app.change('habits.change', { type: 'stop' }));
      const after = (await app.habits()).book;
      assert.equal(after.habits.at(-1)?.name, 'Read more');
      assert.deepEqual(
        [habit, 'water', 'focus'].map((id) => totals(after, id).get(day)),
        [1, 500, 10]
      );
      if (at) assert.equal(readFileSync(at, 'utf8'), 'broken');
      else assert.deepEqual(app.files(), []);
    });
});

test('a clock set back during a pause locks nothing and counts each minute once', async (t) => {
  // The second case crosses midnight, back into the day before.
  for (const [from, days] of [
    [0, [[day, 25]]],
    [
      15 * 60 - 1,
      [
        [day, 24],
        [shiftDay(day, 1), 1],
      ],
    ],
  ] as const)
    await t.test(String(from), async (t) => {
      const app = open(t);
      app.at(from);
      await ok(app.change('timer.change', begin));
      app.at(from + 2);
      await ok(app.change('timer.change', { type: 'pause' }));
      app.at(from - 30);
      await ok(app.change('timer.change', { type: 'resume' }));
      // The alarm rings before the clock has reached the first minutes again.
      app.at(from - 6);
      await app.track();
      app.at(from + 60);
      const { book } = await app.habits();
      assert.deepEqual([...totals(book, 'focus')], days);
      const action = { type: 'add', habit: 'water', day };
      await ok(app.change('habits.change', action));
      assert.equal((await app.track()).pending, false);
    });
});

test('a credit counts once when its answer or the clean-up after it is lost', async (t) => {
  for (const lost of ['habits', 'clean-up'] as const)
    await t.test(lost, async (t) => {
      const app = open(t);
      await ok(app.change('timer.change', begin));
      app.at(30);
      app.state.refuses = (text) => {
        const { state } = JSON.parse(text);
        return lost === 'habits' ? 'book' in state : state.pending === null;
      };
      const { book } = await app.habits();
      const now = lost === 'habits' ? undefined : 25;
      assert.equal(totals(book, 'focus').get(day), now);
      // In the clean-up case nothing can be taken back before it is settled.
      const undo = { type: 'undo', habit: 'focus', day };
      assert.equal((await app.change('habits.change', undo)).ok, false);
      app.state.refuses = () => false;
      for (let i = 0; i < 2; i++)
        assert.equal(totals((await app.habits()).book, 'focus').get(day), 25);
      await ok(app.change('habits.change', undo));
      const after = (await app.habits()).book;
      assert.equal(totals(after, 'focus').get(day), undefined);
    });
});

test('an account or a place that changes during a save gets nothing', async (t) => {
  // A finished block takes three saves: that it waits, its credit, its end.
  for (const what of ['person', 'place'] as const)
    for (const nth of [1, 2, 3])
      await t.test(`${what} ${nth}`, async (t) => {
        const app = open(t);
        app.state.person = 'first';
        await ok(app.change('timer.change', begin));
        app.at(30);
        const all = () =>
          readdirSync(app.folder).map((name) => [
            name,
            readFileSync(join(app.folder, name), 'utf8'),
          ]);
        let before = all();
        let left = nth;
        app.state.during = () => {
          if (--left > 0) return;
          before = all();
          if (what === 'person') app.state.person = 'second';
          else app.state.place = 'mac';
        };
        assert.equal((await app.run('timer.read')).ok, false);
        assert.equal(left, 0);
        assert.deepEqual(all(), before);
        app.state.during = () => {};
        const other = await app.track();
        assert.deepEqual([other.history, other.plan.run], [[], null]);
        assert.deepEqual(all(), before);
        app.state.person = 'first';
        app.state.place = 'account';
        const { book } = await app.habits();
        assert.equal(totals(book, 'focus').get(day), 25);
        assert.equal((await app.track()).history.length, 1);
      });
});

test('the time of this Mac stays in view after a sign-in, apart from the account', async (t) => {
  const app = open(t);
  const seen = async () => {
    const { signedIn, local, history } = await app.track();
    return [signedIn, local, history.length];
  };
  await ok(app.change('timer.change', begin));
  app.at(30);
  assert.deepEqual(await seen(), [false, true, 1]);
  app.state.person = 'somebody';
  assert.deepEqual(await seen(), [true, false, 0]);
  app.state.place = 'mac';
  assert.deepEqual(await seen(), [true, true, 1]);
  const { revision } = await app.track();
  app.state.place = null;
  const keys = app.state.keys;
  assert.equal((await app.run('timer.read')).ok, false);
  assert.equal(app.state.keys, keys);
  // What was asked for in one place never lands in the other.
  app.state.place = 'account';
  const late = await app.run('timer.change', { revision, action: begin });
  assert.deepEqual(late, { ok: false, why: 'changed' });
});

test('one passing fault of the key is not a broken file', async (t) => {
  const app = open(t);
  await ok(app.change('timer.change', begin));
  app.state.fails = 1;
  const { unreadable, plan } = await app.track();
  assert.deepEqual([unreadable, plan.run !== null], [false, true]);
});

test('a block waits while Focus is archived, and counts after it is back', async (t) => {
  const app = open(t);
  await ok(app.change('timer.change', begin));
  await ok(app.change('habits.change', { type: 'archive', habit: 'focus' }));
  app.at(30);
  const waiting = await app.track();
  assert.deepEqual([waiting.pending, waiting.canLink], [true, false]);
  assert.equal(totals((await app.habits()).book, 'focus').get(day), undefined);
  await ok(app.change('habits.change', { type: 'restore', habit: 'focus' }));
  assert.equal((await app.track()).pending, false);
  assert.equal(totals((await app.habits()).book, 'focus').get(day), 25);
});

test('each account has a timer of its own', async (t) => {
  const app = open(t);
  await ok(app.change('timer.change', begin));
  app.state.person = 'somebody';
  const other = await app.track();
  assert.deepEqual([other.plan.run, other.signedIn], [null, true]);
  app.at(30);
  assert.equal(totals((await app.habits()).book, 'focus').get(day), undefined);
  app.state.person = null;
  assert.equal(totals((await app.habits()).book, 'focus').get(day), 25);
});

test('the alarm uses no key before Track is used or while the app is locked', async (t) => {
  const app = open(t);
  t.after(() => setLocked(false));
  let changes = 0;
  const clock = trackerClock(app.folder, () => changes++);
  clock.attach(app.table);
  clock.refresh();
  await settle();
  assert.equal(app.state.keys, 0);
  await ok(app.change('timer.change', begin));
  app.at(30);
  const used = app.state.keys;
  setLocked(true);
  clock.refresh();
  await settle();
  assert.equal(app.state.keys, used);
  setLocked(false);
  while (!app.events.includes('finished')) await settle();
  assert.equal(totals((await app.habits()).book, 'focus').get(day), 25);

  const shown = notes.length;
  const { plan } = await app.track();
  clock.watch(plan, 'finished');
  assert.deepEqual([notes.length - shown, changes], [1, 1]);
  assert.match(notes.at(-1)?.body ?? '', /Up next|Tiếp theo/);
  clock.clear();
});

test('the alarm looks again after a failed look', async (t) => {
  const app = open(t, ['Date', 'setTimeout']);
  const focus = async () =>
    totals((await app.habits()).book, 'focus').get(day) ?? 0;
  const clock = trackerClock(app.folder, () => {});
  t.after(() => clock.clear());
  clock.attach(app.table);
  app.state.person = 'somebody';
  app.state.place = 'mac';
  await ok(app.change('timer.change', begin));
  app.events.length = 0;
  app.at(30);

  // Nobody can tell the place yet. The next look comes by itself.
  app.state.place = null;
  clock.refresh();
  await settle();
  app.state.place = 'mac';
  t.mock.timers.tick(4_000);
  await settle();
  assert.deepEqual(app.events, []);
  t.mock.timers.tick(1_000);
  await settle();
  assert.deepEqual(app.events, ['finished']);
  assert.equal(await focus(), 25);
});

test('without a window the alarm still rings, also for nobody', async (t) => {
  // The person closes the window, and has or has not ever chosen a place.
  for (const [person, now] of [
    [null, null],
    ['somebody', 'mac'],
    ['somebody', 'account'],
  ] as const)
    await t.test(`${person} ${now}`, async (t) => {
      const app = open(t);
      app.state.person = person;
      app.state.place = now ?? 'mac';
      await ok(app.change('timer.change', begin));
      app.at(30);
      app.state.place = windowOr(null, { now }).place?.() ?? null;
      const { history } = await app.track();
      assert.equal(history.length, 1);
      assert.ok(app.events.includes('finished'));
    });
  // A window that cannot tell the place is not the same as none.
  const window = { place: () => null };
  assert.equal(windowOr(window, { now: 'mac' }), window);
});

test('time alone, without a habit, counts as something on this Mac', async (t) => {
  const app = open(t);
  assert.equal(hasLocalHabits(app.folder), false);
  app.state.person = 'somebody';
  assert.equal(await app.manual(-30, -10), true);
  assert.equal(hasLocalHabits(app.folder), false);
  app.state.person = null;
  assert.equal(await app.manual(-30, -10), true);
  assert.equal(hasLocalHabits(app.folder), true);
});

test('Home looks at the time of the place that is open, and the alarm at the other one, too', async (t) => {
  const app = open(t);
  app.state.person = 'somebody';
  app.state.place = 'mac';
  await ok(app.change('timer.change', begin));
  app.state.looks = [0, 0];
  assert.ok((await app.run('home.cards')).ok);
  assert.deepEqual(app.state.looks, [1, 0]);
  // In the account, that time is the one of the other place.
  app.state.place = 'account';
  assert.ok((await app.run('home.cards')).ok);
  assert.deepEqual(app.state.looks, [2, 0]);
  assert.ok((await app.run('timer.other')).ok);
  assert.deepEqual(app.state.looks, [2, 1]);
});
