import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import type { App, AppKind } from '../src/main/this-mac/apps/app.ts';
import { bringApp } from '../src/main/this-mac/apps/bring.ts';
import {
  addEntry,
  bringBackEntry,
  Changed,
  changeEntry,
  insertEntry,
  readEntry,
  removeEntry,
} from '../src/main/this-mac/apps/entries.ts';
import {
  checkApps,
  kindNamed,
  register,
} from '../src/main/this-mac/apps/kinds.ts';
import { APPS } from '../src/main/this-mac/apps/list.ts';
import {
  readVersion,
  useVersion,
  versions,
} from '../src/main/this-mac/apps/versions.ts';
import { type AppActions, createCalls } from '../src/main/this-mac/calls.ts';
import { examine, meta } from '../src/main/this-mac/database.ts';
import { exportText } from '../src/main/this-mac/export.ts';
import { NotAllowed } from '../src/main/this-mac/fields.ts';
import { FORMATS } from '../src/main/this-mac/formats.ts';
import {
  BadFile,
  countImport,
  importFile,
  readExport,
} from '../src/main/this-mac/import.ts';
import { search } from '../src/main/this-mac/search.ts';
import type { Store } from '../src/main/this-mac/store.ts';
import { ThisMac } from '../src/main/this-mac/this-mac.ts';
import { aMac, NAMES, note, temporary, written } from './this-mac-help.ts';

const BOTH = { broughtBack: true, copies: true };
const NONE = new Date(0);
const page = (title: string, more = {}) => ({
  title,
  content: written(''),
  parent: null,
  position: 0,
  archived: 0,
  ...more,
});
const refusedAt = (field: string) => (error: unknown) =>
  error instanceof NotAllowed && error.field === field;

async function begin(t: TestContext) {
  const mac = await aMac(t);
  const { store, place, key } = await mac.begin();
  const add = (title: string, more = {}) =>
    addEntry(store, 'doc', page(title, more)).id;
  return { mac, store, place, key, add };
}
const parentOf = (store: Store, id: string) =>
  readEntry(store, 'doc', id)?.parent;
const isGone = (store: Store, id: string) =>
  readEntry(store, 'doc', id)?.deleted_at !== null;
/** The sum that the limit goes by, and the same counted anew. */
function bytes(store: Store): [number, number] {
  const count = (sql: string) => store.db.prepare(sql).pluck().get() as number;
  return [
    store.used().bytes,
    count(
      'SELECT coalesce(sum(octet_length(title) + octet_length(content) + octet_length(text)), 0) FROM docs'
    ) +
      count(
        'SELECT coalesce(sum(octet_length(title) + octet_length(content)), 0) FROM docs_versions'
      ),
  ];
}

test('every app has a number, kinds and tables of its own', () => {
  const kinds = APPS.flatMap((app) => app.kinds);
  for (const all of [
    APPS.map(({ format }) => String(format)),
    kinds.map(({ kind }) => kind),
    kinds.map(({ table }) => table),
  ])
    assert.equal(new Set(all).size, all.length);
  // The list that a build can read by itself says the same.
  // Format 10 came with subtasks, which belong to no app of their own.
  const ofApps = APPS.map(({ format }) => format);
  assert.deepEqual(FORMATS, [1, 2, 3, ...ofApps, 10]);
});

test('an app that would break the file stops at the start', () => {
  const app = (more: Partial<AppKind>, own: Partial<App> = {}): App => ({
    format: 99,
    sql: '',
    calls: {},
    kinds: [{ ...kindNamed('doc'), kind: 'x', table: 'xs', ...more }],
    ...own,
  });
  checkApps([...APPS, app({})]);
  checkApps([app({ closed: true }, { bring() {} })]);
  for (const wrong of [
    app({ kind: 'task' }),
    app({ kind: 'move' }),
    app({ kind: 'doc' }),
    app({ table: 'tasks' }),
    app({ table: 'docs_versions' }),
    app({}, { tables: ['xs'] }),
    app({ columns: ['title', 'with'] }),
    app({ made: ['state'] }),
    // A file could add to it, past everything that the app itself checks.
    app({ closed: true }),
    // An import couldn't tell which ID it has now.
    app({ points: { parent: 'later' } }),
  ])
    assert.throws(() => checkApps([...APPS, wrong]));
});

test('an app makes its own tables with its first entry, and no others', async (t) => {
  const { mac, store, place, add } = await begin(t);
  assert.throws(() => add('x'.repeat(4001)), refusedAt('title'));
  assert.equal(store.hasTable('docs'), false);
  const id = add('Trip', { content: written('Huế\nby train') });
  assert.equal(store.hasTable('docs'), true);
  assert.equal(store.hasTable('notes'), false);
  assert.equal(meta(store.db, 'readable_from'), '4');
  // An older kind can still come later, and the number stays.
  store.add('note', note('Phở'));
  assert.equal(meta(store.db, 'readable_from'), '4');
  store.db.close();
  const again = (await mac.start(place)).store;
  assert.equal(readEntry(again, 'doc', id)?.text, 'Huế\nby train');
  const found = examine(again.db, place.id);
  assert.ok(found.state === 'good');
  assert.equal(found.entries, 2);
});

test('what the shared shape refuses', async (t) => {
  const { store, add } = await begin(t);
  for (const [field, value] of [
    ['title', null],
    ['content', 'no JSON'],
    ['content', { type: 'paragraph' }],
    ['parent', 'x'],
    ['position', 0.5],
    ['archived', 2],
    ['archived', '1'],
  ] as const)
    assert.throws(() => add('A', { [field]: value }), refusedAt(field), field);
  const missing = '00000000-0000-4000-8000-000000000000';
  assert.throws(() => add('A', { parent: missing }), refusedAt('parent'));
  const top = add('Top');
  const middle = add('Middle', { parent: top });
  const low = add('Low', { parent: middle });
  for (const parent of [top, middle, low])
    assert.throws(
      () => changeEntry(store, 'doc', top, { parent }),
      refusedAt('parent')
    );
  let deep = low;
  for (let level = 4; level <= 20; level++) deep = add('', { parent: deep });
  assert.throws(() => add('', { parent: deep }), refusedAt('parent'));
  // Moving a tree may not make it too deep either.
  const other = add('Other');
  assert.throws(
    () => changeEntry(store, 'doc', top, { parent: other }),
    refusedAt('parent')
  );
  assert.equal(parentOf(store, top), null);
});

test('a tree goes into the trash and comes back in one step', async (t) => {
  const { store, add } = await begin(t);
  const top = add('Top');
  const early = add('Early', { parent: top });
  const middle = add('Middle', { parent: top });
  const low = add('Low', { parent: middle });
  assert.equal(removeEntry(store, 'doc', early), 0);
  assert.equal(removeEntry(store, 'doc', top), 2);
  assert.deepEqual(
    [top, middle, low].map((id) => isGone(store, id)),
    [true, true, true]
  );
  assert.throws(() => removeEntry(store, 'doc', top), refusedAt('id'));
  assert.throws(
    () => changeEntry(store, 'doc', low, { title: 'x' }),
    refusedAt('id')
  );
  bringBackEntry(store, 'doc', top);
  assert.deepEqual(
    [top, middle, low].map((id) => isGone(store, id)),
    [false, false, false]
  );
  // Deleted before, in a step of its own.
  assert.equal(isGone(store, early), true);

  // A part of it can come back alone, and then it stands at the top.
  removeEntry(store, 'doc', top);
  bringBackEntry(store, 'doc', middle);
  assert.equal(parentOf(store, middle), null);
  assert.equal(parentOf(store, low), middle);
  assert.equal(isGone(store, top), true);
});

test('earlier versions: kept now and then, put back, and counted', async (t) => {
  const { mac, store, add } = await begin(t);
  const id = add('One', { content: written('one') });
  const later = (minutes: number) => {
    mac.clock.now = new Date(mac.clock.now.getTime() + minutes * 60_000);
  };
  const change = (text: string) =>
    changeEntry(store, 'doc', id, { content: written(text) });
  const kept = () =>
    (versions(store, 'doc', id) as { version: number }[]).map(
      ({ version }) => version
    );
  change('two');
  later(9);
  change('three');
  assert.deepEqual(kept(), [1]);
  later(1);
  change('four');
  assert.deepEqual(kept(), [2, 1]);
  // Only its place changed, which is no other version.
  later(60);
  changeEntry(store, 'doc', id, { position: 3 });
  assert.deepEqual(kept(), [2, 1]);

  const back = useVersion(store, 'doc', id, 1);
  assert.equal(back.text, 'one');
  assert.match(readVersion(store, 'doc', id, 3)?.content ?? '', /four/);
  assert.throws(() => useVersion(store, 'doc', id, 9), refusedAt('version'));
  for (let n = 0; n < 60; n++) {
    later(10);
    change(`Text ${n}`);
  }
  assert.equal(kept().length, 50);
  const [counted, really] = bytes(store);
  assert.equal(counted, really);

  // Gone for good, and nothing of it still counts.
  removeEntry(store, 'doc', id);
  store.emptyTrash();
  assert.deepEqual(kept(), []);
  assert.deepEqual(store.used(), { entries: 0, bytes: 0, nearlyFull: false });
});

test('earlier versions of a large one stop at 20 MB', async (t) => {
  const { mac, store, add } = await begin(t);
  const id = add('Large');
  for (let n = 0; n < 26; n++) {
    mac.clock.now = new Date(mac.clock.now.getTime() + 600_000);
    const content = written(`${n}${'x'.repeat(990_000)}`);
    changeEntry(store, 'doc', id, { content });
  }
  assert.equal(versions(store, 'doc', id).length, 20);
  const [counted, really] = bytes(store);
  assert.equal(counted, really);
});

test('an export brings a tree back, and a second one adds nothing', async (t) => {
  const { mac, store, add } = await begin(t);
  const child = add('Child', { content: written('Bánh mì') });
  mac.nextDay();
  // Its parent comes after it in the file.
  const top = add('Top');
  changeEntry(store, 'doc', child, { parent: top });
  removeEntry(store, 'doc', add('Old'));
  const path = join(temporary(t), 'export.jsonl');
  const text = exportText(store.db, NONE);
  assert.equal(JSON.parse(text.split('\n')[0] ?? '').version, 4);
  writeFileSync(path, text);
  const file = readExport(path);

  const other = (await begin(t)).store;
  const counts = countImport(other, file, BOTH);
  assert.equal(other.hasTable('docs'), false);
  assert.deepEqual([counts.added, counts.trash], [3, 1]);
  assert.deepEqual(
    importFile(other, file, BOTH, () => {}),
    counts
  );
  assert.equal(parentOf(other, child), top);
  assert.equal(readEntry(other, 'doc', child)?.text, 'Bánh mì');
  const twice = importFile(other, file, BOTH, () => {});
  assert.deepEqual([twice.added, twice.copied, twice.here], [0, 0, 2]);
  assert.equal(exportText(other.db, NONE).match(/^\{"doc":/gm)?.length, 3);
  changeEntry(other, 'doc', child, { title: 'Mine' });
  assert.equal(importFile(other, file, BOTH, () => {}).copied, 1);
  assert.equal(readEntry(other, 'doc', child)?.title, 'Mine');

  const why = (reason: string) => (error: unknown) =>
    error instanceof BadFile && error.why === reason;
  writeFileSync(path, text.replace('"version":4', '"version":3'));
  assert.throws(() => readExport(path), why('damaged'));
  // From an app with a kind that this one doesn't know.
  writeFileSync(path, text.replaceAll('{"doc":', '{"tomorrow":'));
  assert.throws(() => readExport(path), why('too-new'));
});

test('a circle or a missing parent in a file ends at the top', async (t) => {
  const { store, add } = await begin(t);
  const [a, b, c] = [add('A'), add('B'), add('C')];
  const path = join(temporary(t), 'export.jsonl');
  const lines = exportText(store.db, NONE).split('\n');
  const parents = new Map([
    [a, b],
    [b, a],
    [c, '00000000-0000-4000-8000-000000000000'],
  ]);
  const changed = lines.map((line) => {
    const value = line && JSON.parse(line);
    if (!value?.doc) return line;
    value.doc.parent = parents.get(value.doc.id);
    return JSON.stringify(value);
  });
  writeFileSync(path, changed.join('\n'));
  const other = (await begin(t)).store;
  importFile(other, readExport(path), BOTH, () => {});
  assert.equal(parentOf(other, c), null);
  const pair = [parentOf(other, a), parentOf(other, b)];
  assert.equal(pair.filter((parent) => parent === null).length, 1);
});

test('a page works on documents through the calls for all kinds', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const mac = await aMac(t);
  const thisMac = new ThisMac({
    places: mac.places,
    keychain: mac.chain.keychain,
    now: () => mac.clock.now,
    names: NAMES,
    refused: async () => null,
    copyFailed: (error) => mac.warnings.push(error),
  });
  t.after(() => thisMac.close());
  let time = 0;
  const call = createCalls(thisMac, {} as AppActions, () => (time += 1000));
  const ask = async (name: string, value: object = {}) => {
    const answer = await call(name, value);
    assert.ok(answer.ok, `${name}: ${JSON.stringify(answer)}`);
    return answer.value as any;
  };
  assert.deepEqual(await ask('docs'), []);
  const kind = 'doc';
  const fields = page('Trip', { content: written('Huế\nby train') });
  const made = await ask('add', { kind, fields });
  const { id } = made;
  // Large things aren't sent back to who has just sent them.
  assert.deepEqual(
    ['content', 'text', 'deletion'].filter((name) => name in made),
    []
  );
  const [row] = await ask('docs');
  assert.deepEqual([row.title, row.line], ['Trip', 'Huế']);
  assert.match((await ask('read', { kind, id })).content, /by train/);
  assert.equal((await ask('find', { kind, typed: 'hue' })).length, 1);
  assert.equal(
    (await ask('search', { typed: 'train' }))[0].line,
    'Huế by train'
  );

  const seen = made.changed_at;
  const newer = await ask('changeSeen', {
    kind,
    id,
    fields: { title: 'Trip 2' },
    seen,
  });
  assert.ok(newer.changed_at > seen);
  assert.deepEqual(
    await call('changeSeen', { kind, id, fields: { title: 'Lost' }, seen }),
    { ok: false, why: 'changed' }
  );
  assert.equal((await ask('versions', { kind, id })).length, 1);
  await ask('useVersion', { kind, id, version: 1 });
  assert.equal((await ask('read', { kind, id })).title, 'Trip');
  await ask('remove', { kind, id });
  assert.deepEqual(await ask('docs'), []);
  assert.equal((await ask('trash'))[0].name, 'Trip');
  await ask('bringBack', { kind, id });
  assert.equal((await ask('docs')).length, 1);
  assert.equal((await call('versions', { kind: 'task', id })).ok, true);
  for (const bad of ['docs_versions', 'toString', null])
    assert.equal((await call('read', { kind: bad, id })).ok, false);
});

test('a change that was read too long ago is refused and changes nothing', async (t) => {
  const { store, add } = await begin(t);
  const id = add('One');
  const seen = readEntry(store, 'doc', id)?.changed_at ?? 0;
  // Within the same millisecond, two changes still have two times.
  changeEntry(store, 'doc', id, { title: 'Two' }, seen);
  assert.throws(
    () => changeEntry(store, 'doc', id, { title: 'Three' }, seen),
    Changed
  );
  assert.equal(readEntry(store, 'doc', id)?.title, 'Two');
  assert.equal((await search(store, 'two', 'doc'))?.length, 1);
});

const section = {
  format: 1,
  slug: 'news',
  type: 'news',
  description: '',
  body: true,
  fields: [],
};
const story = {
  format: 1,
  slug: '',
  subtitle: '',
  summary: '',
  body: 'Rain in Huế',
  profile_data: {},
  metadata: {},
};

test('what lies within another kind needs one, and goes along with it', async (t) => {
  const { store } = await begin(t);
  const inside = (kind: string, title: string, more: object) =>
    addEntry(store, kind, page(title, more)).id;
  const news = inside('cms-collection', 'News', { content: section });
  const one = { content: story, parent: news };
  assert.throws(
    () => inside('cms-entry', 'Alone', { content: story }),
    refusedAt('parent')
  );
  assert.throws(
    () => inside('cms-collection', 'Below', { content: section, parent: news }),
    refusedAt('parent')
  );
  const first = inside('cms-entry', 'First', one);
  const early = inside('cms-entry', 'Early', one);
  const gone = (kind: string, id: string) =>
    readEntry(store, kind, id)?.deleted_at !== null;
  removeEntry(store, 'cms-entry', early);
  assert.equal(removeEntry(store, 'cms-collection', news), 1);
  // Without its collection, it can't come back alone.
  assert.throws(
    () => bringBackEntry(store, 'cms-entry', first),
    refusedAt('parent')
  );
  assert.equal(gone('cms-entry', first), true);
  bringBackEntry(store, 'cms-collection', news);
  assert.equal(gone('cms-entry', first), false);
  assert.equal(gone('cms-entry', early), true);

  const path = join(temporary(t), 'export.jsonl');
  writeFileSync(path, exportText(store.db, NONE));
  const other = (await begin(t)).store;
  assert.equal(importFile(other, readExport(path), BOTH, () => {}).added, 3);
  assert.equal(readEntry(other, 'cms-entry', first)?.parent, news);
  assert.equal(other.hasTable('docs'), false);
});

test('a sheet, slides and a board are kept, found, exported and brought back', async (t) => {
  const { store } = await begin(t);
  const kept = {
    sheet: {
      format: 1,
      sheets: [
        {
          id: 'a',
          name: 'Rent',
          columnCount: 26,
          rowCount: 1000,
          cells: { A1: 'Đà Nẵng' },
          literals: {},
        },
      ],
      activeSheetId: 'a',
    },
    slides: { format: 1, markdown: '# Đà Nẵng' },
    board: {
      format: 1,
      elements: [{ id: 't', type: 'text', x: 0, y: 0, text: 'Đà Nẵng' }],
    },
  };
  const ids: [kind: string, id: string][] = [];
  for (const [kind, content] of Object.entries(kept)) {
    const { id } = addEntry(store, kind, page(kind, { content }));
    assert.equal((await search(store, 'da nang', kind))?.[0]?.id, id);
    ids.push([kind, id]);
  }
  const path = join(temporary(t), 'export.jsonl');
  writeFileSync(path, exportText(store.db, NONE));
  const next = await begin(t);
  importFile(next.store, readExport(path), BOTH, () => {});
  for (const [kind, id] of ids) {
    const back = readEntry(next.store, kind, id);
    assert.equal(back?.content, readEntry(store, kind, id)?.content);
    assert.throws(
      () => changeEntry(store, kind, id, { content: { format: 2 } }),
      refusedAt('content')
    );
    removeEntry(store, kind, id);
    // A page then offers to save it as a new one.
    assert.throws(
      () => changeEntry(store, kind, id, { title: 'Late' }),
      refusedAt('id')
    );
    assert.ok(readEntry(store, kind, id)?.deleted_at);
  }
});

test('the shared files are told what each entry needs, in the same step', async (t) => {
  const { store, add } = await begin(t);
  // The first one is tried before its copy, so it would be told twice.
  add('Zero');
  const told: unknown[] = [];
  register({
    kinds: [],
    uses(one, ...what) {
      assert.ok(one.db.inTransaction);
      told.push(what);
    },
  });
  const id = add('One');
  changeEntry(store, 'doc', id, { title: 'Two' });
  removeEntry(store, 'doc', id);
  // From the trash it can still come back, with its files.
  assert.deepEqual(told, [
    ['doc', id, []],
    ['doc', id, []],
  ]);
  store.emptyTrash();
  assert.equal(told.length, 3);
  assert.equal(readEntry(store, 'doc', id), null);
});

test('what belongs to a list goes into the trash and comes back with it', async (t) => {
  const { store, add } = await begin(t);
  const early = add('Early');
  // As a series of tasks has it: its own column says which list.
  const kind = { ...kindNamed('doc'), kind: 'of-a-list', withList: 'parent' };
  register({ kinds: [kind] });
  const { id: list } = store.add('list', {
    name: 'Home',
    status: 'active',
    colour: 'GRAY',
  });
  const ids = ['One', 'Two'].map((title) => {
    const id = randomUUID();
    const fields = { ...kind.check(page(title)), parent: list };
    store.write((at) => insertEntry(store, kind, id, fields, at));
    return id;
  });
  store.remove('list', list);
  assert.deepEqual(
    ids.map((id) => isGone(store, id)),
    [true, true]
  );
  assert.equal(isGone(store, early), false);
  store.bringBack('list', list);
  assert.deepEqual(
    ids.map((id) => isGone(store, id)),
    [false, false]
  );
});

test('every app counts for the daily copy, and comes back with it', async (t) => {
  const { mac, store, place, key, add } = await begin(t);
  const id = add('Only this');
  mac.nextDay();
  removeEntry(store, 'doc', id);
  const [copy] = place.earlier(key);
  assert.equal(copy?.entries, 1);
  assert.ok(copy);
  place.goBack(copy, key, store.db);
  const again = (await mac.start(place)).store;
  assert.equal(isGone(again, id), false);
  assert.equal(readEntry(again, 'doc', id)?.title, 'Only this');
});

test('no call for all kinds touches a closed kind, not even to read it', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const mac = await aMac(t);
  const thisMac = new ThisMac({
    places: mac.places,
    keychain: mac.chain.keychain,
    now: () => mac.clock.now,
    names: NAMES,
    refused: async () => null,
    copyFailed: (error) => mac.warnings.push(error),
  });
  t.after(() => thisMac.close());
  let time = 0;
  const call = createCalls(thisMac, {} as AppActions, () => (time += 1000));
  const store = await thisMac.storeToWrite();
  const doc = kindNamed('doc');
  register({
    kinds: [
      { ...doc, kind: 'open-doc' },
      { ...doc, kind: 'closed-doc', closed: true },
    ],
  });
  for (const kind of ['open-doc', 'closed-doc']) {
    const { id, changed_at: seen } = addEntry(store, kind, page('Secret'));
    changeEntry(store, kind, id, { title: 'Secret 2' });
    const now = () => readEntry(store, kind, id);
    const before = now();
    const all: [string, object][] = [
      ['read', { kind, id }],
      ['find', { kind, typed: 'secret' }],
      ['versions', { kind, id }],
      ['readVersion', { kind, id, version: 1 }],
      ['useVersion', { kind, id, version: 1 }],
      ['add', { kind, fields: page('More') }],
      ['change', { kind, id, fields: { title: 'Other' } }],
      ['changeSeen', { kind, id, fields: { title: 'Other' }, seen }],
      ['remove', { kind, id }],
      ['bringBack', { kind, id }],
    ];
    for (const [name, given] of all) {
      const answer = await call(name, given);
      if (kind === 'closed-doc') {
        assert.deepEqual([name, answer.ok], [name, false]);
        assert.doesNotMatch(JSON.stringify(answer), /Secret/);
      } else if (name === 'changeSeen')
        assert.deepEqual(answer, { ok: false, why: 'changed' });
      else assert.deepEqual([name, answer.ok], [name, true]);
    }
    if (kind === 'closed-doc') assert.deepEqual(now(), before);
  }
});

test('what lies in another table counts when an import compares', async (t) => {
  const { store, add } = await begin(t);
  const id = add('Chat');
  const row = readEntry(store, 'doc', id);
  assert.ok(row);
  // In place of a table of its own.
  const beside = new Map<string, unknown>([[id, ['one']]]);
  const chats: App = {
    format: 99,
    sql: '',
    calls: {},
    kinds: [
      {
        ...kindNamed('doc'),
        pack: (_db, which) => beside.get(which),
        unpack: (_store, which, given) => void beside.set(which, given),
      },
    ],
  };
  const bring = (inside: string[]) => {
    const counts = {
      added: 0,
      copied: 0,
      broughtBack: 0,
      moved: 0,
      trash: 0,
      here: 0,
      inTrash: 0,
    };
    const one = {
      id,
      fields: row,
      created: row.created_at,
      trash: false,
      moved: false,
      with: inside,
    };
    const file = new Map([['doc', [one]]]);
    store.write((at) => bringApp(store, chats, file, at, BOTH, counts));
    return [counts.here, counts.copied];
  };
  assert.deepEqual(bring(['one']), [1, 0]);
  assert.deepEqual(bring(['one', 'two']), [0, 1]);
  assert.deepEqual([...beside.values()], [['one'], ['one', 'two']]);
  assert.deepEqual(bring(['one', 'two']), [1, 0]);
  assert.equal(beside.size, 2);
});
