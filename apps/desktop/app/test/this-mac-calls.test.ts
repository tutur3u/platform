import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test, { type TestContext } from 'node:test';
import {
  type Answer,
  type AppActions,
  createCalls,
} from '../src/main/this-mac/calls.ts';
import { ThisMac } from '../src/main/this-mac/this-mac.ts';
import {
  aMac,
  contact,
  event,
  NAMES,
  note,
  task,
  written,
} from './this-mac-help.ts';

async function aPage(t: TestContext) {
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
  const done: unknown[] = [];
  const app: AppActions = {
    state: () => ({ signedIn: false, screen: 'home', note: null }),
    show: (screen) => done.push(screen),
    signIn: () => done.push('sign in'),
    restart: () => done.push('restart'),
    copyText: (text) => done.push(text),
    closeNote: () => done.push('close'),
  };
  let time = 0;
  const call = createCalls(thisMac, app, () => time);
  const ask = async (name: string, value: object = {}) => {
    time += 1000;
    const answer = await call(name, value);
    assert.ok(answer.ok, `${name}: ${JSON.stringify(answer)}`);
    return answer.value as any;
  };
  return { ...mac, thisMac, call, ask, done };
}
const why = (answer: Answer) => (answer.ok ? 'ok' : answer.why);

test('a page that only looks leaves nothing on the disk', async (t) => {
  const page = await aPage(t);
  const range = { from: 0, to: 1, first: '2026-12-21', last: '2026-12-27' };
  assert.deepEqual(await page.ask('lists'), []);
  assert.deepEqual(await page.ask('tasks', { show: 'open' }), []);
  assert.deepEqual(await page.ask('events', range), []);
  assert.deepEqual(await page.ask('trash'), []);
  assert.deepEqual(await page.ask('counts'), { open: 0, done: 0 });
  assert.equal(existsSync(page.root), false);
});

test('a task from the first word to the trash and back', async (t) => {
  const page = await aPage(t);
  // The page has no list to name yet.
  const { list: _, ...fields } = task('', 'Buy rice');
  const row = await page.ask('add', {
    kind: 'task',
    fields: { ...fields, list: null },
  });
  assert.deepEqual(Object.keys(row).sort(), [
    'changed_at',
    'completed',
    'created_at',
    'deleted_at',
    'description',
    'end',
    'id',
    'list',
    'name',
    'position',
    'priority',
    'start',
  ]);
  const [todo] = await page.ask('lists');
  assert.deepEqual(todo, {
    id: row.list,
    name: 'To do',
    status: 'not_started',
    colour: 'GRAY',
    open: 1,
  });
  await page.ask('change', {
    kind: 'task',
    id: row.id,
    fields: { end: 7, description: 'long' },
  });
  const [listed] = await page.ask('tasks', { show: todo.id });
  assert.equal(listed.end, 7);
  assert.equal('description' in listed, false);
  await page.ask('done', { id: row.id, done: true });
  assert.deepEqual(await page.ask('counts'), { open: 0, done: 1 });
  assert.equal((await page.ask('tasks', { show: 'done' })).length, 1);
  await page.ask('done', { id: row.id, done: false });
  await page.ask('remove', { kind: 'task', id: row.id });
  const [thrown] = await page.ask('trash');
  assert.deepEqual([thrown.kind, thrown.name], ['task', 'Buy rice']);
  await page.ask('bringBack', { kind: 'task', id: row.id });
  assert.equal((await page.ask('tasks', { show: 'open' })).length, 1);
});

test('the page may restart the app only once the key was refused', async (t) => {
  const page = await aPage(t);
  assert.equal(why(await page.call('restart', {})), 'failed');
  assert.deepEqual(page.done, []);
  page.chain.refuse();
  const { list: _, ...fields } = task('', 'Buy rice');
  const given = { kind: 'task', fields: { ...fields, list: null } };
  assert.equal(why(await page.call('add', given)), 'keychain');
  assert.equal(why(await page.call('restart', {})), 'ok');
  assert.deepEqual(page.done, ['restart']);
});

test('a planner that cannot open is never shown as empty', async (t) => {
  const page = await aPage(t);
  await page.ask('add', { kind: 'event', fields: event('x') });
  page.thisMac.close();
  page.chain.refuse();
  for (const [name, value] of [
    ['lists', {}],
    ['counts', {}],
    ['tasks', { show: 'open' }],
    ['trash', {}],
  ] as const)
    assert.equal(why(await page.call(name, value)), 'failed', name);
  // What belongs to the app itself still works.
  assert.equal(why(await page.call('state', {})), 'ok');
});

test('events come without their long texts, and only for a view', async (t) => {
  const page = await aPage(t);
  const at = event('Lunch', { description: 'long' });
  const row = await page.ask('add', { kind: 'event', fields: at });
  const range = {
    from: at.start,
    to: at.end,
    first: '2026-12-21',
    last: '2026-12-27',
  };
  const [found] = await page.ask('events', range);
  assert.equal(found.id, row.id);
  assert.equal('description' in found, false);
  assert.equal(
    (await page.ask('read', { kind: 'event', id: row.id })).description,
    'long'
  );
  for (const wide of [
    { ...range, to: at.start + 50 * 86_400_000 },
    { ...range, last: '2027-12-27' },
    { ...range, first: 'x' },
    { ...range, from: 0.5 },
  ])
    assert.equal(why(await page.call('events', wide)), 'failed');
});

test('anything the page may not ask is refused', async (t) => {
  const page = await aPage(t);
  const row = await page.ask('add', { kind: 'event', fields: event('x') });
  const before = page.thisMac.store?.used();
  const bad: [unknown, unknown][] = [
    ['export', {}],
    ['deleteAll', {}],
    ['goBack', { number: 1 }],
    ['constructor', {}],
    ['__proto__', {}],
    [{ toString: () => 'state' }, {}],
    ['state', null],
    ['state', [1]],
    ['state', { more: 1 }],
    ['read', { kind: 'event' }],
    ['read', { kind: 'meta', id: row.id }],
    ['read', { kind: 'event', id: `${row.id}'` }],
    ['read', { kind: 'event', id: [row.id] }],
    ['tasks', { show: 'open OR 1=1' }],
    ['search', {}],
    ['search', { typed: ['x'] }],
    ['search', { typed: 'x'.repeat(1_001) }],
    ['add', { kind: 'event', fields: [] }],
    ['show', { screen: 'chat' }],
    ['show', { screen: 'calendar', entry: row.id }],
    ['show', { screen: 'tasks', entry: `${row.id}/x` }],
    ['show', { screen: 'tasks', entry: '../notes' }],
    ['show', { screen: 'tasks', entry: null }],
    ['copyText', { text: 5 }],
    ['copyText', { text: 'x'.repeat(600_000) }],
  ];
  for (const [name, value] of bad)
    assert.equal(why(await page.call(name, value)), 'failed', String(name));
  assert.deepEqual(page.thisMac.store?.used(), before);
  assert.deepEqual(page.done, []);

  // The page can't write what only the app may know.
  const sly = { ...event('y'), id: 'x', state: 'moved', deleted_at: 5 };
  const added = await page.ask('add', { kind: 'event', fields: sly });
  assert.equal(added.deleted_at, null);
  assert.notEqual(added.id, 'x');
});

test('the screen learns why something was not saved, and no more', async (t) => {
  const page = await aPage(t);
  const add = (title: unknown) =>
    page.call('add', { kind: 'event', fields: event(title as string) });
  page.chain.refuse();
  assert.deepEqual(await add('x'), { ok: false, why: 'keychain' });
  page.chain.allow();
  assert.equal(why(await add('x')), 'ok');
  assert.deepEqual(await add(5), {
    ok: false,
    why: 'not-allowed',
    field: 'title',
  });
  const { store } = page.thisMac;
  assert.ok(store);
  for (const [error, expected] of [
    [
      Object.assign(new Error('secret path'), { code: 'SQLITE_FULL' }),
      'disk-full',
    ],
    [Object.assign(new Error('secret path'), { code: 'ENOSPC' }), 'disk-full'],
    [new Error('secret path'), 'failed'],
  ] as const) {
    const broken = t.mock.method(store, 'writeNew', () => {
      throw error;
    });
    assert.deepEqual(await add('x'), { ok: false, why: expected });
    broken.mock.restore();
  }
});

test('a page that asks without end is stopped for a while', async (t) => {
  const page = await aPage(t);
  let now = 0;
  const call = createCalls(page.thisMac, {} as AppActions, () => now);
  for (let n = 0; n < 300; n++)
    assert.equal(why(await call('lists', {})), 'ok');
  assert.equal(why(await call('lists', {})), 'failed');
  now = 10_000;
  assert.equal(why(await call('lists', {})), 'ok');
});

test('notes: the one changed last comes first, named by its first line', async (t) => {
  const page = await aPage(t);
  assert.deepEqual(await page.ask('notes'), []);
  const add = (title: string, text: string) => {
    page.clock.now = new Date(page.clock.now.getTime() + 1000);
    return page.ask('add', { kind: 'note', fields: note(title, text) });
  };
  const soup = await add('Phở', '\n## Beef\n- ginger');
  await add('', '\n# Friday\n\n> *Call* Lan');
  await add('  ', '');
  assert.deepEqual(
    (await page.ask('notes')).map(({ name, line }: Record<string, string>) => [
      name,
      line,
    ]),
    [
      ['', ''],
      ['Friday', 'Call* Lan'],
      ['Phở', 'Beef'],
    ]
  );
  page.clock.now = new Date(page.clock.now.getTime() + 1000);
  const words = 'x'.repeat(5_000);
  const fields = { content: written(words), archived: true };
  await page.ask('change', { kind: 'note', id: soup.id, fields });
  const [first] = await page.ask('notes');
  assert.deepEqual(
    [first.id, first.line.length, first.archived],
    [soup.id, 120, 1]
  );
  assert.equal(
    (await page.ask('read', { kind: 'note', id: soup.id })).text,
    words
  );

  const [found] = await page.ask('search', { typed: 'lan' });
  assert.deepEqual([found.kind, found.name], ['note', 'Friday']);
  await page.ask('remove', { kind: 'note', id: found.id });
  assert.deepEqual(await page.ask('search', { typed: 'lan' }), []);
  const [gone] = await page.ask('trash');
  assert.deepEqual(
    [gone.kind, gone.name, gone.text],
    ['note', 'Friday', undefined]
  );
  await page.ask('bringBack', { kind: 'note', id: found.id });
  assert.equal((await page.ask('notes')).length, 3);

  const long = note('', 'x'.repeat(1_000_000));
  const refused = await page.call('add', { kind: 'note', fields: long });
  assert.equal(why(refused), 'not-allowed');
});

test('contacts: by name, each with one line about them', async (t) => {
  const page = await aPage(t);
  assert.deepEqual(await page.ask('contacts'), []);
  const add = (name: string, more = {}) =>
    page.ask('add', { kind: 'contact', fields: contact(name, more) });
  await add('Đức', { phones: '0901\n0902' });
  await add('dung', { company: 'Hoa Sen', phones: '0903' });
  const { id } = await add('', { emails: 'an@example.com\nan@example.org' });
  await add('Em');
  const rows = async () =>
    (await page.ask('contacts')).map((row: Record<string, string>) => {
      assert.deepEqual(Object.keys(row), ['id', 'name', 'line']);
      return [row.name, row.line];
    });
  assert.deepEqual(await rows(), [
    ['an@example.com', ''],
    ['dung', 'Hoa Sen'],
    ['Đức', '0901'],
    ['Em', ''],
  ]);
  await page.ask('remove', { kind: 'contact', id });
  assert.equal((await rows()).length, 3);
  const [gone] = await page.ask('trash');
  assert.deepEqual([gone.kind, gone.name], ['contact', 'an@example.com']);
  const nobody = { kind: 'contact', fields: contact('') };
  assert.equal(why(await page.call('add', nobody)), 'not-allowed');
});

test('a search among contacts finds them behind many other entries', async (t) => {
  const page = await aPage(t);
  for (let count = 0; count < 60; count++)
    await page.ask('add', { kind: 'event', fields: event('Lan') });
  await page.ask('add', {
    kind: 'contact',
    fields: contact('Minh', { note: 'Friend of Lan' }),
  });
  const kinds = async (name: string) =>
    (await page.ask(name, { typed: 'lan' })).map(
      ({ kind }: { kind: string }) => kind
    );
  assert.ok(!(await kinds('search')).includes('contact'));
  assert.deepEqual(await kinds('findContacts'), ['contact']);
  assert.equal(why(await page.call('findContacts', { typed: 1 })), 'failed');
});

test('a page can only give a new entry an ID that is random and free', async (t) => {
  const page = await aPage(t);
  const { list, id } = await page.ask('add', {
    kind: 'task',
    fields: task(null as never, 'Rice'),
  });
  const known = '00000000-0000-4000-8000-0000000000aa';
  page.thisMac.store?.db
    .prepare('INSERT INTO list_ids VALUES (?, ?)')
    .run(known, list);
  const add = (chosen: string) =>
    page.call('add', { kind: 'note', fields: note('Phở'), id: chosen });
  // An imported list is still known by it.
  assert.equal(why(await add(known)), 'not-allowed');
  assert.equal(why(await add(id)), 'not-allowed');
  // An import would make this one for a copy.
  assert.notEqual(why(await add('00000000-0000-8000-8000-0000000000ab')), 'ok');
  assert.equal(why(await add('00000000-0000-4000-8000-0000000000ab')), 'ok');
});

test('a lock before the first save leaves nothing behind', async (t) => {
  const page = await aPage(t);
  const first = { kind: 'note', fields: note('Phở') };
  assert.notEqual(why(await page.call('add', first, () => false)), 'ok');
  assert.equal(existsSync(page.root), false);
  assert.equal(why(await page.call('add', first, () => true)), 'ok');
});
