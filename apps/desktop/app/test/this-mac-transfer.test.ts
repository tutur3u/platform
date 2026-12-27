import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import {
  EXPORT_VERSION,
  calendarText,
  exportText,
  saveExport,
  tableText,
} from '../src/main/this-mac/export.ts';
import { eventFields } from '../src/main/this-mac/fields.ts';
import {
  BadFile,
  type Counts,
  countImport,
  importFile,
  readExport,
} from '../src/main/this-mac/import.ts';
import { MOST, type Store, StoreFull } from '../src/main/this-mac/store.ts';
import { aMac, event, task, temporary } from './this-mac-help.ts';

const BOTH = { broughtBack: true, copies: true };
const none: Counts = {
  added: 0,
  trash: 0,
  here: 0,
  copied: 0,
  broughtBack: 0,
  moved: 0,
  inTrash: 0,
};
const todo = (store: Store) => store.lists()[0]?.id ?? '';
const all = (store: Store) =>
  store
    .lists()
    .flatMap(({ id, name }) =>
      store.tasks(id).map((row) => `${name}: ${row.name}`)
    );

function saved(store: Store, folder: string, name = 'export.jsonl') {
  const path = join(folder, name);
  saveExport(path, exportText(store.db, new Date()));
  return path;
}
/** Imports a file and checks that the counts shown before were right. */
function bring(store: Store, path: string, choices = BOTH, copy = () => {}) {
  const file = readExport(path);
  const before = exportText(store.db, new Date(0));
  const counts = countImport(store, file, choices);
  assert.equal(exportText(store.db, new Date(0)), before);
  assert.deepEqual(importFile(store, file, choices, copy), counts);
  return counts;
}

test('an export brings everything into a new place, the trash too', async (t) => {
  const folder = temporary(t);
  const { store } = await (await aMac(t)).begin();
  const list = store.add('list', {
    name: 'Trip',
    status: 'active',
    colour: 'RED',
  });
  store.add(
    'task',
    task(list.id, 'Tickets "2"\n', { priority: 'high', end: 7 })
  );
  store.add('event', event('Flight, early; \\ é 🛫'));
  store.add(
    'event',
    event('Holiday', {
      start: null,
      end: null,
      first: '2026-12-24',
      last: '2026-12-26',
    })
  );
  store.remove('task', store.add('task', task(todo(store), 'Thrown away')).id);
  const path = saved(store, folder);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(folder), ['export.jsonl']);

  const other = (await (await aMac(t)).begin()).store;
  assert.deepEqual(bring(other, path), { ...none, added: 4, trash: 1 });
  assert.deepEqual(all(other), all(store));
  assert.deepEqual(
    other.trash().tasks.map(({ name }) => name),
    ['Thrown away']
  );
  const strip = (one: Store) =>
    one
      .events({ from: 0, to: 9e12, first: '0001-01-01', last: '9999-01-01' })
      .map(({ changed_at: _, ...rest }) => rest);
  assert.deepEqual(strip(other), strip(store));
});

test('importing a file twice adds nothing, if nothing was edited', async (t) => {
  const folder = temporary(t);
  const { store } = await (await aMac(t)).begin();
  for (let n = 0; n < 500; n++)
    store.add('task', task(todo(store), `Task ${n}`));
  const path = saved(store, folder);

  // A new place after a lost Keychain entry: its "To do" has another ID.
  const other = (await (await aMac(t)).begin()).store;
  assert.notEqual(todo(other), todo(store));
  assert.deepEqual(bring(other, path), { ...none, added: 500 });
  assert.deepEqual(bring(other, path), { ...none, here: 500 });
  assert.equal(other.lists().length, 2);

  // The list is found again under another name …
  other.change('list', todo(other), { name: 'Inbox' });
  assert.deepEqual(bring(other, path), { ...none, here: 500 });
  assert.deepEqual(
    other.lists().map(({ name }) => name),
    ['Inbox', 'Done']
  );
  // … and a task that was moved stays where it is now.
  const [first] = other.tasks(todo(other));
  other.change('task', first?.id ?? '', { list: other.lists()[1]?.id });
  assert.deepEqual(bring(other, path), { ...none, here: 500 });
  assert.equal(other.tasks(other.lists()[1]?.id ?? '').length, 1);

  // The memory of the old list travels with the next export.
  const third = (await (await aMac(t)).begin()).store;
  bring(third, saved(other, folder, 'second.jsonl'));
  third.change(
    'list',
    third.lists().find((l) => l.name === 'Inbox')?.id ?? '',
    { name: 'Later' }
  );
  assert.deepEqual(bring(third, path), { ...none, here: 500 });
  assert.deepEqual(
    third
      .lists()
      .map(({ name }) => name)
      .sort(),
    ['Done', 'Later', 'To do']
  );
});

test('edited, deleted and moved entries follow the table', async (t) => {
  const folder = temporary(t);
  const { store } = await (await aMac(t)).begin();
  const list = todo(store);
  const add = (name: string) => store.add('task', task(list, name));
  const [same, edited, trashed, both, moved, away] = [
    'same',
    'edited',
    'trashed',
    'both',
    'moved',
    'away',
  ].map(add);
  assert.ok(same && edited && trashed && both && moved && away);
  const path = saved(store, folder);
  store.change('task', edited.id, { name: 'edited later' });
  store.remove('task', trashed.id);
  store.change('task', both.id, { name: 'both later' });
  store.remove('task', both.id);
  store.db
    .prepare("UPDATE tasks SET state = 'moved' WHERE id = ?")
    .run(moved.id);
  store.remove('task', away.id);
  store.emptyTrash();
  const [t2, b2] = [trashed, both].map(({ id, name }) => {
    // Emptying the trash took these two, so they are put in again.
    store.write((at) =>
      store.insert(
        'task',
        id,
        { ...task(list, name === 'both' ? 'both later' : name) },
        at,
        { trash: true }
      )
    );
    return id;
  });
  assert.ok(t2 && b2);

  // Switched off: both stay away, and the counts say so.
  const off = countImport(store, readExport(path), {
    broughtBack: false,
    copies: false,
  });
  assert.deepEqual(off, { ...none, added: 1, here: 2, moved: 1, inTrash: 2 });

  assert.deepEqual(bring(store, path), {
    added: 1,
    trash: 0,
    here: 1,
    copied: 2,
    broughtBack: 1,
    moved: 1,
    inTrash: 0,
  });
  assert.deepEqual(all(store).sort(), [
    'To do: away',
    'To do: both',
    'To do: edited',
    'To do: edited later',
    'To do: same',
    'To do: trashed',
  ]);
  // Again: the copies have fixed IDs, so nothing doubles.
  assert.deepEqual(bring(store, path), { ...none, here: 5, moved: 1 });
  // A copy that was thrown away stays there, and the counts say where.
  const copy = store.tasks(list).find(({ name }) => name === 'edited');
  store.remove('task', copy?.id ?? '');
  assert.deepEqual(bring(store, path), {
    ...none,
    here: 4,
    moved: 1,
    inTrash: 1,
  });
});

test('a list comes back alone; its tasks follow their own rows', async (t) => {
  const folder = temporary(t);
  const { store } = await (await aMac(t)).begin();
  const list = store.add('list', {
    name: 'Trip',
    status: 'active',
    colour: 'RED',
  });
  store.add('task', task(list.id, 'in the file'));
  const path = saved(store, folder);
  store.add('task', task(list.id, 'not in the file'));
  store.remove('list', list.id);
  assert.deepEqual(bring(store, path), { ...none, broughtBack: 1 });
  assert.deepEqual(all(store), ['Trip: in the file']);
  assert.equal(store.trash().tasks.length, 1);
});

test('trash in the file never becomes active', async (t) => {
  const folder = temporary(t);
  const { store } = await (await aMac(t)).begin();
  const list = store.add('list', {
    name: 'Trip',
    status: 'active',
    colour: 'RED',
  });
  const row = store.add('task', task(list.id, 'Ticket'));
  store.remove('list', list.id);
  const path = saved(store, folder);
  // In the trash on both sides: it stays there.
  assert.deepEqual(bring(store, path), { ...none, inTrash: 1 });
  store.bringBack('list', list.id);
  assert.deepEqual(bring(store, path), { ...none, here: 1 });
  assert.deepEqual(all(store), ['Trip: Ticket']);

  const other = (await (await aMac(t)).begin()).store;
  bring(other, path);
  assert.deepEqual(all(other), []);
  assert.equal(other.lists().length, 2);
  other.bringBack('task', row.id);
  assert.deepEqual(all(other), ['To do: Ticket']);
});

test('a file that is not whole, not ours or not valid changes nothing', async (t) => {
  const folder = temporary(t);
  const { store } = await (await aMac(t)).begin();
  store.add('task', task(todo(store), 'One'));
  store.add('task', task(todo(store), 'Two'));
  const lines = readFileSync(saved(store, folder), 'utf8')
    .trimEnd()
    .split('\n');
  const edit = (line: number, change: (row: Record<string, any>) => void) => {
    const rows = lines.map((text) => JSON.parse(text));
    change(rows[line]);
    return rows.map((row) => JSON.stringify(row)).join('\n');
  };
  const cases: [BadFile['why'], string][] = [
    ['not-ours', ''],
    ['not-ours', 'hello'],
    ['not-ours', '{"kind":"other"}'],
    ['too-new', `{"kind":"tuturuuu-this-mac","version":${EXPORT_VERSION + 1}}`],
    [
      'too-new',
      edit(0, (row) => {
        row.version = EXPORT_VERSION + 1;
      }),
    ],
    ...['1', 0, 1.5, null].map((version): [BadFile['why'], string] => [
      'damaged',
      edit(0, (row) => {
        row.version = version;
      }),
    ]),
    ['incomplete', lines.slice(0, -1).join('\n')],
    [
      'damaged',
      `${lines.slice(0, -1).join('\n')}\n${lines.at(-1)?.slice(0, 40)}`,
    ],
    [
      'damaged',
      edit(3, (row) => {
        row.task.name = 5;
      }),
    ],
    [
      'damaged',
      edit(3, (row) => {
        row.task.id = '../../x';
      }),
    ],
    [
      'damaged',
      edit(1, (row) => {
        row.list.ids = ['x'];
      }),
    ],
    ['damaged', [...lines.slice(0, -1), lines.at(-2)].join('\n')],
    // It may come from an app that has more kinds.
    [
      'too-new',
      edit(3, (row) => {
        row.meta = row.task;
        delete row.task;
      }),
    ],
  ];
  const path = join(folder, 'bad.jsonl');
  for (const [why, content] of cases) {
    writeFileSync(path, content);
    assert.throws(
      () => readExport(path),
      (error) => error instanceof BadFile && error.why === why,
      `${why}: ${content.slice(0, 60)}`
    );
  }
});

test('an import stops before a place remembers more than an export may hold', async (t) => {
  const { store } = await (await aMac(t)).begin();
  const other = (await (await aMac(t)).begin()).store;
  other.add('task', task(todo(other), 'Rice'));
  const file = readExport(saved(other, temporary(t)));
  const fill = store.db.prepare(
    `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
     INSERT INTO list_ids SELECT 'id ' || i, ? FROM n`
  );
  // Its two lists are matched by name, so two IDs come to remember.
  fill.run(MOST.listIds - 1, todo(store));
  assert.throws(() => importFile(store, file, BOTH, () => {}), StoreFull);
  assert.deepEqual(store.all('task'), []);
  store.db.prepare("DELETE FROM list_ids WHERE id = 'id 1'").run();
  assert.equal(importFile(store, file, BOTH, () => {}).added, 1);
});

test('an own export can always come back, also at the limits', async (t) => {
  const { store } = await (await aMac(t)).begin();
  const list = todo(store);
  const id = store.add('task', task(list, 'Rice')).id;
  // An ID is unique among tasks and among events, not across both.
  store.insert('event', id, eventFields(event('Lunch')), 1, { created: 1 });
  store.db
    .prepare(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
       INSERT INTO list_ids
       SELECT printf('%08x-0000-4000-8000-%012x', i, i), ? FROM n`
    )
    .run(MOST.listIds, list);
  const file = readExport(saved(store, temporary(t)));
  assert.equal(
    file.lists.find((one) => one.id === list)?.ids.length,
    MOST.listIds
  );
  assert.deepEqual([file.tasks.length, file.events.length], [1, 1]);
});

test('without its copy, no import starts', async (t) => {
  const folder = temporary(t);
  const { store } = await (await aMac(t)).begin();
  store.add('task', task(todo(store), 'One'));
  const file = readExport(saved(store, folder));
  store.emptyTrash();
  const before = exportText(store.db, new Date(0));
  assert.throws(
    () =>
      importFile(store, file, BOTH, () => {
        throw new Error('disk full');
      }),
    { message: 'disk full' }
  );
  assert.equal(exportText(store.db, new Date(0)), before);
});

test('other programs get safe files', async (t) => {
  const { store } = await (await aMac(t)).begin();
  const list = todo(store);
  store.add(
    'task',
    task(list, '=1+1', { description: 'a "quoted"\nline', start: 0 })
  );
  const rows = store.tasks(list).map((row) => ({ ...row, listName: '@list' }));
  const [head, ...body] = tableText(rows).slice(1).split('\r\n');
  assert.equal(
    head,
    '"name","description","list","priority","start","end","completed"'
  );
  assert.equal(
    body[0],
    `"'=1+1","a ""quoted""\nline","'@list",,"1970-01-01T00:00:00.000Z",,`
  );

  store.add('event', event('Phở, 🍜; '.repeat(20)));
  store.add(
    'event',
    event('Day', {
      start: null,
      end: null,
      first: '2026-12-31',
      last: '2026-12-31',
    })
  );
  const calendar = calendarText(
    store.events({ from: 0, to: 9e12, first: '0001-01-01', last: '9999-01-01' })
  );
  const lines = calendar.split('\r\n');
  assert.ok(lines.every((line) => Buffer.byteLength(line) <= 75));
  assert.ok(!calendar.includes('\ufffd'));
  const whole = calendar.replaceAll('\r\n ', '');
  assert.ok(whole.includes(`SUMMARY:${'Phở\\, 🍜\\; '.repeat(20)}`));
  assert.ok(whole.includes('DTSTART:20261224T030000Z'));
  assert.match(
    whole,
    /DTSTART;VALUE=DATE:20261231\r\nDTEND;VALUE=DATE:20270101/
  );
});
