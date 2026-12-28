import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanText, NotAllowed } from '../src/main/this-mac/fields.ts';
import { MOST, StoreFull } from '../src/main/this-mac/store.ts';
import { aMac, event, task } from './this-mac-help.ts';

test('a new place has two lists, and entries stay after a restart', async (t) => {
  const mac = await aMac(t);
  const { store, place } = await mac.begin();
  assert.deepEqual(
    store.lists().map(({ name, status }) => [name, status]),
    [
      ['To do', 'not_started'],
      ['Done', 'done'],
    ]
  );
  const [todo, done] = store.lists();
  assert.ok(todo && done);
  const first = store.add('task', task(todo.id, 'Water the plants'));
  store.add('task', task(todo.id, 'Second'));
  store.add('event', event('Lunch'));
  store.change('task', first.id, { list: done.id, completed: 5 });
  store.db.close();

  const again = (await mac.start(place)).store;
  assert.deepEqual(again.tasks(done.id), [
    { ...first, list: done.id, completed: 5, changed_at: first.changed_at },
  ]);
  assert.deepEqual(again.used().entries, 3);
});

test('lists and tasks keep the order a person gave them', async (t) => {
  const { store } = await (await aMac(t)).begin();
  const list = store.lists()[0]?.id ?? '';
  const [a, b, c] = ['a', 'b', 'c'].map((name) =>
    store.add('task', task(list, name))
  );
  assert.ok(a && b && c);
  const order = () => store.tasks(list).map(({ name }) => name);
  store.place('task', c.id, 0);
  assert.deepEqual(order(), ['c', 'a', 'b']);
  store.place('task', c.id, 99);
  assert.deepEqual(order(), ['a', 'b', 'c']);
  store.place('list', list, 1);
  assert.deepEqual(
    store.lists().map(({ name }) => name),
    ['Done', 'To do']
  );
});

test('events are found by the days and hours they touch', async (t) => {
  const { store } = await (await aMac(t)).begin();
  const day = (first: string, last: string) => ({
    first,
    last,
    start: null,
    end: null,
  });
  store.add('event', event('in the week'));
  store.add('event', event('across the edge', { start: 0 }));
  store.add('event', event('too late', { start: 9e12, end: 9e12 + 1 }));
  store.add('event', event('holiday', day('2026-12-20', '2026-12-21')));
  store.add('event', event('next year', day('2027-01-01', '2027-01-01')));
  const found = store.events({
    from: Date.UTC(2026, 11, 21),
    to: Date.UTC(2026, 11, 28),
    first: '2026-12-21',
    last: '2026-12-27',
  });
  assert.deepEqual(found.map(({ title }) => title).sort(), [
    'across the edge',
    'holiday',
    'in the week',
  ]);
});

test('what the server would refuse is refused here, before anything is saved', async (t) => {
  const { store } = await (await aMac(t)).begin();
  const list = store.lists()[0]?.id ?? '';
  const bad: [string, 'task' | 'event' | 'list', object][] = [
    ['name', 'task', task(list, ' \n ')],
    ['name', 'task', task(list, 'x'.repeat(1025))],
    [
      'description',
      'task',
      task(list, 'x', { description: 'x'.repeat(100_001) }),
    ],
    ['priority', 'task', task(list, 'x', { priority: 'urgent' })],
    ['start', 'task', task(list, 'x', { start: 1.5 })],
    ['list', 'task', task('00000000-0000-4000-8000-000000000000', 'x')],
    ['list', 'task', task("' OR 1=1", 'x')],
    ['title', 'event', event('x'.repeat(256))],
    ['description', 'event', event('x', { description: 'x'.repeat(10_001) })],
    ['description', 'event', event('x', { description: null })],
    ['colour', 'event', event('x', { colour: 'red' })],
    ['end', 'event', event('x', { end: event('x').start })],
    ['zone', 'event', event('x', { zone: 'not a zone' })],
    ['zone', 'event', event('x', { zone: '' })],
    ['start', 'event', event('x', { first: '2026-12-24', last: '2026-12-24' })],
    [
      'last',
      'event',
      event('x', {
        start: null,
        end: null,
        first: '2026-12-24',
        last: '2026-12-23',
      }),
    ],
    [
      'first',
      'event',
      event('x', {
        start: null,
        end: null,
        first: '2026-02-30',
        last: '2026-12-23',
      }),
    ],
    ['name', 'list', { name: ' TO DO ', status: 'active', colour: 'RED' }],
  ];
  for (const [field, kind, given] of bad)
    assert.throws(
      () => store.add(kind, given as Record<string, unknown>),
      (error) => error instanceof NotAllowed && error.field === field,
      `${kind} ${field}`
    );
  assert.equal(store.used().entries, 0);
  assert.equal(store.lists().length, 2);
});

test('text loses control characters, never words', () => {
  assert.equal(cleanText('a\r\nb\rc\td\u0000\u001b\u007fe'), 'a\nb\nc\tde');
  assert.equal(cleanText('half \ud83d end'), 'half \ufffd end');
  assert.equal(cleanText('Phở 🍜'), 'Phở 🍜');
});

test('a list takes its tasks into the trash and brings back only those', async (t) => {
  const { store } = await (await aMac(t)).begin();
  const list = store.add('list', {
    name: 'Trip',
    status: 'active',
    colour: 'RED',
  });
  const early = store.add('task', task(list.id, 'deleted before'));
  const late = store.add('task', task(list.id, 'deleted with the list'));
  store.remove('task', early.id);
  // The number is for the line with "Undo".
  assert.equal(store.remove('list', list.id), 1);
  assert.equal(store.lists().length, 2);
  assert.deepEqual(store.tasks(list.id), []);
  assert.throws(() => store.add('task', task(list.id, 'x')), NotAllowed);
  assert.throws(() => store.change('task', late.id, { name: 'x' }), NotAllowed);

  // The name is taken by now, so the old list gets a number.
  store.add('list', { name: 'trip', status: 'active', colour: 'RED' });
  store.bringBack('list', list.id);
  assert.deepEqual(
    store.lists().map(({ name }) => name),
    ['To do', 'Done', 'Trip 2', 'trip']
  );
  assert.deepEqual(
    store.tasks(list.id).map(({ name }) => name),
    ['deleted with the list']
  );
  store.bringBack('task', early.id);
  assert.equal(store.tasks(list.id).length, 2);
});

test('a task whose list is in the trash comes back into another list', async (t) => {
  const { store } = await (await aMac(t)).begin();
  const [todo, done] = store.lists();
  assert.ok(todo && done);
  const row = store.add('task', task(done.id, 'Alone'));
  store.remove('list', done.id);
  store.bringBack('task', row.id);
  assert.equal(store.tasks(todo.id).length, 1);

  // The last list is replaced at once: new tasks always need one.
  store.remove('list', todo.id);
  const [only, ...more] = store.lists();
  assert.equal(only?.name, 'To do');
  assert.deepEqual(more, []);
  store.bringBack('task', row.id);
  assert.equal(store.tasks(only?.id ?? '').length, 1);
});

test('the trash counts days of use, not the clock', async (t) => {
  const mac = await aMac(t);
  let { store, place } = await mac.begin();
  const list = store.lists()[0]?.id ?? '';
  const row = store.add('task', task(list, 'Deleted'));
  const other = store.add('task', task(list, 'Stays'));
  store.remove('task', row.id);
  // The clock jumps a year ahead and back: that is one more day, not a year.
  mac.nextDay(365);
  store.change('task', other.id, { name: 'Stays 1' });
  mac.nextDay(-365);
  store.change('task', other.id, { name: 'Stays 2' });
  assert.equal(store.trash().tasks.length, 1);

  // Days of use count although nothing is changed on them.
  for (let day = 0; day < 28; day++) {
    mac.nextDay();
    store.db.close();
    ({ store, place } = await mac.start(place));
  }
  store.change('task', other.id, { name: 'Stays 3' });
  assert.equal(store.trash().tasks.length, 1);
  mac.nextDay();
  store.change('task', other.id, { name: 'Stays 4' });
  assert.equal(store.trash().tasks.length, 0);
  assert.equal(store.tasks(list).length, 1);
  store.db.close();
});

test('nothing leaves the trash for good while there is no copy of today', async (t) => {
  const mac = await aMac(t);
  const { store, place, key } = await mac.begin();
  const list = store.lists()[0]?.id ?? '';
  store.remove('task', store.add('task', task(list, 'Deleted')).id);
  const other = store.add('task', task(list, 'Stays'));
  for (let day = 0; day < 40; day++) {
    mac.nextDay();
    store.db
      .prepare('INSERT INTO days VALUES (?)')
      .run(`2030-01-${String(day).padStart(2, '0')}`);
  }
  const { copy } = place;
  place.copy = () => {
    throw new Error('disk full');
  };
  store.change('task', other.id, { name: 'Changed' });
  assert.equal(store.trash().tasks.length, 1);
  place.copy = copy;
  store.change('task', other.id, { name: 'Again' });
  assert.equal(store.trash().tasks.length, 0);
  // The copy made just before it still holds the entry.
  assert.equal(place.earlier(key)[0]?.entries, 2);
});

test('a full place refuses new entries and keeps what it has', async (t) => {
  const { store } = await (await aMac(t)).begin();
  const list = store.lists()[0]?.id ?? '';
  const row = store.add('task', task(list, 'First'));
  store.db.prepare('UPDATE totals SET entries = ?').run(MOST.entries - 1);
  assert.equal(store.used().nearlyFull, true);
  store.add('event', event('The last one'));
  assert.throws(() => store.add('task', task(list, 'x')), StoreFull);
  assert.equal(store.tasks(list).length, 1);
  store.change('task', row.id, { name: 'Still possible' });
  // Emptying the trash makes room again.
  store.remove('task', row.id);
  assert.throws(() => store.add('task', task(list, 'x')), StoreFull);
  store.emptyTrash();
  store.add('task', task(list, 'x'));
});

test('lists in the trash count too, so that an export can be imported', async (t) => {
  const { store } = await (await aMac(t)).begin();
  store.db
    .prepare(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
       INSERT INTO lists SELECT 'old ' || i, 'x', 'done', 'GRAY', i, 1, 1, 1, 1, 'd', 'here' FROM n`
    )
    .run(MOST.keptLists - 3);
  const list = { status: 'done', colour: 'GRAY' };
  store.add('list', { ...list, name: 'The last one' });
  assert.throws(() => store.add('list', { ...list, name: 'x' }), StoreFull);
  store.emptyTrash();
  store.add('list', { ...list, name: 'x' });
  assert.equal(store.lists().length, 4);
});

test('the size counts bytes, also after changes and deletions', async (t) => {
  const { store } = await (await aMac(t)).begin();
  const list = store.lists()[0]?.id ?? '';
  const row = store.add('task', task(list, 'ở', { description: '🍜' }));
  assert.equal(store.used().bytes, 7);
  store.add('event', event('abc', { description: 'd', location: 'e' }));
  assert.equal(store.used().bytes, 12);
  store.change('task', row.id, { description: '' });
  assert.equal(store.used().bytes, 8);
  store.remove('task', row.id);
  assert.equal(store.used().bytes, 8);
  store.emptyTrash();
  assert.deepEqual(store.used(), { entries: 1, bytes: 5, nearlyFull: false });
});
