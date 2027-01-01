import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test, { type TestContext } from 'node:test';
import { choicesFrom } from '../src/main/choices/now.ts';
import { createCalls } from '../src/main/this-mac/calls.ts';
import { taskTable } from '../src/main/this-mac/task-table.ts';
import { ThisMac } from '../src/main/this-mac/this-mac.ts';
import { USUAL_LOCAL } from '../src/shared/choices/calls.ts';
import { aMac, NAMES, note, task } from './this-mac-help.ts';

const PAGE = { project: null, isCurrent: () => true };
const FAILED = { ok: false, why: 'failed' };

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
  const signed = { in: false };
  const refuse = () => {
    throw new Error('Not here');
  };
  const store = createCalls(thisMac, {
    ...{ state: refuse, show: refuse, signIn: refuse, restart: refuse },
    ...{ copyText: refuse, closeNote: refuse },
  });
  const table = taskTable(thisMac, () => signed.in);
  const read = (name: string, ...given: unknown[]) =>
    table.run(name, given.length ? given[0] : {}, () => true, PAGE);
  const ask = async (name: string, value: object) => {
    const answer = await store(name, value);
    assert.ok(answer.ok, `${name}: ${JSON.stringify(answer)}`);
    return answer.value as any;
  };
  return { ...mac, thisMac, read, ask, signed };
}

test('the trash of Tasks holds tasks and lists, and nothing of another app', async (t) => {
  const { ask, read, clock } = await aPage(t);
  const { list: _, ...fields } = task('', 'Buy rice');
  const rice = await ask('add', {
    kind: 'task',
    fields: { ...fields, list: null },
  });
  const party = await ask('add', {
    kind: 'list',
    fields: { name: 'Party', status: 'not_started', colour: 'BLUE' },
  });
  await ask('add', { kind: 'task', fields: task(party.id, 'Lanterns') });
  const secret = await ask('add', { kind: 'note', fields: note('Not a task') });
  assert.deepEqual(await read('taskTrash'), { ok: true, value: [] });
  for (const [kind, id] of [
    ['note', secret.id],
    ['task', rice.id],
    ['list', party.id],
  ]) {
    clock.now = new Date(clock.now.getTime() + 1_000);
    await ask('remove', { kind, id });
  }
  const answer = await read('taskTrash');
  assert.ok(answer.ok);
  // As on the earlier screen, a task that went with its list has a row, too.
  assert.deepEqual(
    (answer.value as { kind: string; name: string }[]).map((row) => [
      row.kind,
      row.name,
    ]),
    [
      ['list', 'Party'],
      ['task', 'Lanterns'],
      ['task', 'Buy rice'],
    ]
  );
  assert.deepEqual(Object.keys((answer.value as object[])[0] ?? {}).sort(), [
    'deleted_at',
    'id',
    'kind',
    'name',
  ]);
});

test('looking makes nothing, and what cannot be read is not an empty trash', async (t) => {
  const { read, root, thisMac } = await aPage(t);
  assert.deepEqual(await read('taskTrash'), { ok: true, value: [] });
  assert.equal(existsSync(root), false);
  t.mock.method(thisMac, 'situation', async () => ({ is: 'refused' }));
  assert.deepEqual(await read('taskTrash'), FAILED);
});

test('Tasks learns only its own choices, and whether somebody is signed in', async (t) => {
  const { read, signed } = await aPage(t);
  t.after(() => choicesFrom(() => Promise.resolve(USUAL_LOCAL)));
  choicesFrom(() =>
    Promise.resolve({ ...USUAL_LOCAL, 'calendar.firstDay': 'sunday' })
  );
  const own = {
    'tasks.sendKey': 'enter',
    'tasks.reviewDates': 'no',
    'tasks.sounds': 'yes',
    'tasks.volume': 'balanced',
    'calendar.firstDay': 'sunday',
    'calendar.hours': '24',
  };
  assert.deepEqual(await read('taskChoices'), {
    ok: true,
    value: { ...own, signedIn: false },
  });
  signed.in = true;
  assert.deepEqual(await read('taskChoices'), {
    ok: true,
    value: { ...own, signedIn: true },
  });
});

test('neither call takes a value', async (t) => {
  const { read } = await aPage(t);
  for (const name of ['taskTrash', 'taskChoices'])
    for (const value of [null, undefined, [], 'all', { kind: 'note' }])
      assert.deepEqual(await read(name, value), FAILED, name);
});

/** Each row of these tables, as it is in the file. */
const rowsOf = (mac: ThisMac, tables: readonly string[]) =>
  tables.map((name) => [
    name,
    mac.store?.db.prepare(`SELECT * FROM ${name} ORDER BY 1, 2`).all(),
  ]);

test('nothing changes and nothing is missing when Tasks moves to its own page', async (t) => {
  const { ask, read, thisMac } = await aPage(t);
  const add = async (list: string, name: string, parent?: string) =>
    (
      await ask('add', {
        ...{ kind: 'task', ...(parent && { parent }) },
        fields: task(list, name),
      })
    ).id;
  const party = await ask('add', {
    kind: 'list',
    fields: { name: 'Party', status: 'not_started', colour: 'BLUE' },
  });
  // There is no list before the first entry.
  const [first] = await ask('lists', {});
  const old = await ask('add', {
    kind: 'list',
    fields: { name: 'Old', status: 'not_started', colour: 'RED' },
  });
  const rice = await add(first.id, 'Buy rice');
  const cake = await add(party.id, 'Cake');
  const candles = await add(party.id, 'Candles', cake);
  await add(old.id, 'Went with its list');
  await ask('done', { id: rice, done: true });
  const alone = await add(party.id, 'In the trash');
  await ask('remove', { kind: 'task', id: alone });
  await ask('remove', { kind: 'list', id: old.id });

  const tables = ['lists', 'tasks', 'subtasks'];
  const before = rowsOf(thisMac, tables);
  const held = Object.fromEntries(
    before.map(([name, rows]) => [name as string, (rows as object[]).length])
  );
  assert.equal(held.tasks, 5);
  assert.equal(held.subtasks, 1);

  // All that the page reads: the side, every list, each task and the trash.
  const lists = (await ask('lists', {})) as { id: string; name: string }[];
  const open = (await ask('tasks', { show: 'open' })) as { id: string }[];
  const done = (await ask('tasks', { show: 'done' })) as { id: string }[];
  for (const { id } of lists) await ask('tasks', { show: id });
  for (const { id } of [...open, ...done])
    assert.equal((await ask('read', { kind: 'task', id })).id, id);
  const below = await ask('subtasks', { of: [cake] });
  await ask('openBelow', { id: cake });
  const counts = await ask('counts', {});
  await read('taskChoices');
  const trash = await read('taskTrash');
  assert.ok(trash.ok);

  assert.deepEqual(rowsOf(thisMac, tables), before);
  assert.ok(lists.some(({ id }) => id === party.id));
  assert.ok(lists.every(({ id }) => id !== old.id));
  assert.deepEqual(open.map(({ id }) => id).sort(), [cake, candles].sort());
  assert.deepEqual(
    done.map(({ id }) => id),
    [rice]
  );
  assert.equal(JSON.stringify(below).includes(candles), true);
  assert.deepEqual({ ...counts }, { open: 2, done: 1 });
  assert.deepEqual(
    (trash.value as { name: string }[]).map(({ name }) => name).sort(),
    ['In the trash', 'Old', 'Went with its list']
  );
});
