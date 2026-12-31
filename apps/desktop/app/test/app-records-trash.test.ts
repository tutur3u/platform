import assert from 'node:assert/strict';
import { chmodSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { recordsTable } from '../src/main/app-records/calls.ts';
import { emptyQuestion } from '../src/main/app-records/delete-text.ts';
import type { Where } from '../src/main/app-records/store.ts';
import { NotAllDeleted } from '../src/main/this-mac/places.ts';
import type { Change, Kept } from '../src/shared/app-records/changes.ts';
import { add, type Started, start, thing } from './app-records-help.ts';
import { snapshot } from './this-mac-help.ts';

const WORK: Where = { is: 'workspace', account: 'a', workspace: '1' };
const page = {} as Parameters<ReturnType<typeof recordsTable>['run']>[3];
const nothing = { ok: true, value: false };
const emptied = (left: number) => ({ ok: true, value: { left } });

const remove = (entry: Kept | undefined): Change => ({
  do: 'remove',
  kind: 'thing',
  id: entry?.id ?? '',
  seen: entry?.revision ?? 0,
});
const bringBack = (entry: Kept | undefined) =>
  ({ do: 'bringBack', kind: 'thing', id: entry?.id ?? '' }) as const;

/** The page asks, and `answer` is what the person does at the question. */
function pageOf(
  mac: Pick<Started, 'records'>,
  answer: () => boolean | Promise<boolean>
) {
  const asked: number[] = [];
  const table = recordsTable(
    mac.records,
    async () => false,
    async () => null,
    async (_app, count) => {
      asked.push(count);
      return answer();
    },
    () => true
  );
  const empty = (value: unknown = {}, isCurrent = () => true) =>
    table.run('inventory.emptyTrash', value, isCurrent, page);
  return { empty, asked };
}

test('the person empties the trash of this place, and only that', async (t) => {
  const mac = start(t);
  const [rice] = await mac.save(thing('Rice'), thing('Tea'));
  mac.at.where = WORK;
  const [work] = await mac.save(thing('Work'));
  await mac.save(remove(work));
  mac.at.where = { is: 'mac' };
  const { empty, asked } = pageOf(mac, () => true);
  assert.deepEqual(await empty(), nothing);
  await mac.save(remove(rice));
  // Without the shared memory of SQLite, which reading alone can change.
  const files = () =>
    Object.entries(snapshot(mac.root)).filter(
      ([name]) => !name.endsWith('-shm')
    );
  const before = files();
  assert.deepEqual(await pageOf(mac, () => false).empty(), nothing);
  // A page names nothing itself, and once the app is locked, nothing goes.
  const refused = { ok: false, why: 'not-allowed' };
  assert.deepEqual(await empty({ id: rice?.id }), refused);
  assert.deepEqual(asked, []);
  assert.equal((await empty({}, () => false)).ok, false);
  assert.deepEqual(files(), before);

  assert.deepEqual(await empty(), emptied(0));
  assert.deepEqual(asked, [1, 1]);
  await assert.rejects(mac.save(bringBack(rice)));
  assert.deepEqual(await mac.things(), ['Tea']);
  const all = await mac.records.everything('inventory', 'thing');
  assert.deepEqual(
    all?.gone.map(({ id }) => id),
    [rice?.id]
  );
  mac.at.where = WORK;
  await mac.save(bringBack(work));
  assert.deepEqual(await mac.things(), ['Work']);
});

test('what others still need stays, and what came later was not meant', async (t) => {
  const mac = start(t);
  const [box, tea] = await mac.save(thing('Box'), thing('Tea'));
  const [rice] = await mac.save(thing('Rice', box?.id));
  await mac.save(remove(box));
  const { empty } = pageOf(mac, async () => {
    await mac.save(remove(tea));
    return true;
  });
  // Rice is still in the box, and Tea went into the trash during the question.
  assert.deepEqual(await empty(), emptied(1));
  assert.deepEqual(await mac.records.trash('inventory'), [box?.id, tea?.id]);
  await mac.save(remove(rice));
  const yes = pageOf(mac, () => true);
  assert.deepEqual(await yes.empty(), emptied(0));
  assert.deepEqual(yes.asked, [3]);
  assert.deepEqual(await mac.records.trash('inventory'), []);
});

test('another place, or an entry brought back, loses nothing', async (t) => {
  const mac = start(t);
  const [rice, tea] = await mac.save(thing('Rice'), thing('Tea'));
  await mac.save(remove(rice), remove(tea));
  const moved = pageOf(mac, () => {
    mac.at.where = WORK;
    return true;
  });
  assert.deepEqual(await moved.empty(), emptied(0));
  mac.at.where = { is: 'mac' };
  assert.equal((await mac.records.trash('inventory')).length, 2);
  const back = pageOf(mac, async () => {
    await mac.save(bringBack(rice));
    return true;
  });
  assert.deepEqual(await back.empty(), emptied(0));
  assert.deepEqual(await mac.things(), ['Rice']);
});

test('without room for a copy the page can say so, and the trash still empties', async (t) => {
  const mac = start(t);
  const [rice] = await mac.save(thing('Rice'), thing('Tea'));
  await mac.save(remove(rice));
  assert.deepEqual(await mac.records.state('inventory'), { is: 'ready' });
  const places = join(mac.root, 'inventory', 'places');
  const copies = join(places, readdirSync(places)[0] ?? '', 'copies');
  chmodSync(copies, 0o500);
  try {
    mac.nextDay();
    await mac.save(thing('Bread'));
    assert.equal(mac.warnings.length, 1);
    const short = { is: 'ready', noCopy: true };
    assert.deepEqual(await mac.records.state('inventory'), short);
    assert.deepEqual(await pageOf(mac, () => true).empty(), emptied(0));
    assert.deepEqual(await mac.things(), ['Bread', 'Tea']);
  } finally {
    chmodSync(copies, 0o700);
  }
  await mac.save(thing('Milk'));
  assert.deepEqual(await mac.records.state('inventory'), { is: 'ready' });
});

test('storage that is not the one of this app loses nothing', async (t) => {
  let refusal: 'signature' | null = null;
  const mac = start(t, { refused: async () => refusal });
  const file = add('file', { name: 'Plan', key: 'k' });
  const [plan] = await mac.records.save(
    ...(['drive', crypto.randomUUID(), [file], 'main'] as const)
  );
  const id = plan?.id ?? '';
  const change = [{ do: 'remove', kind: 'file', id, seen: 1 }];
  await mac.records.save('drive', crypto.randomUUID(), change);
  refusal = 'signature';
  await assert.rejects(mac.records.deleteForGood('drive', [id]));
  refusal = null;
  assert.deepEqual(await mac.records.trash('drive'), [id]);
  assert.equal(await mac.records.deleteForGood('drive', [id]), 0);
  const all = await mac.records.everything('drive', 'file');
  assert.deepEqual(
    all?.gone.map(({ note }) => note),
    ['was Plan']
  );
});

test('files that stay behind count as deleted, and only where something was deleted', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const stays = async () => {
    throw new NotAllDeleted('Files are left');
  };
  const mac = start(t);
  const [rice] = await mac.save(thing('Rice'), thing('Tea'));
  await mac.save(remove(rice));
  const { records } = mac;
  const table = recordsTable(
    {
      state: (app) => records.state(app),
      earlier: (app) => records.earlier(app),
      count: (app) => records.count(app),
      trash: (app) => records.trash(app),
      ...{ read: stays, save: stays, goBack: stays },
      ...{ deleteAll: stays, deleteForGood: stays },
    },
    async () => true,
    async () => null,
    async () => true,
    () => true
  );
  const ask = (name: string, value: object = {}) =>
    table.run(`inventory.${name}`, value, () => true, page);
  // Each answers in the shape that its page expects.
  assert.deepEqual(await ask('emptyTrash'), emptied(0));
  assert.deepEqual(await ask('deleteAll'), { ok: true, value: true });
  const failed = { ok: false, why: 'failed' };
  assert.deepEqual(await ask('read', { name: 'things', given: {} }), failed);
  const save = { request: crypto.randomUUID(), changes: [] };
  assert.deepEqual(await ask('save', save), failed);
});

test('the question says how many go, and what stays of files', () => {
  for (const [language, cancel, count, content] of [
    ['en', 'Cancel', /trash: 1,200\./, /contents of the files stay/],
    ['vi', 'Hủy', /thùng rác: 1\.200\./, /Nội dung của các tệp/],
  ] as const) {
    const box = emptyQuestion('finance', 1_200, language);
    assert.match(box.detail, count);
    assert.doesNotMatch(box.detail, content);
    assert.match(emptyQuestion('drive', 1, language).detail, content);
    assert.equal(box.buttons[box.defaultId], cancel);
    assert.equal(box.defaultId, box.cancelId);
  }
});
