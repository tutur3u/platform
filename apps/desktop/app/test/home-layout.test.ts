import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { earlierLayout, habitsTable } from '../src/main/habits/table.ts';
import fs, { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';
import {
  layoutTable,
  localLayout,
  type LayoutScope,
} from '../src/main/home/layout.ts';
import { openLayout } from '../src/main/home/open-layout.ts';
import type { Page } from '../src/main/pages/bridge.ts';
import { localDay, type Snapshot } from '../src/shared/habits.ts';
import {
  checkedLayout,
  defaults,
  localCards,
  localWidgets,
  move,
  readLayout,
  spans,
} from '../src/shared/home-layout.ts';
import { chosen, first, setup, yes } from './home-layout-help.ts';

test('old widgets drop out, unknown input is rejected and half rows collapse in reading order', () => {
  const old = [...chosen, null, { id: 'gone', wide: false }, ...chosen];
  assert.deepEqual(readLayout(old), chosen);
  assert.throws(() => checkedLayout(old));
  assert.throws(() => checkedLayout([{ ...chosen[0], path: 'extra' }]));
  assert.deepEqual(readLayout([]), []);
  const layout = defaults();
  assert.deepEqual([...spans(layout)], ['recent', 'habits']);
  assert.deepEqual(
    [...spans(move(layout, 2, -1))],
    ['calendar', 'recent', 'tasks', 'habits']
  );
  assert.deepEqual(
    move(layout, 0, 3).map((v) => v.id),
    ['tasks', 'recent', 'habits', 'calendar']
  );
  assert.deepEqual(move(layout, 0, -1), layout);
});

test('independent local, workspace and account layouts survive reopening', async (t) => {
  const { folder, keys, secrets, read, save, switchTo, reopen, ask } = setup(t);
  const fresh = { ok: true, value: { revision: 'new', layout: null } };
  assert.deepEqual(await read(), fresh);
  assert.deepEqual(readdirSync(folder), []);
  assert.equal((await ask('home.layout', { workspace: 'other' })).ok, false);
  assert.equal((await ask('home.layout', { session: 'old' })).ok, false);
  assert.equal((await save('new', [{ id: 'unknown', wide: true }])).ok, false);
  const [saved, conflict] = await Promise.all([save(), save()]);
  assert.ok(saved.ok);
  assert.deepEqual(conflict, { ok: false, why: 'changed' });
  assert.doesNotMatch(JSON.stringify(saved), /owner|person|workspace|session/);
  const path = join(folder, readdirSync(folder)[0]!);
  assert.equal(readFileSync(path, 'utf8'), '1');
  const record = JSON.parse(secrets.get('1')!);
  assert.equal(record.version, 1);
  assert.ok(record.id);
  reopen();
  assert.deepEqual(await read(), saved);
  const local = localLayout(folder, keys);
  assert.deepEqual(await local('homeLayout', {}, yes), {
    ok: true,
    value: { revision: 'new', layout: defaults(localCards) },
  });
  const write = (layout: unknown) =>
    local('customizeHome', { revision: 'new', layout }, yes);
  assert.equal((await write(defaults())).ok, false);
  assert.deepEqual(defaults(localCards), defaults(['calendar', 'tasks']));
  for (const id of localWidgets)
    assert.deepEqual(checkedLayout([{ id, wide: true }], localCards), [
      { id, wide: true },
    ]);
  // An older app leaves out the cards that it does not have, and keeps the rest.
  assert.deepEqual(
    readLayout(
      [
        { id: 'week-ahead', wide: false },
        { id: 'tasks', wide: true },
      ],
      ['calendar', 'tasks']
    ),
    [{ id: 'tasks', wide: true }]
  );
  const hidden = await write([]);
  assert.ok(hidden.ok);
  assert.deepEqual(
    await localLayout(folder, keys)('homeLayout', {}, yes),
    hidden
  );
  for (const next of [
    { ...first, workspace: 'two' },
    { ...first, person: 'B' },
  ]) {
    switchTo({ ...next, session: 'another' });
    assert.deepEqual(await read(), fresh);
    assert.ok((await save('new', [])).ok);
  }
  switchTo(null);
  assert.equal((await read()).ok, false);
  switchTo({ ...first, session: 'back' });
  assert.deepEqual(await read(), saved);
  assert.equal((await save(record.revision, [])).ok, true);
  const updated = JSON.parse(secrets.get(readFileSync(path, 'utf8'))!);
  assert.equal(updated.id, record.id);
  assert.notEqual(updated.revision, record.revision);
  writeFileSync(path, '2');
  assert.equal((await read()).ok, false);
  assert.equal((await save()).ok, false);
  assert.equal(readFileSync(path, 'utf8'), '2');
});

test('lock or a workspace switch during encryption prevents publication', async (t) => {
  const { keys, switchTo, folder, save, ask } = setup(t);
  assert.equal((await ask('home.layout', {}, () => false)).ok, false);
  keys.encryptStringAsync = async () => {
    switchTo({ ...first, session: 'reopened' });
    return Buffer.from('late');
  };
  assert.equal((await save()).ok, false);
  assert.deepEqual(readdirSync(folder), []);
});

test('legacy hidden cards stay hidden until a workspace saves its own choice', async (t) => {
  const { folder, keys } = setup(t);
  let reads = 0;
  const table = layoutTable(
    folder,
    keys,
    () => first,
    async (person) => {
      assert.equal(person, first.person);
      reads++;
      return [];
    }
  );
  const read = () =>
    table.run('home.layout', { session: first.session }, yes, {} as Page);
  assert.deepEqual(await read(), {
    ok: true,
    value: { revision: 'new', layout: [] },
  });
  assert.deepEqual(readdirSync(folder), []);
  const saved = await table.run(
    'home.customize',
    {
      session: first.session,
      revision: 'new',
      layout: chosen,
    },
    yes,
    {} as Page
  );
  assert.ok(saved.ok);
  assert.deepEqual(await read(), saved);
  assert.equal(reads, 1);
});

test('unknown formats cannot be replaced and a lost decryption reply cannot escape its scope', async (t) => {
  const { folder, keys, secrets, read, save, switchTo } = setup(t);
  assert.ok((await save()).ok);
  const path = join(folder, readdirSync(folder)[0]!);
  const stored = JSON.parse(secrets.get('1')!);
  secrets.set('1', JSON.stringify({ ...stored, version: 2 }));
  assert.equal((await read()).ok, false);
  assert.equal((await save(stored.revision)).ok, false);
  assert.equal(readFileSync(path, 'utf8'), '1');
  keys.decryptStringAsync = async () => {
    switchTo(null);
    return { result: JSON.stringify(stored) };
  };
  assert.equal((await read()).ok, false);
});

test('a first workspace projects the earlier encrypted preference without writing to it', async (t) => {
  const { folder, keys } = setup(t);
  const owner = createHash('sha256')
    .update(JSON.stringify(first.person))
    .digest('hex');
  const path = join(folder, 'habits-' + owner);
  const table = layoutTable(
    folder,
    keys,
    () => first,
    (person) => earlierLayout(folder, keys, person)
  );
  const read = () =>
    table.run('home.layout', { session: first.session }, yes, {} as Page);
  for (const layout of [
    undefined,
    [],
    chosen,
    [...chosen, { id: 'retired', wide: true }],
  ]) {
    const old = await keys.encryptStringAsync(
      JSON.stringify({ version: 1, owner, state: { book: { layout } } })
    );
    writeFileSync(path, old);
    assert.deepEqual(await read(), {
      ok: true,
      value: {
        revision: 'new',
        layout: layout ? readLayout(layout) : defaults(),
      },
    });
    assert.deepEqual(readFileSync(path), old);
    assert.deepEqual(readdirSync(folder), ['habits-' + owner]);
  }
  for (const bad of [
    { version: 2, owner },
    { version: 1, owner: 'other' },
  ]) {
    const old = await keys.encryptStringAsync(
      JSON.stringify({ ...bad, state: { book: { layout: chosen } } })
    );
    writeFileSync(path, old);
    assert.equal((await read()).ok, false);
    assert.deepEqual(readFileSync(path), old);
  }
});

/** Habits and the cards of Home, wired as in `main.ts`. */
function withHabits(t: test.TestContext) {
  const { folder, keys } = setup(t);
  let scope: LayoutScope | null = first;
  let person: string | null = 'A';
  let homeReads = 0;
  const account = { person: () => person, actor: () => 'actor' };
  const mac = { layoutKeys: keys };
  const layouts = openLayout(folder, mac, account, () => scope);
  /** The place that is chosen, as the window says it. */
  const place = () => (scope?.isHere ? 'mac' : 'account');
  const habits = habitsTable(
    folder,
    keys,
    account,
    yes,
    (session) => {
      homeReads++;
      return layouts.open(session);
    },
    () => ({ place })
  );
  const ask = (name: string, value: object = {}) => {
    const home = name.startsWith('home.') ? { session: scope?.session } : {};
    return habits.run(name, { ...home, ...value }, yes, {} as Page);
  };
  const revisionNow = async () => {
    const answer = await ask('habits.read');
    assert.ok(answer.ok);
    return (answer.value as Snapshot).revision;
  };
  const save = async (...ids: string[]) => {
    const session = scope?.session;
    const page = {} as Page;
    const now = await layouts.run('home.layout', { session }, yes, page);
    assert.ok(now.ok);
    const { revision } = now.value as { revision: string };
    const layout = ids.map((id) => ({ id, wide: false }));
    const value = { session, revision, layout };
    return layouts.run('home.customize', value, yes, page);
  };
  return {
    folder,
    keys,
    layouts,
    ask,
    save,
    revisionNow,
    /** The name and the bytes of each file. */
    files: () =>
      readdirSync(folder)
        .sort()
        .map((name) => [name, readFileSync(join(folder, name), 'utf8')]),
    homeReads: () => homeReads,
    go(next: LayoutScope | null, by = next?.person ?? null) {
      scope = next;
      person = by;
    },
    async log(habit: string, name = 'home.log') {
      const action = { type: 'add', habit, day: localDay(new Date()) };
      return ask(name, { action, revision: await revisionNow() });
    },
    async cards() {
      const answer = await ask('home.cards');
      if (!answer.ok) return null;
      const { book } = answer.value as Snapshot;
      assert.deepEqual(
        [...new Set(book.entries.map(({ habit }) => habit))],
        book.habits.map(({ id }) => id)
      );
      return book.habits.map(({ id }) => id);
    },
    async arrange(...ids: string[]) {
      assert.ok((await save(...ids)).ok);
    },
  };
}

test('a habit is logged from Home into the place that is chosen, by the cards of that place', async (t) => {
  const { log, cards, arrange, go, ask } = withHabits(t);
  const here = {
    person: '',
    workspace: '',
    session: 'M',
    isHere: true,
  } as const;
  const glasses = async () => {
    const answer = await ask('habits.read');
    assert.ok(answer.ok);
    const { entries } = (answer.value as Snapshot).book;
    return entries.filter(({ habit }) => habit === 'water').length;
  };
  await arrange('tasks', 'calendar');
  go(here, 'A');
  await arrange('tasks');
  assert.deepEqual(await cards(), []);
  assert.equal((await log('water')).ok, false);
  await arrange('water');
  assert.ok((await log('water')).ok);
  assert.deepEqual([await cards(), await glasses()], [['water'], 1]);
  go(first);
  assert.deepEqual([await cards(), await glasses()], [[], 0]);
  assert.equal((await log('water')).ok, false);
  await arrange('water');
  assert.ok((await log('water')).ok);
  assert.ok((await log('water')).ok);
  assert.equal(await glasses(), 2);
  // Signed out, this Mac still has its own cards and its own list.
  go(here, null);
  assert.deepEqual([await cards(), await glasses()], [['water'], 1]);
});

test('a card of one workspace is never shown or logged on the Home of another', async (t) => {
  const { log, cards, arrange, go, files } = withHabits(t);
  const two = { ...first, workspace: 'two', session: 'T' };
  for (const id of ['water', 'focus'])
    assert.ok((await log(id, 'habits.change')).ok);
  await arrange('water');
  assert.deepEqual(await cards(), ['water']);
  go(two);
  // Its own Home has neither card.
  await arrange('tasks');
  assert.deepEqual(await cards(), []);
  assert.equal((await log('water')).ok, false);
  await arrange('focus', 'tasks');
  assert.deepEqual(await cards(), ['focus']);
  assert.equal((await log('water')).ok, false);
  assert.ok((await log('focus')).ok);
  go(first);
  assert.deepEqual(await cards(), ['water']);
  assert.equal((await log('focus')).ok, false);
  assert.ok((await log('water')).ok);
  go({ ...first, person: 'B' });
  await arrange('tasks');
  const before = files();
  // Another person, nobody, and a Home that is still that of the person before.
  go({ ...first, person: 'B' });
  assert.deepEqual(await cards(), []);
  for (const [scope, person] of [
    [null, 'A'],
    [first, 'B'],
    [first, null],
  ] as const) {
    go(scope, person);
    assert.equal(await cards(), null);
    assert.equal((await log('water')).ok, false);
  }
  go(first);
  assert.deepEqual(await cards(), ['water']);
  // None of this wrote anything.
  assert.deepEqual(files(), before);
});

test('a new card has its logs at once, and a removed one has none', async (t) => {
  const { log, cards, arrange, homeReads } = withHabits(t);
  assert.ok((await log('water', 'habits.change')).ok);
  assert.equal(homeReads(), 0);
  await arrange('tasks');
  assert.deepEqual(await cards(), []);
  await arrange('tasks', 'water');
  assert.deepEqual(await cards(), ['water']);
  assert.ok((await log('water')).ok);
  await arrange('tasks');
  assert.deepEqual(await cards(), []);
  assert.equal((await log('water')).ok, false);
});

test('Home gets nothing if the cards cannot be read or their Home closes meanwhile', async (t) => {
  const { log, cards, arrange, go, keys, folder } = withHabits(t);
  assert.ok((await log('water', 'habits.change')).ok);
  const before = readdirSync(folder);
  await arrange('water');
  const path = readdirSync(folder).find((name) => !before.includes(name));
  assert.ok(path);
  const decrypt = keys.decryptStringAsync;
  keys.decryptStringAsync = async (token) => {
    const answer = await decrypt(token);
    go(null);
    return answer;
  };
  assert.equal(await cards(), null);
  keys.decryptStringAsync = decrypt;
  go(first);
  assert.deepEqual(await cards(), ['water']);
  writeFileSync(join(folder, path), 'damaged');
  assert.equal(await cards(), null);
  assert.equal((await log('water')).ok, false);
  // Habits itself does not need them.
  assert.ok((await log('water', 'habits.change')).ok);
});

test('a call from Home ends with the Home and the card it came from', async (t) => {
  const home = withHabits(t);
  const { arrange, ask, cards, files, go, keys, log } = home;
  const two = { ...first, workspace: 'two', session: 'T' };
  for (const id of ['water', 'focus'])
    assert.ok((await log(id, 'habits.change')).ok);
  go(two);
  await arrange('focus');
  go(first);
  await arrange('water');
  const real = { ...keys };
  const action = { type: 'add', habit: 'water', day: localDay(new Date()) };
  /** One call of Home, with something that happens at one use of the keychain. */
  async function during(
    name: 'home.cards' | 'home.log',
    use: 'first read' | 'second read' | 'write',
    happens: () => unknown
  ) {
    const revision = await home.revisionNow();
    let reads = 0;
    let times = 0;
    const now = async (at: typeof use) => {
      if (at !== use) return;
      times++;
      Object.assign(keys, real);
      await happens();
    };
    keys.decryptStringAsync = async (token) => {
      const answer = await real.decryptStringAsync(token);
      await now(++reads === 1 ? 'first read' : 'second read');
      return answer;
    };
    keys.encryptStringAsync = async (text) => {
      const sealed = await real.encryptStringAsync(text);
      await now('write');
      return sealed;
    };
    const asked = name === 'home.log' ? { action, revision } : {};
    const answer = await ask(name, asked);
    Object.assign(keys, real);
    assert.equal(times, 1, `${name} ${use}`);
    return answer;
  }
  const moments = [
    ['home.cards', 'first read'],
    ['home.cards', 'second read'],
    ['home.log', 'first read'],
    ['home.log', 'second read'],
    ['home.log', 'write'],
  ] as const;
  for (const [name, use] of moments) {
    assert.ok((await during(name, use, () => {})).ok, `${name} ${use}`);
    const before = files();
    // Another workspace, none, and the same one opened anew. The person stays.
    for (const next of [two, null, { ...first, session: 'again' }]) {
      const answer = await during(name, use, () => go(next, 'A'));
      assert.deepEqual(answer, { ok: false, why: 'failed' }, `${name} ${use}`);
      assert.deepEqual(files(), before);
      go(first);
    }
  }
  // The card is removed while its log is under way.
  const [habits] = files();
  for (const use of ['second read', 'write'] as const) {
    const late = await during('home.log', use, () => arrange('tasks'));
    assert.equal(late.ok, false, use);
    assert.deepEqual(files()[0], habits);
    await arrange('water');
  }
  const gone = await during('home.cards', 'second read', () => arrange());
  assert.ok(gone.ok);
  assert.deepEqual((gone.value as Snapshot).book.habits, []);
  await arrange('water');
  // Another card came meanwhile. The log counts, and its answer has both.
  const more = await during('home.log', 'write', () =>
    arrange('water', 'focus')
  );
  assert.ok(more.ok);
  const { book } = more.value as Snapshot;
  assert.deepEqual(book.habits.map(({ id }) => id).sort(), ['focus', 'water']);
  assert.deepEqual(await cards(), ['water', 'focus']);
});

test('a call that waited in line does not reach the Home that opened since', async (t) => {
  const { arrange, ask, cards, files, go, log, revisionNow } = withHabits(t);
  const two = { ...first, workspace: 'two', session: 'T' };
  assert.ok((await log('focus', 'habits.change')).ok);
  await arrange('focus');
  go(two);
  await arrange('focus');
  go(first);
  const before = files();
  const revision = await revisionNow();
  const action = { type: 'add', habit: 'focus', day: localDay(new Date()) };
  const waiting = [
    ask('habits.read'),
    ask('home.cards'),
    ask('home.log', { action, revision }),
  ];
  go(two);
  const done = await Promise.all(waiting);
  assert.deepEqual(
    done.map(({ ok }) => ok),
    [true, false, false]
  );
  // The page of before, and one that does not say which Home it is.
  for (const session of [first.session, undefined, null, 1]) {
    assert.equal((await ask('home.cards', { session })).ok, false);
    const late = { action, revision, session };
    assert.equal((await ask('home.log', late)).ok, false);
  }
  assert.deepEqual(files(), before);
  assert.deepEqual(await cards(), ['focus']);
  assert.ok((await ask('home.log', { action, revision })).ok);
});

test('a save that fails after it reached the disk closes the cards until they are read', async (t) => {
  const home = withHabits(t);
  const { arrange, ask, cards, files, go, keys, layouts, log, save } = home;
  for (const id of ['water', 'focus'])
    assert.ok((await log(id, 'habits.change')).ok);
  const { fstatSync, fsyncSync } = fs;
  let isFailing = false;
  t.mock.method(fs, 'fsyncSync', (file: number) => {
    if (isFailing && fstatSync(file).isDirectory()) throw new Error('No flush');
    fsyncSync(file);
  });
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  const encrypt = keys.encryptStringAsync;
  const action = { type: 'add', habit: 'water', day: localDay(new Date()) };
  const { session } = first;
  const look = () => layouts.run('home.layout', { session }, yes, {} as Page);
  // The second save keeps a copy of the first file. From then on there is one.
  await arrange('focus');
  await arrange('water');
  for (const [ids, isRead, counts] of [
    [['tasks'], false, false],
    [['tasks'], true, false],
    // Water is still there, but nobody knows until the file is read.
    [['water', 'focus'], false, false],
    [['water', 'focus'], true, true],
  ] as const) {
    const name = `${ids} ${isRead}`;
    // One save on this Home that worked, so its cards are known.
    await arrange('water');
    const revision = await home.revisionNow();
    const [habits, layout] = files();
    // The log is being written while the next save fails.
    const went: boolean[] = [];
    keys.encryptStringAsync = async (text) => {
      keys.encryptStringAsync = encrypt;
      const sealed = await encrypt(text);
      isFailing = true;
      try {
        went.push((await save(...ids)).ok);
      } finally {
        isFailing = false;
      }
      if (isRead) went.push((await look()).ok);
      return sealed;
    };
    const late = await ask('home.log', { action, revision });
    assert.deepEqual(went, isRead ? [false, true] : [false], name);
    assert.equal(late.ok, counts, name);
    assert.notDeepEqual(files()[1], layout, name);
    if (!counts) assert.deepEqual(files()[0], habits, name);
    // From here on, what was found on the disk counts.
    const found = ids.filter((id) => id !== 'tasks');
    assert.deepEqual(await cards(), found, name);
    assert.equal((await log('water')).ok, found.length > 0, name);
  }
  // What was found for one Home says nothing once another was read.
  await arrange('water');
  const before = await layouts.open(session);
  assert.equal(before()?.length, 1);
  go({ ...first, workspace: 'two', session: 'T' });
  assert.equal(before(), null);
  await layouts.open('T');
  go(first);
  assert.equal(before(), null);
});

test('the open Home keeps its layout only for the person signed in', async (t) => {
  const { folder, keys } = setup(t);
  let person: string | null = 'B';
  const mac = { layoutKeys: keys };
  const table = openLayout(folder, mac, { person: () => person }, () => first);
  const read = () =>
    table.run('home.layout', { session: first.session }, yes, {} as Page);
  assert.deepEqual(await read(), { ok: false, why: 'failed' });
  person = null;
  assert.deepEqual(await read(), { ok: false, why: 'failed' });
  person = first.person;
  assert.deepEqual(await read(), {
    ok: true,
    value: { revision: 'new', layout: defaults() },
  });
  assert.deepEqual(readdirSync(folder), []);
});
