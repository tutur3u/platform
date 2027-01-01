import assert from 'node:assert/strict';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { deleteQuestion } from '../src/main/app-records/delete-text.ts';
import {
  type RecordPart,
  type RecordReader,
  SHARED_COLUMNS,
} from '../src/main/app-records/part.ts';
import type { Fields } from '../src/shared/app-records/changes.ts';
import {
  add,
  FILES,
  type Started,
  start,
  THINGS,
  thing,
} from './app-records-help.ts';
import { aMac, snapshot } from './this-mac-help.ts';

/** All three apps with an entry each, and a file of Drive. */
async function threeApps(t: test.TestContext) {
  const FINANCE = JSON.parse(
    JSON.stringify(THINGS.steps).replaceAll('inventory_', 'finance_')
  ) as typeof THINGS.steps;
  const money = {
    ...{ ...THINGS, app: 'finance' as const, steps: FINANCE },
    kinds: THINGS.kinds.map((kind) => ({
      ...kind,
      table: kind.table.replace('inventory_', 'finance_'),
      check: (fields: Fields) => fields,
    })),
    reads: {
      things: {
        ...{ fields: [], empty: [] },
        run: (db: RecordReader) => db.all('SELECT name FROM finance_things'),
      },
    },
  };
  const mac = start(t, { parts: [THINGS, money, FILES] });
  const request = () => crypto.randomUUID();
  await mac.save(thing('Rice'));
  await mac.records.save('finance', request(), [thing('Cash')]);
  const file = add('file', { name: 'Plan', key: 'k' });
  await mac.records.save('drive', request(), [file], 'main');
  const folder = (await mac.records.filesFolder('drive')) ?? '';
  writeFileSync(join(folder, 'content'), 'x');
  return mac;
}
/** What each of them shows. */
const shownBy = async ({ records }: Pick<Started, 'records'>) => ({
  inventory: await records.read('inventory', 'things', {}),
  finance: await records.read('finance', 'things', {}),
  drive: await records.read('drive', 'names', {}),
});
const ALL = {
  inventory: ['Rice'],
  finance: [{ name: 'Cash' }],
  drive: [{ name: 'Plan' }],
};

test('without the planners, records and files still open after a restart', async (t) => {
  const mac = await threeApps(t);
  const planner = await aMac(t, mac.folder);
  const { store } = await planner.begin();
  store.db.close();
  mac.records.close();
  const before = snapshot(mac.root);
  planner.places.deleteAll();
  assert.equal(existsSync(planner.root), false);
  assert.deepEqual(snapshot(mac.root), before);
  const next = mac.again();
  assert.deepEqual(await shownBy(next), ALL);
  const folder = (await next.records.filesFolder('drive')) ?? '';
  assert.equal(readFileSync(join(folder, 'content'), 'utf8'), 'x');
});

for (const app of ['inventory', 'finance', 'drive'] as const)
  test(`deleting ${app} leaves the others as they are`, async (t) => {
    const mac = await threeApps(t);
    mac.records.close();
    const rest = () =>
      Object.entries(snapshot(mac.root)).filter(
        ([name]) => name.split('/')[0] !== app
      );
    const before = rest();
    assert.ok(before.length > 0);
    const next = mac.again();
    await next.records.deleteAll(app);
    // Also not the copies, the trash or the key: the whole folder.
    assert.equal(existsSync(join(mac.root, app)), false);
    assert.equal(existsSync(join(mac.root, `${app}.deleting`)), false);
    assert.deepEqual(rest(), before);
    assert.deepEqual(await next.records.state(app), { is: 'first' });
    assert.deepEqual(await next.records.count(app), { is: 'nothing' });
    const last = next.again();
    assert.deepEqual(await shownBy(last), { ...ALL, [app]: [] });
  });

test('a deletion that was cut short leaves nothing half gone', async (t) => {
  const mac = await threeApps(t);
  mac.records.close();
  // It stopped after the first step, with some of the files gone already.
  const leaving = join(mac.root, 'finance.deleting');
  renameSync(join(mac.root, 'finance'), leaving);
  rmSync(join(leaving, 'current'));
  const next = mac.again();
  assert.deepEqual(await next.records.state('finance'), { is: 'first' });
  assert.equal(existsSync(leaving), false);
  assert.deepEqual(await shownBy(next), { ...ALL, finance: [] });
  // Before the first step, all of it is still there.
  next.records.close();
  const root = join(mac.root, 'inventory');
  const before = snapshot(root);
  const stuck = next.again();
  chmodSync(mac.root, 0o500);
  try {
    await assert.rejects(stuck.records.deleteAll('inventory'));
  } finally {
    chmodSync(mac.root, 0o700);
  }
  assert.deepEqual(snapshot(root), before);
  assert.deepEqual(await stuck.records.read('inventory', 'things', {}), [
    'Rice',
  ]);
});

test('the key of one app opens no other one', async (t) => {
  const mac = await threeApps(t);
  mac.records.close();
  const keysOf = (app: string) => {
    const [place] = readdirSync(join(mac.root, app, 'places'));
    const folder = join(mac.root, app, 'places', place ?? '');
    return [folder, join(folder, 'copies')].map((at) => join(at, 'mac.key'));
  };
  const [from = ''] = keysOf('inventory');
  for (const to of keysOf('finance')) copyFileSync(from, to);
  const next = mac.again();
  assert.notDeepEqual(await next.records.state('finance'), { is: 'ready' });
  await assert.rejects(next.records.read('finance', 'things', {}));
  assert.deepEqual(await next.things(), ['Rice']);
});

test('after an update with another table, all of it can be counted and deleted', async (t) => {
  const mac = start(t);
  await mac.save(thing('Rice'));
  const newer: RecordPart = {
    ...THINGS,
    steps: [
      THINGS.steps[0],
      `CREATE TABLE inventory_notes (${SHARED_COLUMNS},
         text TEXT NOT NULL) STRICT;`,
    ],
    kinds: [
      ...THINGS.kinds,
      {
        kind: 'note',
        table: 'inventory_notes',
        may: 'all',
        columns: ['text'],
        check: (fields) => fields,
        shown: () => null,
      },
    ],
  };
  // Nobody has read or saved anything since the update.
  const parts = { parts: [newer, FILES] };
  const count = { is: 'known', entries: 1, trash: 0 };
  const counted = mac.again(parts);
  assert.deepEqual(await counted.records.count('inventory'), count);
  const older = counted.again({ parts: [THINGS, FILES] });
  assert.deepEqual(await older.records.state('inventory'), { is: 'too-new' });
  const next = older.again(parts);
  assert.deepEqual(await next.records.everything('inventory', 'note'), {
    ...{ rows: [], gone: [] },
  });
  await next.records.deleteAll('inventory');
  assert.deepEqual(await next.records.count('inventory'), { is: 'nothing' });
});

test('the list of all entries comes first after an update as well', async (t) => {
  const mac = start(t);
  await mac.save(thing('Rice'));
  const step = 'ALTER TABLE inventory_things ADD COLUMN colour TEXT;';
  const [things, ...others] = THINGS.kinds;
  assert.ok(things);
  const newer: RecordPart = {
    ...THINGS,
    steps: [THINGS.steps[0], step],
    kinds: [{ ...things, columns: [...things.columns, 'colour'] }, ...others],
  };
  const { records } = mac.again({ parts: [newer, FILES] });
  const found = await records.everything('inventory', 'thing');
  assert.deepEqual(
    found?.rows.map(({ name, colour }) => [name, colour]),
    [['Rice', null]]
  );
});

test('the count is of all entries, and says so when it is not known', async (t) => {
  const mac = start(t);
  assert.deepEqual(await mac.records.count('inventory'), { is: 'nothing' });
  const [rice] = await mac.save(thing('Rice'), thing('Tea'));
  await mac.save({ do: 'remove', kind: 'thing', id: rice?.id ?? '', seen: 1 });
  const known = { is: 'known', entries: 1, trash: 1 } as const;
  assert.deepEqual(await mac.records.count('inventory'), known);
  mac.chain.refuse();
  const shut = mac.again();
  assert.deepEqual(await shut.records.count('inventory'), { is: 'unknown' });
  for (const language of ['en', 'vi'] as const)
    for (const count of [known, { is: 'unknown' }] as const) {
      const box = deleteQuestion('finance', count, language);
      assert.match(
        box.message + box.detail,
        language === 'en' ? /Finance/ : /Tài chính/
      );
      assert.equal(
        box.buttons[box.defaultId],
        language === 'en' ? 'Cancel' : 'Hủy'
      );
      assert.equal(box.defaultId, box.cancelId);
      assert.equal(/: 1\./.test(box.detail), count.is === 'known');
    }
});
