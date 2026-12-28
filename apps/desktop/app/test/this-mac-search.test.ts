import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test, { type TestContext } from 'node:test';
import { MOST_FOUND, search, SEARCHED } from '../src/main/this-mac/search.ts';
import * as own from '../src/main/this-mac/text-match.ts';
import { appOfKind, groupByApp } from '../src/shared/search/groups.ts';
import { aMac, event, task } from './this-mac-help.ts';

async function aStore(t: TestContext) {
  const mac = await aMac(t);
  const { store } = await mac.begin();
  const list = store.lists()[0]?.id ?? '';
  return {
    ...mac,
    store,
    list,
    add: (name: string, more = {}) => store.add('task', task(list, name, more)),
    plan: (title: string, more = {}) => store.add('event', event(title, more)),
    names: async (typed: string) =>
      (await search(store, typed))?.map(({ name }) => name),
  };
}

test('tasks, events and lists are found, also without accents', async (t) => {
  const { add, names, plan, store } = await aStore(t);
  add('Chuẩn bị họp nhóm');
  plan('Họp với Đặng', { location: 'Phòng 3', description: 'Mang ngân sách' });
  store.add('list', { name: 'Họp', status: 'not_started', colour: 'BLUE' });
  assert.deepEqual(await names('hop'), [
    'Họp',
    'Họp với Đặng',
    'Chuẩn bị họp nhóm',
  ]);
  assert.deepEqual(await names('dang'), ['Họp với Đặng']);
  // The last word may be unfinished; letters inside a word are no match.
  assert.deepEqual(await names('họp nh'), ['Chuẩn bị họp nhóm']);
  assert.deepEqual(await names('op'), []);
  assert.deepEqual(await names('phong 3'), ['Họp với Đặng']);
  for (const nothing of ['', '  ', '%_', "'"])
    assert.deepEqual(await names(nothing), [], nothing);
});

test('a name comes before a text, and open before done', async (t) => {
  const { add, clock, names, store } = await aStore(t);
  add('Shopping', { description: 'Buy rice, then salt' });
  add('Rice', { completed: clock.now.getTime() });
  add('Rice');
  assert.deepEqual(await names('rice'), ['Rice', 'Rice', 'Shopping']);
  const found = (await search(store, 'rice')) ?? [];
  assert.deepEqual(
    found.map(({ completed }) => completed === null),
    [true, false, true]
  );
  // The line shows why it was found, and only if the name does not.
  assert.deepEqual(
    found.map(({ line }) => line),
    ['', '', 'Buy rice, then salt']
  );
});

test('what is in the trash stays out, and a look changes nothing', async (t) => {
  const { add, names, store } = await aStore(t);
  const rice = add('Rice');
  const before = store.lastChange();
  assert.deepEqual(await names('rice'), ['Rice']);
  assert.equal(store.lastChange(), before);
  store.remove('task', rice.id);
  assert.deepEqual(await names('rice'), []);
});

test('a newer search ends the one before, and other work goes on', async (t) => {
  const { add, store } = await aStore(t);
  store.db.transaction(() => {
    for (let n = 0; n < 3_000; n++)
      add(`Rice ${n}`, { description: 'Long text. '.repeat(200) });
  })();
  const first = search(store, 'nothing like it');
  const second = await search(store, 'rice');
  assert.equal(await first, null);
  assert.equal(second?.length, MOST_FOUND);
  // This one has to read every text to the end, and still makes room.
  let turns = 0;
  const count = setInterval(() => turns++, 1);
  assert.deepEqual(await search(store, 'nothing like it'), []);
  clearInterval(count);
  assert.ok(turns > 0);
  const inTexts = (await search(store, 'long text')) ?? [];
  assert.equal(inTexts.length, MOST_FOUND);
  assert.ok(inTexts.every(({ line }) => line.startsWith('Long text.')));
});

test('two askers search at the same time, and only their own next one ends them', async (t) => {
  const { add, store } = await aStore(t);
  store.db.transaction(() => {
    for (let n = 0; n < 3_000; n++)
      add(`Rice ${n}`, { description: 'Long text. '.repeat(200) });
  })();
  const planner = search(store, 'nothing like it');
  const tasks = search(store, 'nothing like it', 'task');
  const older = search(store, 'nothing like it', undefined, 'launcher');
  const newer = search(store, 'rice', undefined, 'launcher');
  assert.equal(await older, null);
  assert.equal((await newer)?.length, MOST_FOUND);
  assert.deepEqual(await planner, []);
  assert.deepEqual(await tasks, []);
});

test('a search that nobody may read any more stops reading', async (t) => {
  const { add, store } = await aStore(t);
  store.db.transaction(() => {
    for (let n = 0; n < 3_000; n++)
      add(`Rice ${n}`, { description: 'Long text. '.repeat(200) });
  })();
  let isOpen = true;
  let asked = 0;
  const isCurrent = () => {
    asked += 1;
    return isOpen;
  };
  const searching = search(
    store,
    'nothing like it',
    undefined,
    'box',
    isCurrent
  );
  setImmediate(() => {
    isOpen = false;
  });
  assert.equal(await searching, null);
  const after = asked;
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(asked, after);
  // Control: the same search goes to its end if nobody stops it.
  asked = 0;
  isOpen = true;
  assert.deepEqual(
    await search(store, 'nothing like it', undefined, 'box', isCurrent),
    []
  );
  assert.ok(asked > after);
});

test('every kind that can be found has an app in the box', () => {
  assert.ok(SEARCHED.length > 0);
  for (const kind of SEARCHED) assert.notEqual(appOfKind(kind), null, kind);
  for (const kind of ['', 'constructor', 'move'])
    assert.equal(appOfKind(kind), null, kind);
});

test('the groups have a fixed order, and each keeps the order of its matches', () => {
  const found = [
    { kind: 'event', id: '1' },
    { kind: 'task', id: '2' },
    { kind: 'cms-entry', id: '3' },
    { kind: 'list', id: '4' },
    { kind: 'cms-collection', id: '5' },
    { kind: 'event', id: '6' },
  ];
  assert.deepEqual(
    groupByApp(found).map((group) => [
      group.app,
      group.found.map(({ id }) => id).join(''),
    ]),
    [
      ['tasks', '24'],
      ['calendar', '16'],
      ['cms', '35'],
    ]
  );
  assert.deepEqual(groupByApp([]), []);
});

test('a planner that closes during a search gives no result', async (t) => {
  const { add, store } = await aStore(t);
  store.db.transaction(() => {
    for (let n = 0; n < 1_000; n++)
      add(`Rice ${n}`, { description: 'Long text. '.repeat(500) });
  })();
  const searching = assert.rejects(search(store, 'nothing like it'));
  store.db.close();
  await searching;
});

const LUMEN = new URL('../../../lumen/app/src/find/match.ts', import.meta.url);

test(
  'words match as they do in Lumen',
  {
    skip: !existsSync(LUMEN) && 'Lumen is not in this checkout',
  },
  async () => {
    // Lumen names its files without an ending.
    const hooks = registerHooks({
      resolve: (name, context, next) =>
        next(/^\.\.?\/.*\/?[a-z-]+$/.test(name) ? `${name}.ts` : name, context),
    });
    const lumen = (await import(LUMEN.href)) as typeof own;
    hooks.deregister();
    const texts = [
      '',
      'Chi phí tháng này',
      'Chỉnh phím tắt',
      'Đặng Thị Ngọc',
      'Lena Ortiz',
      'Má',
      'Ma',
      'ﬁne Straße 12.5 № 3',
      `a${'\u0301'.repeat(40)}b`,
      `${'Early words. '.repeat(20)}Oak shelves from the mill${' and more'.repeat(30)}`,
      '日本語 テスト',
      'x'.repeat(400),
    ];
    const typed = [
      ...texts,
      'chi phi',
      'chi phí',
      'dang thi',
      'ortiz lena',
      'Lena Or',
      'ma',
      'oak sh',
      'words mill',
      'e',
      '  A  B ',
      '%_',
    ];
    for (const one of typed) {
      const query = own.readQuery(one);
      assert.deepEqual(query, lumen.readQuery(one));
      for (const name of texts) {
        assert.equal(own.around(name, query), lumen.around(name, query), one);
        for (const more of texts)
          assert.equal(
            own.rank(query, name, more),
            lumen.rank(query, name, more),
            `${one} | ${name} | ${more}`
          );
      }
    }
  }
);
