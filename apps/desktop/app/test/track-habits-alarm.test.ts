import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { totals } from '../src/shared/habits.ts';
import { minute, standard } from '../src/shared/pomodoro.ts';
import { closedNotes, notes } from './fake-electron.ts';
import {
  trackerClock,
  openChosen,
  setLocked,
  start,
  day,
  settle,
  open,
  begin,
  ok,
} from './track-habits-help.ts';

/** Somebody with an account, and the real clock. */
function withClock(t: TestContext) {
  const app = open(t, ['Date', 'setTimeout']);
  const clock = trackerClock(app.folder, () => {});
  t.after(() => clock.clear());
  clock.attach(app.table);
  app.state.person = 'somebody';
  app.state.relay = clock.watch;
  /** The person opens the other place. */
  const go = async (place: 'mac' | 'account') => {
    app.state.place = place;
    clock.refresh();
    await settle();
  };
  /** What has been said while this time went by. */
  const during = async (minutes: number) => {
    const from = notes.length;
    t.mock.timers.tick(minutes * minute + 100);
    await settle();
    return notes.slice(from).map(({ body }) => body);
  };
  return { ...app, clock, go, during };
}

test('a block rings at its end, whichever place is open then', async (t) => {
  for (const [from, to] of [
    ['mac', 'account'],
    ['account', 'mac'],
  ] as const)
    await t.test(from, async (t) => {
      const app = withClock(t);
      await app.go(from);
      await ok(app.change('timer.change', begin));
      await app.go(to);
      assert.deepEqual(await app.during(24), []);
      const said = await app.during(1);
      assert.equal(said.length, 1);
      assert.match(
        said[0] ?? '',
        /^(Focus time is over|Đã hết giờ tập trung)$/
      );
      // It is counted where it was started, once, and said once.
      const { book } = await app.habits();
      assert.equal(totals(book, 'focus').get(day), undefined);
      const later = notes.length;
      await app.go(from);
      const mine = (await app.habits()).book;
      assert.equal(totals(mine, 'focus').get(day), 25);
      assert.equal(notes.length, later);
    });
});

/** A block runs in both places, and that of the account is open. */
async function withBoth(t: TestContext) {
  const app = withClock(t);
  t.after(() => setLocked(false));
  for (const place of ['mac', 'account'] as const) {
    await app.go(place);
    await ok(app.change('timer.change', begin));
  }
  const { plan } = await app.track();
  /** What each place says at the end of a block. */
  const sayBoth = () => {
    app.clock.watch(plan, 'finished');
    app.clock.watch(plan, 'finished', true);
  };
  return { ...app, sayBoth };
}

const ends = [
  /^(Focus time is over|Đã hết giờ tập trung)$/,
  /^(Up next|Tiếp theo)/,
];

/** Each place has told its end once, in any order, and nothing else is said. */
const toldOnce = (from: number) => {
  const said = notes.slice(from).map(({ body }) => body);
  assert.equal(said.length, 2);
  for (const end of ends)
    assert.equal(said.filter((body) => end.test(body)).length, 1);
};

test('the lock closes the notice of each place', async (t) => {
  const app = await withBoth(t);
  const from = notes.length;
  app.sayBoth();
  const shown = notes.slice(from);
  const areGone = () => shown.map((note) => closedNotes.includes(note));
  assert.deepEqual(areGone(), [false, false]);
  setLocked(true);
  assert.deepEqual(areGone(), [true, true]);
});

test('a block that ends while the app is locked is told after it, in both places', async (t) => {
  const app = await withBoth(t);
  setLocked(true);
  const from = notes.length;
  assert.deepEqual(await app.during(30), []);
  // Nor does anything speak that has not heard of the lock.
  app.sayBoth();
  assert.equal(notes.length, from);
  setLocked(false);
  await settle();
  await settle();
  toldOnce(from);
});

test('a look that the lock overtakes says nothing', async (t) => {
  const app = await withBoth(t);
  app.at(30);
  const from = notes.length;
  const { keys } = app.state;
  app.clock.refresh();
  // The file is being opened: the look is on its way, and has no answer yet.
  for (let i = 0; i < 100 && app.state.keys === keys; i++)
    await Promise.resolve();
  assert.equal(app.state.keys, keys + 1);
  setLocked(true);
  await settle();
  assert.equal(notes.length, from);
  setLocked(false);
  await settle();
  await settle();
  toldOnce(from);
});

test('blocks in both places ring, each at its own end', async (t) => {
  const app = withClock(t);
  await app.go('mac');
  await ok(app.change('timer.change', begin));
  assert.deepEqual(await app.during(10), []);
  await app.go('account');
  await ok(app.change('timer.change', begin));
  assert.equal((await app.during(15)).length, 1);
  assert.deepEqual(await app.during(9), []);
  assert.match((await app.during(1)).join(), /^(Up next|Tiếp theo)/);
});

test('a place that changes during a call of Home gets no answer of the other one, and keeps the alarm', async (t) => {
  const app = withClock(t);
  await app.go('mac');
  await ok(app.change('timer.change', begin));
  await app.go('account');
  const home = app.run('home.cards');
  await app.go('mac');
  assert.equal((await home).ok, false);
  assert.match((await app.during(25)).join(), /^(Up next|Tiếp theo)/);
});

test('a break that ends in the other place is told as a break', async (t) => {
  const app = withClock(t);
  await app.go('mac');
  await ok(app.change('timer.change', begin));
  assert.equal((await app.during(25)).length, 1);
  await ok(app.change('timer.change', begin));
  await app.go('account');
  assert.deepEqual(await app.during(standard.short - 1), []);
  assert.match(
    (await app.during(1)).join(),
    /^(Break time is over|Đã hết giờ nghỉ)$/
  );
});

test('nothing of an account is opened or said for anybody else', async (t) => {
  for (const next of [null, 'another'])
    await t.test(`${next}`, async (t) => {
      const app = withClock(t);
      await app.go('account');
      await ok(app.change('timer.change', begin));
      app.state.person = next;
      const { keys } = app.state;
      await app.go('account');
      assert.deepEqual(await app.during(30), []);
      await app.go('mac');
      assert.equal((await app.run('timer.other')).ok, true);
      assert.equal(app.state.keys, keys);
    });
});

test('a place that changes while the other one is saved gets nothing', async (t) => {
  for (const nth of [1, 2, 3])
    await t.test(`${nth}`, async (t) => {
      const app = open(t);
      app.state.person = 'somebody';
      await ok(app.change('timer.change', begin));
      app.at(30);
      app.state.place = 'mac';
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
        app.state.place = 'account';
      };
      assert.equal((await app.run('timer.other')).ok, false);
      assert.equal(left, 0);
      assert.deepEqual(all(), before);
      app.state.during = () => {};
      for (let i = 0; i < 2; i++)
        assert.equal(totals((await app.habits()).book, 'focus').get(day), 25);
      assert.equal((await app.track()).history.length, 1);
      app.state.place = 'mac';
      const { book } = await app.habits();
      assert.equal(totals(book, 'focus').get(day), undefined);
    });
});

test('no page can ask for the other place, and without Track no key is used', async (t) => {
  const app = open(t);
  assert.ok(!app.table.names.includes('timer.other'));
  app.state.person = 'somebody';
  await ok(app.change('habits.change', { type: 'start' }));
  app.state.place = 'mac';
  const { keys } = app.state;
  assert.deepEqual(await app.run('timer.other'), { ok: true, value: null });
  assert.equal(app.state.keys, keys);
  app.state.place = null;
  assert.equal((await app.run('timer.other')).ok, false);
});

test('whoever has only time on this Mac stays there after a sign-in', async (t) => {
  for (const hasChosen of [true, false])
    await t.test(`${hasChosen}`, async (t) => {
      const app = open(t);
      const mac = { store: null, planners: () => [] } as never;
      const after = () => {
        const chosen = openChosen(app.folder);
        if (hasChosen) chosen.choose('account');
        else assert.equal(chosen.now, null);
        chosen.afterSignIn(mac, true);
        return chosen.now;
      };
      assert.equal(after(), 'account');
      assert.equal(await app.manual(-30, -10), true);
      assert.equal(after(), 'mac');
    });
});
