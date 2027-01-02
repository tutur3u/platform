import assert from 'node:assert/strict';
import { existsSync, readdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { RecordStore, type Where } from '../src/main/app-records/store.ts';
import { HOLDS, RECORDS } from '../src/main/app-records/tables.ts';
import { setMeta } from '../src/main/this-mac/database.ts';
import { NotAllowed } from '../src/main/this-mac/fields.ts';
import { StoreFull } from '../src/main/this-mac/leaf.ts';
import { Places } from '../src/main/this-mac/places.ts';
import {
  add,
  FILES,
  type Started,
  start,
  THINGS,
  thing,
} from './app-records-help.ts';
import { fakeKeychain, snapshot, temporary } from './this-mac-help.ts';

const MAC: Where = { is: 'mac' };
const WORK: Where = { is: 'workspace', account: 'a', workspace: '1' };
const isFull = (error: unknown) => error instanceof StoreFull;
const isUsed = (error: unknown) =>
  error instanceof NotAllowed && error.field === 'request';

const copiesOf = (mac: Started) =>
  Object.keys(snapshot(mac.root)).filter((name) => name.endsWith('-daily.db'));
const trashOf = async (mac: Started) => {
  const all = await mac.records.everything('inventory', 'thing');
  return {
    kept: all?.rows.filter((row) => row.deleted_at !== null).length,
    gone: all?.gone.length,
  };
};
/** Days on which somebody opened the app and tried to save something. */
async function useDays(mac: Started, days: number) {
  for (let day = 0; day < days; day++) {
    mac.nextDay();
    await mac.save(thing(`Day ${crypto.randomUUID()}`));
  }
}

for (const [name, open, before, after] of [
  ['that has entries', MAC, ['Mine'], ['Mine', 'Tea']],
  ['without entries', { ...WORK, workspace: '2' }, [], ['Tea']],
] as const)
  test(`the copy of the day holds every place, also from one ${name}`, async (t) => {
    const mac = start(t);
    await mac.save(thing('Mine'));
    mac.at.where = WORK;
    await mac.save(thing('Work 1'), thing('Work 2'));
    mac.at.where = open;
    mac.nextDay();
    assert.deepEqual(await mac.things(), before);
    await mac.save(thing('Tea'));
    assert.deepEqual(mac.warnings, []);
    // The first day has a copy too: from its second save, with one entry.
    assert.equal(copiesOf(mac).length, 2);
    const [copy] = await mac.records.earlier('inventory');
    assert.equal(copy?.entries, 3);
    assert.deepEqual(await mac.things(), after);
    // Back again while the store is open and shows this one place.
    assert.ok(copy);
    await mac.records.goBack('inventory', copy);
    assert.deepEqual(await mac.things(), before);
    mac.at.where = WORK;
    assert.deepEqual(await mac.things(), ['Work 1', 'Work 2']);
    const [newest] = await mac.records.earlier('inventory');
    assert.equal(newest?.entries, 4);
    // The state aside may still need files that this one doesn't name.
    assert.equal(await mac.records.everything('inventory', 'thing'), null);
  });

test('right after the copy of the day, a place still sees only itself', async (t) => {
  const mac = start(t);
  await mac.save(thing('Tea'));
  mac.at.where = WORK;
  await mac.save(thing('Rice'));
  mac.nextDay();
  assert.deepEqual(await mac.things(), ['Rice']);
  // This name is taken in the other place, and free in this one.
  await mac.save(thing('Tea'));
  assert.deepEqual(mac.warnings, []);
  assert.deepEqual(await mac.things(), ['Rice', 'Tea']);
  mac.at.where = MAC;
  assert.deepEqual(await mac.things(), ['Tea']);
});

test('a clock that is set back empties no trash too early', async (t) => {
  const mac = start(t);
  const [rice] = await mac.save(thing('Rice'));
  await useDays(mac, 35);
  mac.nextDay(-60);
  const id = rice?.id ?? '';
  await mac.save({ do: 'remove', kind: 'thing', id, seen: 1 });
  await mac.save(thing('Tea'));
  mac.nextDay();
  await mac.save(thing('Bread'));
  assert.deepEqual(await trashOf(mac), { kept: 1, gone: 0 });
  const [back] = await mac.save({ do: 'bringBack', kind: 'thing', id });
  assert.equal(back?.deleted_at, null);
  assert.equal(back && 'deleted_on' in back, false);
  await mac.save({ do: 'remove', kind: 'thing', id, seen: 3 });
  mac.nextDay(100);
  await useDays(mac, 28);
  assert.deepEqual(await trashOf(mac), { kept: 1, gone: 0 });
  await useDays(mac, 2);
  assert.deepEqual(await trashOf(mac), { kept: 0, gone: 1 });
});

test('a full file takes a deletion and its undo, and gets smaller', async (t) => {
  const mac = start(t);
  const [rice, tea] = await mac.save(thing('Rice'), thing('Tea'));
  const full = mac.again({ mostBytes: 1 });
  const remove = (id = '', seen = 1) =>
    ({ do: 'remove', kind: 'thing', id, seen }) as const;
  await assert.rejects(full.save(thing('Bread')), isFull);
  // Not together with something new.
  await assert.rejects(full.save(remove(tea?.id), thing('Bread')), isFull);
  assert.deepEqual(await full.things(), ['Rice', 'Tea']);
  await full.save(remove(rice?.id));
  assert.deepEqual(await full.things(), ['Tea']);
  const back = { do: 'bringBack', kind: 'thing', id: rice?.id ?? '' } as const;
  await assert.rejects(full.save(back, thing('Bread')), isFull);
  await full.save(back);
  assert.deepEqual(await full.things(), ['Rice', 'Tea']);
  await full.save(remove(rice?.id, 3));
  assert.deepEqual(await trashOf(full), { kept: 1, gone: 0 });
  // The trash empties, although each of these saves is refused.
  for (let day = 0; day < 30; day++) {
    full.nextDay();
    await assert.rejects(full.save(thing('Bread')), isFull);
  }
  assert.deepEqual(await trashOf(full), { kept: 0, gone: 1 });
  assert.deepEqual(await full.things(), ['Tea']);
});

test('old saves on this Mac are forgotten, those of a workspace are not', async (t) => {
  const mac = start(t);
  const request = crypto.randomUUID();
  const send = (name: string) =>
    mac.records.save('inventory', request, [thing(name)]);
  for (const where of [MAC, WORK]) {
    mac.at.where = where;
    await send('Rice');
  }
  await useDays(mac, 29);
  for (const where of [MAC, WORK]) {
    mac.at.where = where;
    await assert.rejects(send('Tea'), isUsed);
  }
  await useDays(mac, 1);
  await assert.rejects(send('Tea'), isUsed);
  mac.at.where = MAC;
  await send('Tea');
  assert.deepEqual(await mac.things(), ['Rice', 'Tea']);
});

test('the start finishes a deletion that was cut short, and opens nothing', async (t) => {
  const mac = start(t);
  await mac.save(thing('Rice'));
  const file = add('file', { name: 'Plan', key: 'k' });
  await mac.records.save('drive', crypto.randomUUID(), [file], 'main');
  mac.records.close();
  const leaving = join(mac.root, 'inventory.deleting');
  renameSync(join(mac.root, 'inventory'), leaving);
  const before = snapshot(join(mac.root, 'drive'));
  // Not in an app whose storage this is not.
  const other = mac.again({ refused: async () => 'signature' });
  await other.records.finishDeleting();
  assert.equal(existsSync(leaving), true);
  let asked = 0;
  const { keychain } = mac.chain;
  const next = other.again({
    refused: async () => null,
    keychain: {
      ...keychain,
      decryptStringAsync(sealed) {
        asked++;
        return keychain.decryptStringAsync(sealed);
      },
    },
  });
  await next.records.finishDeleting();
  assert.equal(existsSync(leaving), false);
  assert.equal(asked, 0);
  assert.deepEqual(snapshot(join(mac.root, 'drive')), before);
  assert.deepEqual(await next.records.state('inventory'), { is: 'first' });
  assert.deepEqual(await next.records.state('drive'), { is: 'ready' });
});

test('a question of an app does not see what no page gets', async (t) => {
  const reads = {
    keys: {
      ...{ fields: [], empty: [] },
      run: (db: { all(sql: string): unknown }) =>
        db.all('SELECT key FROM drive_files'),
    },
    all: {
      ...{ fields: [], empty: [] },
      run: (db: { all(sql: string): unknown }) =>
        db.all('SELECT * FROM drive_files'),
    },
  };
  const mac = start(t, { parts: [THINGS, { ...FILES, reads }] });
  const file = add('file', { name: 'Plan', key: 'secret' });
  await mac.records.save('drive', crypto.randomUUID(), [file], 'main');
  await assert.rejects(mac.records.read('drive', 'keys', {}), /key/);
  const all = await mac.records.read('drive', 'all', {});
  assert.equal(JSON.stringify(all).includes('Plan'), true);
  assert.equal(JSON.stringify(all).includes('secret'), false);
});

test('if a place can’t be shown, no other one is', async (t) => {
  const places = new Places(join(temporary(t), 'inventory'), RECORDS);
  const { db } = await places
    .fresh()
    .create(fakeKeychain().keychain, (made) => setMeta(made, 'holds', HOLDS));
  t.after(() => db.close());
  const store = new RecordStore(db, {
    now: () => new Date(2026, 11, 30, 9),
    parts: [THINGS],
    copy: () => false,
    copyFailed: (error) => assert.fail(String(error)),
  });
  const save = (where: Where, name: string) =>
    store.save(where, 'inventory', crypto.randomUUID(), [thing(name)], 'page');
  const names = (where: Where) => store.read(where, 'inventory', 'things', {});
  save(WORK, 'Work');
  save(MAC, 'Mine');
  assert.deepEqual(names(MAC), ['Mine']);
  // The view of the last place goes, and the new one can't be made.
  const real = db.exec.bind(db);
  const { mock } = t.mock.method(db, 'exec', (sql: string) => {
    assert.match(sql, /DROP VIEW/);
    real(sql.slice(0, sql.indexOf('CREATE')));
    throw new Error('out of memory');
  });
  assert.throws(() => names(WORK), /out of memory/);
  assert.throws(() => names(MAC), /out of memory/);
  mock.restore();
  assert.deepEqual(names(MAC), ['Mine']);
  assert.deepEqual(names(WORK), ['Work']);
});

test('what waits while another place opens is refused', async (t) => {
  const mac = start(t);
  await mac.save(thing('Mine'));
  mac.at.where = WORK;
  await mac.save(thing('Work'));
  mac.at.where = MAC;
  const waiting = [
    mac.save(thing('For this Mac')),
    mac.things(),
    mac.records.row('inventory', 'thing', crypto.randomUUID()),
  ];
  mac.at.where = WORK;
  for (const { status } of await Promise.allSettled(waiting))
    assert.equal(status, 'rejected');
  assert.deepEqual(await mac.things(), ['Work']);
  mac.at.where = MAC;
  assert.deepEqual(await mac.things(), ['Mine']);
});

test('a deletion that waits when the app ends deletes nothing', async (t) => {
  const mac = start(t);
  await mac.save(thing('Rice'));
  const waiting = mac.records.deleteAll('inventory');
  mac.records.close();
  await assert.rejects(waiting);
  assert.deepEqual(await mac.again().things(), ['Rice']);
});

test('a lock stops a first file and going back as well', async (t) => {
  const mac = start(t);
  await assert.rejects(mac.records.filesFolder('drive', () => false));
  assert.equal(existsSync(mac.root), false);
  await mac.save(thing('Rice'));
  mac.nextDay();
  await mac.save(thing('Tea'));
  const [copy] = await mac.records.earlier('inventory');
  assert.ok(copy);
  await assert.rejects(mac.records.goBack('inventory', copy, () => false));
  assert.deepEqual(await mac.things(), ['Rice', 'Tea']);
  const places = join(mac.root, 'inventory', 'places');
  const [place = ''] = readdirSync(places);
  assert.equal(existsSync(join(places, place, 'aside')), false);
});

test('what was over in a moment closes nothing until the next start', async (t) => {
  let isFine = true;
  const check = () => {
    if (!isFine) throw new Error('No room left');
  };
  const mac = start(t, { check });
  await mac.save(thing('Rice'));
  const next = mac.again();
  isFine = false;
  assert.deepEqual(await next.records.state('inventory'), { is: 'closed' });
  await assert.rejects(next.save(thing('Tea')));
  isFine = true;
  assert.deepEqual(await next.records.state('inventory'), { is: 'ready' });
  assert.deepEqual(await next.things(), ['Rice']);
});
