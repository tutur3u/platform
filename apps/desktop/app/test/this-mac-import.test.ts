import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import {
  addEntry,
  bringBackEntry,
  changeEntry,
  readEntry,
  removeEntry,
} from '../src/main/this-mac/apps/entries.ts';
import { APPS } from '../src/main/this-mac/apps/list.ts';
import { versions } from '../src/main/this-mac/apps/versions.ts';
import { examine } from '../src/main/this-mac/database.ts';
import { exportText } from '../src/main/this-mac/export.ts';
import { cleanText } from '../src/main/this-mac/fields.ts';
import { readForm } from '../src/main/this-mac/form-content.ts';
import { importFile, readExport } from '../src/main/this-mac/import.ts';
import { MOST, type Store, StoreFull } from '../src/main/this-mac/store.ts';
import {
  aMac,
  contact,
  event,
  note,
  task,
  temporary,
  written,
} from './this-mac-help.ts';

// An earlier export into the planner it came from. Everything is invented.

const BOTH = { broughtBack: true, copies: true };
const NEITHER = { broughtBack: false, copies: false };
const page = (title: string, more = {}) => ({
  title,
  content: written(title),
  parent: null,
  position: 0,
  archived: 0,
  ...more,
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
const form = {
  format: 1,
  form: {
    description: '',
    status: 'draft',
    accessMode: 'anonymous',
    theme: {},
    settings: {},
    seo: {},
    sections: [{ id: 's', title: '', description: '', questions: [] }],
    logicRules: [],
  },
};
const CONTENTS: Record<string, object> = {
  doc: written('Huế'),
  sheet: {
    format: 1,
    sheets: [
      {
        id: 'a',
        name: 'Rent',
        columnCount: 26,
        rowCount: 1000,
        cells: {},
        literals: {},
      },
    ],
    activeSheetId: 'a',
  },
  slides: { format: 1, markdown: '# Huế' },
  board: { format: 1, elements: [] },
  form,
  'cms-collection': section,
  'cms-entry': story,
};

async function begin(t: TestContext) {
  const mac = await aMac(t);
  const { store, place } = await mac.begin();
  const path = join(temporary(t), 'export.jsonl');
  return {
    mac,
    store,
    place,
    add: (kind: string, title: string, more = {}) =>
      addEntry(store, kind, page(title, { content: CONTENTS[kind], ...more }))
        .id,
    /** What the planner is now, as a file to bring back later. */
    saved() {
      writeFileSync(path, exportText(store.db, new Date(0)));
      return readExport(path);
    },
  };
}
type File = ReturnType<typeof readExport>;
const bring = (store: Store, file: File, choices = BOTH) =>
  importFile(store, file, choices, () => {});
const count = (store: Store, table: string) =>
  store.db.prepare(`SELECT count(*) FROM ${table}`).pluck().get();
const place = (store: Store, kind: string, id: string) => {
  const row = readEntry(store, kind, id);
  return row && [row.parent, row.deleted_at === null];
};

test('what was only moved or put away does not come in twice', async (t) => {
  const { store, add, saved } = await begin(t);
  const [a, b] = [add('doc', 'A'), add('doc', 'B')];
  const { id } = store.add('note', note('Phở'));
  const file = saved();
  changeEntry(store, 'doc', a, { position: 1, parent: b });
  changeEntry(store, 'doc', b, { archived: 1 });
  store.change('note', id, { archived: true });
  const counts = bring(store, file);
  assert.deepEqual([counts.here, counts.copied, counts.added], [3, 0, 0]);
  // It stays where the person put it.
  assert.equal(readEntry(store, 'doc', a)?.parent, b);
  assert.equal(readEntry(store, 'doc', b)?.archived, 1);
  assert.equal(store.read('note', id)?.archived, 1);
});

test('a time zone from a newer app does not make a whole export damaged', async (t) => {
  const { store, add, saved } = await begin(t);
  // The names of the zones come with Electron, and this one has no such name.
  const zone = 'Asia/A_Zone-From_2030';
  assert.throws(() => new Intl.DateTimeFormat('en', { timeZone: zone }));
  const { id } = store.add('event', event('Khám răng', { zone }));
  add('doc', 'Huế');
  const { store: other } = await begin(t);
  assert.equal(bring(other, saved()).added, 2);
  assert.equal(other.read('event', id)?.zone, zone);
  // Everything that is stored already has a zone that is written like this.
  for (const known of [...Intl.supportedValuesOf('timeZone'), 'UTC', '+07:00'])
    store.add('event', event('x', { zone: known }));
});

test('a missing parent in a file adds no copy the next time', async (t) => {
  const { store, add, saved } = await begin(t);
  const top = add('doc', 'Top');
  const below = add('doc', 'Below', { parent: top });
  const file = saved();
  const docs = file.others.get('doc') ?? [];
  file.others.set(
    'doc',
    docs.filter((one) => one.id === below)
  );
  const { store: other } = await begin(t);
  assert.equal(bring(other, file).added, 1);
  assert.deepEqual(place(other, 'doc', below), [null, true]);
  const { here, copied } = bring(other, file);
  assert.deepEqual([here, copied], [1, 0]);
});

test('a deleted tree comes back as it was, also with an older child', async (t) => {
  const { mac, store, add, saved } = await begin(t);
  const child = add('doc', 'Child');
  mac.nextDay();
  const top = add('doc', 'Top');
  changeEntry(store, 'doc', child, { parent: top });
  mac.nextDay();
  const low = add('doc', 'Low', { parent: child });
  const file = saved();
  // Each in a step of its own, so none brings another back.
  for (const id of [low, child, top]) removeEntry(store, 'doc', id);
  for (const back of [3, 0]) {
    const { broughtBack, copied, added } = bring(store, file);
    assert.deepEqual([broughtBack, copied, added], [back, 0, 0]);
    assert.deepEqual(place(store, 'doc', child), [top, true]);
    assert.deepEqual(place(store, 'doc', low), [child, true]);
  }
});

test('edited, deleted, then an earlier export: for every kind there is', async (t) => {
  const { store, add, saved } = await begin(t);
  const list = store.lists()[0]?.id ?? '';
  const ids = new Map<string, string>();
  for (const { kinds } of APPS)
    for (const { kind } of kinds) {
      assert.ok(CONTENTS[kind], `an example for ${kind}`);
      const parent = kind === 'cms-entry' ? ids.get('cms-collection') : null;
      ids.set(kind, add(kind, 'Before', { parent }));
    }
  const own = {
    task: store.add('task', task(list, 'Before')).id,
    event: store.add('event', event('Before')).id,
    note: store.add('note', note('Before')).id,
    contact: store.add('contact', contact('Before')).id,
  };
  const file = saved();
  for (const [kind, id] of ids)
    changeEntry(store, kind, id, { title: 'After' });
  // From the last to the first: a section takes what is in it along.
  for (const [kind, id] of [...ids].reverse()) removeEntry(store, kind, id);
  store.change('task', own.task, { name: 'After' });
  store.change('event', own.event, { title: 'After' });
  store.change('note', own.note, { title: 'After' });
  store.change('contact', own.contact, { name: 'After' });
  for (const [kind, id] of Object.entries(own))
    store.remove(kind as keyof typeof own, id);

  const all = ids.size + 4;
  const first = bring(store, file);
  assert.deepEqual([first.copied, first.added, first.inTrash], [all, 0, 0]);
  const again = bring(store, file);
  assert.deepEqual([again.copied, again.added, again.here], [0, 0, all]);
  for (const { kinds } of APPS)
    for (const { kind, table } of kinds) {
      const row = store.db
        .prepare(`SELECT id, title FROM ${table} WHERE deleted_at IS NULL`)
        .all() as { id: string; title: string }[];
      assert.deepEqual(
        row.map(({ title }) => title),
        ['Before'],
        kind
      );
      ids.set(kind, row[0]?.id ?? '');
    }
  assert.equal(
    readEntry(store, 'cms-entry', ids.get('cms-entry') ?? '')?.parent,
    ids.get('cms-collection')
  );
});

test('a CMS section that was edited and deleted stops no import', async (t) => {
  const { store, add, saved } = await begin(t);
  const news = add('cms-collection', 'News');
  const first = add('cms-entry', 'First', { parent: news });
  store.add('task', task(store.lists()[0]?.id ?? '', 'Rice'));
  const file = saved();
  changeEntry(store, 'cms-collection', news, { title: 'Old news' });
  removeEntry(store, 'cms-collection', news);
  const counts = bring(store, file);
  assert.deepEqual([counts.copied, counts.broughtBack], [1, 1]);
  // It follows the section to its copy.
  const [parent, isHere] = place(store, 'cms-entry', first) ?? [];
  assert.equal(isHere, true);
  assert.notEqual(parent, news);
  const copy = readEntry(store, 'cms-collection', String(parent));
  assert.equal(copy?.title, 'News');
  assert.equal(bring(store, file).copied, 0);
  assert.equal(count(store, 'cms_entries'), 1);
});

test('new content of a deleted section goes to it, and comes back with it', async (t) => {
  const { store, add, saved } = await begin(t);
  const news = add('cms-collection', 'News');
  const first = add('cms-entry', 'First', { parent: news });
  const file = saved();
  // As if it had been written on another Mac.
  store.db.prepare('DELETE FROM cms_entries WHERE id = ?').run(first);
  removeEntry(store, 'cms-collection', news);
  const { added, trash, inTrash } = bring(store, file, NEITHER);
  assert.deepEqual([added, trash, inTrash], [1, 1, 1]);
  assert.deepEqual(place(store, 'cms-entry', first), [news, false]);
  bringBackEntry(store, 'cms-collection', news);
  assert.deepEqual(place(store, 'cms-entry', first), [news, true]);
});

test('content whose section is gone for good stops no import either', async (t) => {
  const { store, add, saved } = await begin(t);
  const news = add('cms-collection', 'News');
  const first = add('cms-entry', 'First', { parent: news });
  const file = saved();
  removeEntry(store, 'cms-entry', first);
  store.db.prepare('DELETE FROM cms_collections WHERE id = ?').run(news);
  // The file without the section, too: it stays in the trash and is counted.
  const alone = { ...file, others: new Map(file.others) };
  alone.others.delete('cms-collection');
  assert.equal(bring(store, alone).inTrash, 1);
  assert.deepEqual(place(store, 'cms-entry', first), [news, false]);
  const { added, broughtBack } = bring(store, file);
  assert.deepEqual([added, broughtBack], [1, 1]);
  assert.deepEqual(place(store, 'cms-entry', first), [news, true]);
});

test('a large import does not make a new command for each entry', async (t) => {
  const { store, add, saved } = await begin(t);
  const list = store.lists()[0]?.id ?? '';
  for (let one = 0; one < 100; one++) {
    store.add('task', task(list, `Rice ${one}`));
    add('doc', `Page ${one}`);
  }
  // What lies in another one is looked up as well.
  const [above, news] = [add('doc', 'Above'), add('cms-collection', 'News')];
  for (let one = 0; one < 100; one++) {
    add('doc', `Below ${one}`, { parent: above });
    add('cms-entry', `Story ${one}`, { parent: news });
  }
  const file = saved();
  const other = (await (await aMac(t)).begin()).store;
  const prepare = other.db.prepare.bind(other.db);
  let made = 0;
  other.db.prepare = ((sql: string) => {
    made++;
    return prepare(sql);
  }) as typeof other.db.prepare;
  assert.equal(bring(other, file).added, 402);
  // One each took gigabytes with 195,000 entries.
  assert.ok(made < 100, `${made} commands`);
});

test('new content of a deleted section has all its days in the trash', async (t) => {
  const { mac, store, add, saved } = await begin(t);
  const list = store.lists()[0]?.id ?? '';
  const news = add('cms-collection', 'News');
  const first = add('cms-entry', 'First', { parent: news });
  const file = saved();
  store.db.prepare('DELETE FROM cms_entries WHERE id = ?').run(first);
  removeEntry(store, 'cms-collection', news);
  const day = store.db.prepare('INSERT INTO days VALUES (?)');
  const use = (days: number) => {
    for (let one = 1; one < days; one++) day.run(`${days} ${one}`);
    mac.nextDay();
    store.add('task', task(list, 'Rice'));
  };
  use(25);
  assert.equal(bring(store, file, NEITHER).trash, 1);
  use(10);
  assert.deepEqual(place(store, 'cms-entry', first), [news, false]);
  bringBackEntry(store, 'cms-collection', news);
  assert.deepEqual(place(store, 'cms-entry', first), [news, true]);
  removeEntry(store, 'cms-collection', news);
  use(31);
  assert.ok(!place(store, 'cms-entry', first));
});

test('a section that was moved away does not stop an import', async (t) => {
  const { store, add, saved } = await begin(t);
  const news = add('cms-collection', 'News');
  const first = add('cms-entry', 'First', { parent: news });
  const file = saved();
  store.db.prepare('DELETE FROM cms_entries WHERE id = ?').run(first);
  store.db
    .prepare("UPDATE cms_collections SET state = 'moved' WHERE id = ?")
    .run(news);
  assert.equal(bring(store, file, NEITHER).trash, 1);
  assert.deepEqual(place(store, 'cms-entry', first), [news, false]);
});

test('new content stays with a section in use, not with its deleted copy', async (t) => {
  const { store, add, saved } = await begin(t);
  const news = add('cms-collection', 'News');
  const first = add('cms-entry', 'First', { parent: news });
  const file = saved();
  changeEntry(store, 'cms-collection', news, { title: 'Our news' });
  assert.equal(bring(store, file).copied, 1);
  const copy = store.db
    .prepare('SELECT id FROM cms_collections WHERE id <> ?')
    .pluck()
    .get(news) as string;
  removeEntry(store, 'cms-collection', copy);
  store.db.prepare('DELETE FROM cms_entries WHERE id = ?').run(first);
  const { added, trash } = bring(store, file);
  assert.deepEqual([added, trash], [1, 0]);
  assert.deepEqual(place(store, 'cms-entry', first), [news, true]);
});

test('what comes back along with another one is counted', async (t) => {
  const { store, add, saved } = await begin(t);
  const above = add('doc', 'Above');
  const both = saved();
  const below = add('doc', 'Below', { parent: above });
  removeEntry(store, 'doc', above);
  assert.equal(bring(store, both).broughtBack, 2);
  assert.deepEqual(place(store, 'doc', below), [above, true]);
  // In the file as well, each counts once.
  const file = saved();
  removeEntry(store, 'doc', above);
  assert.equal(bring(store, file).broughtBack, 2);
});

test('earlier versions are no reason to say that it is nearly full', async (t) => {
  const { mac, store, add } = await begin(t);
  const id = add('doc', 'One');
  mac.nextDay();
  changeEntry(store, 'doc', id, { title: 'Two' });
  const kept = store.db
    .prepare(
      'SELECT sum(octet_length(title) + octet_length(content)) FROM docs_versions'
    )
    .pluck()
    .get() as number;
  assert.ok(kept > 0);
  const set = store.db.prepare('UPDATE totals SET bytes = ?');
  set.run(MOST.bytes * 0.8 + kept - 1);
  assert.equal(store.used().nearlyFull, false);
  set.run(MOST.bytes * 0.8 + kept);
  assert.equal(store.used().nearlyFull, true);
});

test('the oldest version goes first, also after the clock was set back', async (t) => {
  const { mac, store, add } = await begin(t);
  const id = add('doc', 'One');
  mac.nextDay(30);
  changeEntry(store, 'doc', id, { title: 'Two' });
  mac.nextDay(-10);
  changeEntry(store, 'doc', id, { title: 'Three' });
  store.db.prepare('UPDATE totals SET bytes = ?').run(MOST.bytes);
  store.add('task', task(store.lists()[0]?.id ?? '', 'Rice'));
  const left = versions(store, 'doc', id) as { title: string }[];
  assert.deepEqual(
    left.map(({ title }) => title),
    ['Two']
  );
});

test('earlier versions never take the room that something new needs', async (t) => {
  const { mac, store, add } = await begin(t);
  const list = store.lists()[0]?.id ?? '';
  const id = add('doc', 'One');
  for (const title of ['Two', 'Three']) {
    mac.clock.now = new Date(mac.clock.now.getTime() + 600_000);
    changeEntry(store, 'doc', id, { title });
  }
  assert.equal(versions(store, 'doc', id).length, 2);
  // As if something else had filled the store.
  store.db.prepare('UPDATE totals SET bytes = ?').run(MOST.bytes);
  store.add('task', task(list, 'Rice'));
  // The oldest one was enough.
  assert.equal(versions(store, 'doc', id).length, 1);
  assert.ok(store.used().bytes <= MOST.bytes);
  store.db.prepare('DELETE FROM docs_versions').run();
  store.db.prepare('UPDATE totals SET bytes = ?').run(MOST.bytes);
  assert.throws(() => store.add('task', task(list, 'Salt')), StoreFull);
});

test('earlier versions of all entries of a kind stop at 40 MB', async (t) => {
  const { mac, store, add } = await begin(t);
  const ids = ['A', 'B', 'C'].map((title) => add('doc', title));
  for (let turn = 0; turn < 17; turn++)
    for (const id of ids) {
      mac.clock.now = new Date(mac.clock.now.getTime() + 600_000);
      const content = written(`${turn}${'x'.repeat(990_000)}`);
      changeEntry(store, 'doc', id, { content });
    }
  const kept = ids.map((id) => versions(store, 'doc', id).length);
  assert.equal(
    kept.reduce((sum, one) => sum + one, 0),
    40
  );
  // The oldest went, whichever entry they belong to.
  assert.ok(Math.max(...kept) - Math.min(...kept) <= 1);
});

test('a version says when it was written, not only when it was replaced', async (t) => {
  const { mac, store, add } = await begin(t);
  const id = add('doc', 'One');
  const at = readEntry(store, 'doc', id)?.changed_at;
  mac.nextDay(30);
  changeEntry(store, 'doc', id, { title: 'Two' });
  const [one] = versions(store, 'doc', id) as {
    saved_at: number;
    written_at: number;
  }[];
  assert.equal(one?.written_at, at);
  assert.equal(one?.saved_at, mac.clock.now.getTime());
});

test('a form that is taken once is taken again', () => {
  const numbers = (many: number) =>
    JSON.stringify(form).replace(
      '"theme":{}',
      `"theme":{"n":[${Array(many).fill('1e20').join()}]}`
    );
  const once = readForm(numbers(40_000), 1_000_000, cleanText);
  assert.deepEqual(readForm(once.content, 1_000_000, cleanText), once);
  assert.throws(() => readForm(numbers(190_000), 1_000_000, cleanText));
});

test('a file without a table for earlier versions is damaged', async (t) => {
  const { store, place: here, add } = await begin(t);
  add('doc', 'One');
  assert.equal(examine(store.db, here.id).state, 'good');
  store.db.exec('DROP TABLE docs_versions');
  assert.equal(examine(store.db, here.id).state, 'damaged');
});
