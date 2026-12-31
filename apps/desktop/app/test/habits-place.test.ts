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
import {
  type Action,
  localDay,
  type Snapshot,
  totals,
} from '../src/shared/habits.ts';
import type { Layout } from '../src/shared/home-layout.ts';

const today = localDay(new Date());
/** The file on this Mac, for whoever is not signed in. */
const HERE =
  'habits-74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b';
/** What Dev 1009 writes: no plans, and the habits with nothing but these fields. */
const from1009 = () =>
  JSON.stringify({
    version: 1,
    owner: HERE.slice('habits-'.length),
    state: {
      book: {
        habits: [
          { id: 'water', kind: 'count', step: 250, goal: 2000 },
          { id: 'meals', kind: 'count', step: 1, goal: 1 },
          { id: 'pushups', kind: 'count', step: 5, goal: 10 },
          { id: 'focus', kind: 'time', step: 5, goal: 25 },
          { id: 'sleep', kind: 'time', step: 30, goal: 420 },
          { id: 'mood', kind: 'rating', step: 1, goal: 1 },
          { id: 'read', name: 'Read', kind: 'check', step: 1, goal: 1 },
        ],
        entries: [
          ['a', 'water', today, 500, 'add'],
          ['b', 'read', '2026-12-20', 1, 'set'],
        ].map(([id, habit, day, value, operation]) => ({
          ...{ id, habit, day, value, operation },
          occurred_at: `${day}T08:00:00.000Z`,
        })),
        started: null,
      },
      revision: '5f0c1f3e-6a52-4a4e-9d0e-000000001009',
    },
  });

function start(t: TestContext) {
  const folder = mkdtempSync(join(tmpdir(), 'habits-place-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  let person: string | null | undefined = null;
  let place: 'mac' | 'account' | null = 'mac';
  let accounts = 0;
  /** What the window was asked to switch to. */
  const chosen: string[] = [];
  let during = () => {};
  const cards: Layout = [{ id: 'water', wide: false }];
  const open = () =>
    habitsTable(
      folder,
      {
        async encryptStringAsync(text) {
          during();
          return Buffer.from(text);
        },
        async decryptStringAsync(data) {
          during();
          return { result: data.toString() };
        },
      },
      {
        person: () => person,
        actor: () => (person === undefined ? undefined : `mark-${person}`),
        get accounts() {
          return accounts;
        },
      },
      () => true,
      async () => () => cards,
      () => ({ place: () => place, choosePlace: (to) => void chosen.push(to) })
    );
  let table = open();
  const page = { project: null, isCurrent: () => true };
  const call = (name: string, value: object = {}) =>
    table.run(name, value, page.isCurrent, page);
  const read = async (name = 'habits.read') => {
    const answer = await call(name);
    assert.ok(answer.ok);
    return answer.value as Snapshot;
  };
  const drink: Action = { type: 'add', habit: 'water', day: today };
  return {
    call,
    read,
    chosen,
    afterClick: table.afterClick,
    /** A log as the page sends it, made for the list that it showed then. */
    log: (shown: Snapshot, name = 'habits.change') =>
      call(name, { action: drink, revision: shown.revision }),
    water: async () => totals((await read()).book, 'water').get(today) ?? 0,
    sign(next: string | null | undefined, at: 'mac' | 'account' | null) {
      if (next !== person) accounts++;
      person = next;
      place = at;
    },
    /** The app quits and opens again. */
    reopen() {
      accounts = 0;
      table = open();
    },
    /** Happens while the keychain works. */
    meanwhile(run: () => void) {
      during = run;
    },
    write: (text: string) => writeFileSync(join(folder, HERE), text),
    here: () => readFileSync(join(folder, HERE), 'utf8'),
    /** The name and the bytes of each file. */
    files: () =>
      readdirSync(folder)
        .sort()
        .map((name) => [name, readFileSync(join(folder, name), 'utf8')]),
  };
}

test('the habits of this Mac stay in view and in use after signing in', async (t) => {
  const { read, log, water, sign, reopen, write, here, files } = start(t);
  write(from1009());
  const names = async () => (await read()).book.habits.map(({ id }) => id);
  const mine = await names();
  assert.ok(mine.includes('read'));
  assert.equal(await water(), 500);

  // Signing in changes nothing, neither in the file nor in what is shown.
  sign('A', 'mac');
  assert.equal(here(), from1009());
  const shown = await read();
  assert.deepEqual([shown.guest, shown.local], [false, true]);
  assert.deepEqual(await names(), mine);
  assert.equal(await water(), 500);
  assert.ok((await log(shown)).ok);
  assert.equal(await water(), 750);
  assert.equal(files().length, 1);

  reopen();
  assert.equal(await water(), 750);
  assert.deepEqual(await names(), mine);

  // Neither does signing out.
  const kept = here();
  sign(null, 'mac');
  assert.equal(here(), kept);
  const out = await read();
  assert.deepEqual([out.guest, out.local], [true, true]);
  assert.equal(await water(), 750);
  // Whoever is signed out has no other list, whatever the window says.
  sign(null, 'account');
  assert.deepEqual([await water(), (await read()).local], [750, true]);
  assert.equal(here(), kept);
});

test('each account has a list of its own beside that of this Mac', async (t) => {
  const { read, log, water, sign, reopen, write, here, files } = start(t);
  write(from1009());
  sign('A', 'account');
  const empty = await read();
  assert.deepEqual([empty.guest, empty.local], [false, false]);
  assert.equal(await water(), 0);
  assert.ok((await log(empty)).ok);
  assert.equal(await water(), 250);
  assert.equal(here(), from1009());
  assert.equal(files().length, 2);

  // Another account sees neither, and nothing is written by looking.
  const before = files();
  sign('B', 'account');
  assert.equal(await water(), 0);
  assert.equal((await read()).book.habits.length, 6);
  reopen();
  assert.equal(await water(), 0);
  assert.deepEqual(files(), before);
  // On this Mac it finds what is kept there, and still nothing of the first.
  sign('B', 'mac');
  assert.equal(await water(), 500);
  sign('A', 'account');
  assert.equal(await water(), 250);
  assert.deepEqual(files(), before);
});

test('a log is saved in the place it was made for, or not at all', async (t) => {
  const { read, log, sign, meanwhile, write, files } = start(t);
  // Two lists that are both still empty are not the same either.
  sign('A', 'mac');
  const first = await read();
  sign('A', 'account');
  assert.equal((await log(first)).ok, false);
  assert.deepEqual(files(), []);
  write(from1009());
  sign('A', 'account');
  assert.ok((await log(await read())).ok);
  const before = files();
  for (const [from, to] of [
    ['mac', 'account'],
    ['account', 'mac'],
    ['mac', null],
    ['account', null],
  ] as const)
    for (const name of ['habits', 'home']) {
      const change = name === 'habits' ? 'habits.change' : 'home.log';
      sign('A', from);
      const shown = await read(
        name === 'habits' ? 'habits.read' : 'home.cards'
      );
      // The window went elsewhere before the log came.
      sign('A', to);
      assert.equal((await log(shown, change)).ok, false);
      // It goes elsewhere at the first or the second use of the keychain.
      for (const uses of [1, 2]) {
        sign('A', from);
        let left = uses;
        meanwhile(() => {
          if (--left === 0) sign('A', to);
        });
        assert.equal((await log(shown, change)).ok, false);
        assert.ok(left <= 0);
        meanwhile(() => {});
      }
      assert.deepEqual(files(), before, `${from} ${to} ${name}`);
    }
  // The same log counts where it was made for.
  sign('A', 'mac');
  assert.ok((await log(await read())).ok);
});

test('while nobody can tell the place or the person, nothing is read', async (t) => {
  const { call, sign, meanwhile, write, files } = start(t);
  write(from1009());
  let uses = 0;
  meanwhile(() => uses++);
  for (const [person, place] of [
    ['A', null],
    [null, null],
    [undefined, 'mac'],
    [undefined, 'account'],
    [undefined, null],
  ] as const) {
    sign(person, place);
    for (const name of ['habits.read', 'home.cards'])
      assert.equal((await call(name)).ok, false);
    assert.equal((await call('habits.place', { place: 'mac' })).ok, false);
  }
  assert.equal(uses, 0);
  assert.deepEqual(files(), [[files()[0]?.[0], from1009()]]);
});

test('the cards of Home are those of the place that is chosen', async (t) => {
  const { read, log, sign, write, here } = start(t);
  write(from1009());
  const card = async () => {
    const shown = await read('home.cards');
    return [shown.local, totals(shown.book, 'water').get(today) ?? 0];
  };
  const drink = async () =>
    assert.ok((await log(await read('home.cards'), 'home.log')).ok);
  sign('A', 'account');
  assert.deepEqual(await card(), [false, 0]);
  await drink();
  assert.deepEqual(await card(), [false, 250]);
  // Nothing of the account came to this Mac.
  assert.equal(here(), from1009());
  sign('A', 'mac');
  assert.deepEqual(await card(), [true, 500]);
  await drink();
  assert.deepEqual(await card(), [true, 750]);
  // And nothing of this Mac went to the account, or to another one.
  sign('A', 'account');
  assert.deepEqual(await card(), [false, 250]);
  sign('B', 'account');
  assert.deepEqual(await card(), [false, 0]);
  sign(null, 'mac');
  assert.deepEqual(await card(), [true, 750]);
});

test('whoever has another list hears of it, and nothing of what is in it', async (t) => {
  const { read, log, sign, meanwhile, write } = start(t);
  let uses = 0;
  meanwhile(() => uses++);
  const other = async (person: string | null, place: 'mac' | 'account') => {
    sign(person, place);
    return (await read()).other;
  };
  // With nothing anywhere, nothing is said.
  assert.equal(await other('A', 'mac'), false);
  assert.equal(await other('A', 'account'), false);
  write(from1009());
  uses = 0;
  // The account has no list yet, so the only one that is opened is none.
  assert.equal(await other('A', 'account'), true);
  assert.equal(uses, 0);
  assert.equal(JSON.stringify(await read()).includes('Read'), false);
  assert.equal(await other('A', 'mac'), false);
  sign('A', 'account');
  assert.ok((await log(await read())).ok);
  uses = 0;
  assert.equal(await other('A', 'mac'), true);
  // One look at the list that is shown, and none at the other.
  assert.equal(uses, 1);
  const shown = await read();
  assert.equal(totals(shown.book, 'water').get(today), 500);
  // It is only for that account, and only in Habits.
  assert.equal(await other('B', 'mac'), false);
  assert.equal(await other(null, 'mac'), false);
  sign('A', 'mac');
  assert.equal((await read('home.cards')).other, false);
});

test('a click there switches the place, for whoever is signed in', async (t) => {
  const { afterClick, call, chosen, sign, files } = start(t);
  const go = async (place: unknown) =>
    (await call('habits.place', { place })).ok;
  assert.ok(afterClick?.includes('habits.place'));
  sign('A', 'mac');
  assert.equal(await go('account'), true);
  sign('A', 'account');
  assert.equal(await go('mac'), true);
  assert.deepEqual(chosen, ['account', 'mac']);
  for (const bad of [null, undefined, 'web', '', ['mac']])
    assert.equal(await go(bad), false);
  sign(null, 'mac');
  assert.equal(await go('account'), false);
  assert.deepEqual(chosen, ['account', 'mac']);
  assert.deepEqual(files(), []);
});
