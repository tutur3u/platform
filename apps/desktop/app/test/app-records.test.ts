import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { SHARED_COLUMNS } from '../src/main/app-records/part.ts';
import { StoreFull } from '../src/main/this-mac/leaf.ts';
import { Changed } from '../src/main/this-mac/apps/entries.ts';
import { NotAllowed } from '../src/main/this-mac/fields.ts';
import { StorageRefused } from '../src/main/this-mac/guarded-store.ts';
import type { Change } from '../src/shared/app-records/changes.ts';
import { add, FILES, start, THINGS, thing } from './app-records-help.ts';
import { Places } from '../src/main/this-mac/places.ts';
import { aMac, fakeKeychain, snapshot, temporary } from './this-mac-help.ts';

const refuses = (field: string) => (error: unknown) =>
  error instanceof NotAllowed && error.field === field;

test('looking makes nothing, and the first save makes the store', async (t) => {
  const mac = start(t);
  assert.deepEqual(await mac.records.state('inventory'), { is: 'first' });
  assert.deepEqual(await mac.things(), []);
  assert.equal(await mac.records.filesFolder('drive'), null);
  assert.equal(existsSync(mac.root), false);
  const [rice] = await mac.save(thing('Rice'));
  assert.equal(rice?.name, 'Rice');
  assert.equal(rice?.revision, 1);
  assert.deepEqual(await mac.records.state('inventory'), { is: 'ready' });
  // Each app gets its tables with its own first entry.
  assert.deepEqual(await mac.records.state('drive'), { is: 'first' });
});

test('everything is there after a restart, and the file is no plain text', async (t) => {
  const mac = start(t);
  const [rice] = await mac.save(thing('Unmistakable rice'));
  const [changed] = await mac.save({
    ...{ do: 'change', kind: 'thing', id: rice?.id ?? '', seen: 1 },
    fields: { name: 'Unmistakable tea', box: null },
  });
  assert.equal(changed?.revision, 2);
  const next = mac.again();
  assert.deepEqual(await next.things(), ['Unmistakable tea']);
  next.records.close();
  const { readFileSync } = await import('node:fs');
  for (const name of Object.keys(snapshot(mac.root)))
    assert.equal(
      readFileSync(join(mac.root, name)).includes('Unmistakable'),
      false,
      name
    );
});

test('one save is all of it or nothing, and its parts know each other', async (t) => {
  const mac = start(t);
  const [rice, move] = await mac.save(
    thing('Rice'),
    add('move', { thing: { added: 0 }, amount: '-5000' })
  );
  assert.equal(move?.thing, rice?.id);
  assert.equal(move?.amount, '-5000');
  const left = { thing: rice?.id };
  assert.equal(await mac.records.read('inventory', 'left', left), '-5000');
  await assert.rejects(mac.save(thing('Tea'), thing('')), refuses('name'));
  await assert.rejects(mac.save(thing('Tea'), thing('Tea')), refuses('name'));
  for (const added of [0, 1, -1, 0.5, 'x'])
    await assert.rejects(
      mac.save(add('move', { thing: { added }, amount: '1' })),
      refuses('thing')
    );
  assert.deepEqual(await mac.things(), ['Rice']);
});

test('the same request is saved once, also at the same moment', async (t) => {
  const mac = start(t);
  const request = crypto.randomUUID();
  const once = () => mac.records.save('inventory', request, [thing('Rice')]);
  const [one, two] = await Promise.all([once(), once()]);
  assert.deepEqual(one, two);
  // Before `check`, which would now say that the name is taken.
  assert.deepEqual(await once(), one);
  const next = mac.again();
  assert.deepEqual(
    await next.records.save('inventory', request, [thing('Rice')]),
    one
  );
  await assert.rejects(
    next.records.save('inventory', request, [thing('Tea')]),
    refuses('request')
  );
  for (const wrong of [
    '',
    'x',
    1,
    null,
    '00000000-0000-1000-8000-000000000000',
  ])
    await assert.rejects(
      next.records.save('inventory', wrong, [thing('Tea')]),
      refuses('request')
    );
  assert.deepEqual(await next.things(), ['Rice']);
  // A request that was refused can be sent again.
  const later = crypto.randomUUID();
  await assert.rejects(next.records.save('inventory', later, [thing('Rice')]));
  await next.records.save('inventory', later, [thing('Bread')]);
});

test('an old revision changes nothing', async (t) => {
  const mac = start(t);
  const [rice] = await mac.save(thing('Rice'));
  const id = rice?.id ?? '';
  const change = (name: string, seen: number) =>
    mac.save({
      do: 'change',
      kind: 'thing',
      id,
      seen,
      fields: { name, box: null },
    });
  await change('Tea', 1);
  const isChanged = (error: unknown) => error instanceof Changed;
  await assert.rejects(change('Bread', 1), isChanged);
  await assert.rejects(
    mac.save({ do: 'remove', kind: 'thing', id, seen: 1 }),
    isChanged
  );
  assert.deepEqual(await mac.things(), ['Tea']);
});

test('what is needed stays, and what was added for good never changes', async (t) => {
  const mac = start(t);
  const [rice, move] = await mac.save(
    thing('Rice'),
    add('move', { thing: { added: 0 }, amount: '1' })
  );
  const at = (one: typeof rice) => ({ id: one?.id ?? '', seen: 1 });
  await assert.rejects(
    mac.save({ do: 'remove', kind: 'thing', ...at(rice) }),
    refuses('id')
  );
  await assert.rejects(
    mac.save({ do: 'remove', kind: 'move', ...at(move) }),
    refuses('kind')
  );
  const fields = { thing: rice?.id ?? '', amount: '2' };
  await assert.rejects(
    mac.save({ do: 'change', kind: 'move', ...at(move), fields }),
    refuses('kind')
  );
});

test('the trash gives back, and after 30 days of use it is empty', async (t) => {
  const mac = start(t);
  const [box] = await mac.save(thing('Box'));
  const [cup] = await mac.save(thing('Cup', box?.id));
  const gone = { do: 'remove', kind: 'thing', seen: 1 } as const;
  await mac.save(
    { ...gone, id: box?.id ?? '' },
    { ...gone, id: cup?.id ?? '' }
  );
  assert.deepEqual(await mac.things(), []);
  await mac.save({ do: 'bringBack', kind: 'thing', id: box?.id ?? '' });
  await mac.save({ ...gone, seen: 3, id: box?.id ?? '' });
  // Days without Tuturuuu don't count.
  mac.nextDay(100);
  await mac.save(thing('Tea'));
  assert.deepEqual(
    (await mac.records.everything('inventory', 'thing'))?.gone,
    []
  );
  for (let day = 0; day < 31; day++) {
    mac.nextDay();
    await mac.save(thing(`Day ${day}`));
  }
  // The box was still pointed to by the cup, and both went.
  const left = (await mac.records.everything('inventory', 'thing'))?.gone ?? [];
  assert.deepEqual(left.map(({ id }) => id).sort(), [box?.id, cup?.id].sort());
  await assert.rejects(
    mac.save({ do: 'bringBack', kind: 'thing', id: box?.id ?? '' }),
    refuses('id')
  );
  const copies = readdirSync(join(mac.root, 'inventory', 'places'), {
    recursive: true,
  });
  assert.ok(copies.some((name) => /\d{8}-daily\.db$/.test(String(name))));
  assert.deepEqual(mac.warnings, []);
});

test('this Mac and two accounts see only their own', async (t) => {
  const mac = start(t);
  const places = [
    { is: 'mac' },
    { is: 'workspace', account: 'a', workspace: '1' },
    { is: 'workspace', account: 'b', workspace: '1' },
    { is: 'workspace', account: 'a', workspace: '2' },
  ] as const;
  const ids: string[] = [];
  const request = crypto.randomUUID();
  for (const [n, where] of places.entries()) {
    mac.at.where = where;
    assert.deepEqual(await mac.things(), []);
    // The same name and the same request in each: none knows of the others.
    const saved = await mac.records.save('inventory', request, [
      thing('Rice'),
      thing(`Only ${n}`),
    ]);
    ids.push(saved[0]?.id ?? '');
  }
  assert.equal(new Set(ids).size, places.length);
  for (const [n, where] of places.entries()) {
    mac.at.where = where;
    assert.deepEqual(await mac.things(), [`Only ${n}`, 'Rice']);
    const other = ids[(n + 1) % ids.length] ?? '';
    const fields = { name: 'Taken over', box: null };
    for (const change of [
      { do: 'change', kind: 'thing', id: other, seen: 1, fields } as const,
      { do: 'remove', kind: 'thing', id: other, seen: 1 } as const,
      { do: 'bringBack', kind: 'thing', id: other } as const,
    ])
      await assert.rejects(mac.save(change), refuses('id'));
    // It can't be pointed to either, and the answer says no more.
    await assert.rejects(mac.save(thing('Cup', other)), refuses('box'));
    assert.equal(await mac.records.row('inventory', 'thing', other), null);
  }
  // Only whoever clears away files sees all of them, whichever place is open.
  const all = await mac.records.everything('inventory', 'thing');
  assert.equal(all?.rows.length, 2 * places.length);
  // After a restart as well, and signing out has changed nothing.
  const next = mac.again();
  next.at.where = { is: 'mac' };
  assert.deepEqual(await next.things(), ['Only 0', 'Rice']);
  next.at.where = { is: 'workspace', account: '', workspace: '1' };
  await assert.rejects(next.things());
});

test('a question of an app reaches nothing but its own rows', async (t) => {
  const reads = Object.fromEntries(
    [
      'SELECT name FROM main.inventory_things',
      'SELECT name FROM "main"."inventory_things"',
      'SELECT id FROM places',
      'SELECT name FROM drive_files',
      "UPDATE inventory_things SET name = 'x' RETURNING name",
      'DELETE FROM inventory_things',
    ].map((sql, n) => [
      `read${n}`,
      {
        fields: [],
        empty: [],
        run: (db: { all(sql: string): unknown }) => db.all(sql),
      },
    ])
  );
  const mac = start(t, { parts: [{ ...THINGS, reads }, FILES] });
  await mac.save(thing('Rice'));
  await mac.records.save(
    'drive',
    crypto.randomUUID(),
    [add('file', { name: 'a', key: 'k' })],
    'main'
  );
  for (const name of Object.keys(reads))
    await assert.rejects(mac.records.read('inventory', name, {}), name);
});

test('a page never adds a file or gets its key', async (t) => {
  const mac = start(t);
  const save = (by: 'page' | 'main', ...changes: Parameters<typeof mac.save>) =>
    mac.records.save('drive', crypto.randomUUID(), changes, by);
  const file = { name: 'Plan', key: 'secret' };
  await assert.rejects(save('page', add('file', file)), refuses('kind'));
  const [made] = await save('main', add('file', file));
  assert.equal(made && 'key' in made, false);
  const id = made?.id ?? '';
  const change = { do: 'change', kind: 'file', id, seen: 1 } as const;
  await assert.rejects(
    save('page', { ...change, fields: file }),
    refuses('fields')
  );
  const [named] = await save('page', { ...change, fields: { name: 'Plans' } });
  assert.equal(named?.name, 'Plans');
  const row = await mac.records.row('drive', 'file', id);
  assert.equal(row?.key, 'secret');
  const all = await mac.records.everything('drive', 'file');
  assert.deepEqual(
    all?.rows.map(({ key }) => key),
    ['secret']
  );
});

test('a newer part shuts one app, and the others work', async (t) => {
  const mac = start(t);
  await mac.save(thing('Rice'));
  await mac.records.save(
    'drive',
    crypto.randomUUID(),
    [add('file', { name: 'a', key: 'k' })],
    'main'
  );
  const step = 'ALTER TABLE inventory_things ADD COLUMN colour TEXT;';
  const [things, ...others] = THINGS.kinds;
  assert.ok(things);
  const newer = {
    ...THINGS,
    steps: [THINGS.steps[0], step] as const,
    kinds: [{ ...things, columns: [...things.columns, 'colour'] }, ...others],
  };
  const next = mac.again({ parts: [newer, FILES] });
  assert.deepEqual(await next.things(), ['Rice']);
  const before = snapshot(mac.root);
  assert.ok(Object.keys(before).some((name) => name.endsWith('-format.db')));
  // Back to the older version of Tuturuuu.
  const older = next.again({ parts: [THINGS, FILES] });
  assert.deepEqual(await older.records.state('inventory'), { is: 'too-new' });
  await assert.rejects(older.things());
  await assert.rejects(older.save(thing('Tea')));
  assert.deepEqual(await older.records.state('drive'), { is: 'ready' });
  assert.deepEqual(await older.records.read('drive', 'names', {}), [
    { name: 'a' },
  ]);
  assert.deepEqual(await older.again({ parts: [newer, FILES] }).things(), [
    'Rice',
  ]);
});

test('a part with a mistake never gets its tables', async (t) => {
  const steps = [
    `CREATE TABLE inventory_things (${SHARED_COLUMNS}, name TEXT) STRICT;`,
  ] as const;
  const mac = start(t, {
    parts: [{ ...THINGS, steps, kinds: THINGS.kinds.slice(0, 1) }],
  });
  await assert.rejects(mac.save(thing('Rice')), /Other columns/);
  assert.deepEqual(await mac.records.state('inventory'), { is: 'first' });
});

test('a refused key and a broken file make no new store', async (t) => {
  const mac = start(t);
  await mac.save(thing('Rice'));
  mac.nextDay();
  await mac.save(thing('Tea'));
  mac.chain.refuse();
  const shut = mac.again();
  assert.deepEqual(await shut.records.state('inventory'), { is: 'closed' });
  await assert.rejects(shut.save(thing('Bread')));
  assert.equal(await shut.records.everything('inventory', 'thing'), null);
  mac.chain.allow();
  shut.records.close();
  const places = join(mac.root, 'inventory', 'places');
  const [place] = readdirSync(places);
  const file = join(places, place ?? '', 'mac.db');
  writeFileSync(file, 'broken'.repeat(2_000));
  const broken = shut.again();
  assert.deepEqual(await broken.records.state('inventory'), { is: 'damaged' });
  await assert.rejects(broken.save(thing('Bread')));
  assert.equal(await broken.records.everything('inventory', 'thing'), null);
  const [newest] = await broken.records.earlier('inventory');
  assert.ok(newest);
  await broken.records.goBack('inventory', newest);
  // The copy was made before the first save of that day.
  assert.deepEqual(await broken.things(), ['Rice']);
});

test('without the right storage nothing is read, written or copied', async (t) => {
  let isOurs = true;
  const check = () => {
    if (!isOurs) throw new Error('This is not the storage of Dev');
  };
  const mac = start(t, { check });
  await mac.save(thing('Rice'));
  isOurs = false;
  mac.nextDay();
  const before = snapshot(mac.root);
  await assert.rejects(mac.things());
  await assert.rejects(mac.save(thing('Tea')));
  await assert.rejects(mac.records.deleteAll('inventory'));
  await assert.rejects(mac.records.earlier('inventory'));
  assert.deepEqual(snapshot(mac.root), before);
  // A deletion that was refused has changed nothing, also not what is open.
  isOurs = true;
  assert.deepEqual(await mac.things(), ['Rice']);
  isOurs = false;
  const next = mac.again();
  assert.deepEqual(await next.records.state('inventory'), { is: 'closed' });
  assert.deepEqual(await next.records.earlier('inventory'), []);
  const other = start(t, { refused: async () => 'signature' });
  assert.deepEqual(await other.records.state('inventory'), { is: 'closed' });
  await assert.rejects(other.save(thing('Tea')));
  assert.equal(existsSync(other.root), false);
});

test('storage that is refused at the copy of the day stops the save', async (t) => {
  let isOurs = true;
  let goes = false;
  const check = () => {
    if (!isOurs) throw new StorageRefused('This is not the storage of Dev');
  };
  const clock = { now: new Date(2026, 11, 30, 9) };
  // The store asks for the time after the last check before the copy.
  const now = () => {
    if (goes) isOurs = false;
    return clock.now;
  };
  const mac = start(t, { check, now });
  await mac.save(thing('Rice'));
  clock.now = new Date(2026, 11, 31, 9);
  // Without the index of the log, which a mere reader touches as well.
  const files = () =>
    Object.entries(snapshot(mac.root)).filter(
      ([name]) => !name.endsWith('-shm')
    );
  const before = files();
  goes = true;
  await assert.rejects(mac.save(thing('Tea')), StorageRefused);
  assert.deepEqual(files(), before);
  assert.deepEqual(mac.warnings, []);
  goes = false;
  isOurs = true;
  assert.deepEqual(await mac.things(), ['Rice']);
  await mac.save(thing('Tea'));
  assert.deepEqual(await mac.things(), ['Rice', 'Tea']);
});

test('the first file can come before the first record', async (t) => {
  const mac = start(t);
  assert.equal(await mac.records.filesFolder('drive'), null);
  const folder = (await mac.records.filesFolder('drive', () => true)) ?? '';
  assert.match(folder, /drive\/places\/[-\w]+\/files$/);
  const next = mac.again();
  assert.equal(await next.records.filesFolder('drive'), folder);
  const none = { rows: [], gone: [] };
  assert.deepEqual(await next.records.everything('drive', 'file'), none);
});

test('a locked app saves nothing', async (t) => {
  const mac = start(t);
  const save = mac.records.save(
    'inventory',
    crypto.randomUUID(),
    [thing('Rice')],
    'page',
    () => false
  );
  await assert.rejects(save);
  assert.equal(existsSync(mac.root), false);
});

test('a lock or an end during the wait for the key makes no file', async (t) => {
  const { keychain } = fakeKeychain();
  let during = () => {};
  const slow = {
    ...keychain,
    encryptStringAsync(text: string) {
      during();
      return keychain.encryptStringAsync(text);
    },
  };
  const mac = start(t, { keychain: slow });
  let isOpen = true;
  during = () => (isOpen = false);
  const save = () =>
    mac.records.save(
      'inventory',
      crypto.randomUUID(),
      [thing('Rice')],
      'page',
      () => isOpen
    );
  const files = () =>
    readdirSync(mac.root, { recursive: true, withFileTypes: true }).filter(
      (one) => one.isFile()
    );
  await assert.rejects(save());
  assert.deepEqual(files(), []);
  isOpen = true;
  during = () => mac.records.close();
  await assert.rejects(save());
  assert.deepEqual(files(), []);
  const next = mac.again({ keychain });
  assert.deepEqual(await next.records.state('inventory'), { is: 'first' });
});

test('a file of another kind is not taken for records', async (t) => {
  const mac = start(t);
  mkdirSync(mac.root, { mode: 0o700 });
  const places = new Places(join(mac.root, 'inventory'));
  const place = places.fresh();
  const { db } = await place.create(mac.chain.keychain, () => {});
  db.close();
  places.use(place);
  assert.deepEqual(await mac.records.state('inventory'), { is: 'damaged' });
  await assert.rejects(mac.save(thing('Rice')));
});

test('the planner beside it stays as it is', async (t) => {
  const folder = temporary(t);
  const planner = await aMac(t, folder);
  const { store } = await planner.begin();
  store.db.close();
  const before = snapshot(planner.root);
  const mac = start(t, {}, folder);
  await mac.save(thing('Rice'));
  mac.records.close();
  assert.deepEqual(snapshot(planner.root), before);
});

test('what to do with an entry is one word, and nothing else', async (t) => {
  const mac = start(t);
  const [rice] = await mac.save(thing('Rice'));
  assert.ok(rice);
  const { id, name, box, revision: seen } = rice;
  for (const what of [['change'], { change: 1 }, 'toString', 1, null])
    await assert.rejects(
      mac.save({
        ...{ do: what, kind: 'thing', id, seen },
        fields: { name, box },
      } as unknown as Change),
      refuses('changes')
    );
  assert.deepEqual(await mac.things(), ['Rice']);
});

test('too much in one save is refused', async (t) => {
  const mac = start(t);
  const many = Array.from({ length: 5_001 }, (_, n) => thing(`Thing ${n}`));
  await assert.rejects(mac.save(...many), StoreFull);
  await mac.save(...many.slice(0, 5_000));
  assert.equal(((await mac.things()) as string[]).length, 5_000);
});
