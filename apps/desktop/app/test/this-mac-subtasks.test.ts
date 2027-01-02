import assert from 'node:assert/strict';
import { cpSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { createCalls } from '../src/main/this-mac/calls.ts';
import { checkFile, meta } from '../src/main/this-mac/database.ts';
import { exportText } from '../src/main/this-mac/export.ts';
import { NotAllowed } from '../src/main/this-mac/fields.ts';
import {
  BadFile,
  bringsNewKind,
  countImport,
  importFile,
  readExport,
} from '../src/main/this-mac/import.ts';
import { importCheck } from '../src/main/this-mac/messages.ts';
import { messageText } from '../src/main/this-mac/message-text.ts';
import { Place } from '../src/main/this-mac/place.ts';
import type { Store } from '../src/main/this-mac/store.ts';
import {
  addSubtask,
  finishAll,
  link,
  MOST_LEVELS,
  openAgain,
  openBelow,
  parentOf,
  subtasksOf,
} from '../src/main/this-mac/subtasks.ts';
import { ThisMac } from '../src/main/this-mac/this-mac.ts';
import { aMac, NAMES, snapshot, task, temporary } from './this-mac-help.ts';

const ALL = { broughtBack: true, copies: true };
const NOWHERE = '00000000-0000-4000-8000-000000000000';
const one = (name: string, more = {}) => {
  const { list: _, ...fields } = task('', name, more);
  return fields;
};
/** Names of the subtasks right below a task, in their order. */
const below = (store: Store, id: string) =>
  subtasksOf(store, [id]).map((row) => (row as { name: string }).name);
const isActive = (store: Store, id: string) =>
  store.read('task', id)?.deleted_at === null;
const refused = (why: string) => (error: unknown) =>
  error instanceof NotAllowed &&
  error.field === 'parent' &&
  error.message.includes(why);

/** Two lists; a trip with three subtasks, one of them in the other list. */
async function aTrip(t: TestContext) {
  const mac = await aMac(t);
  const begun = await mac.begin();
  const { store } = begun;
  const [here, other] = store.lists().map(({ id }) => id);
  assert.ok(here && other);
  const trip = store.add('task', task(here, 'Trip')).id;
  const book = addSubtask(store, trip, one('Book')).id;
  const pack = addSubtask(store, trip, one('Pack')).id;
  const socks = addSubtask(store, pack, one('Socks')).id;
  const visa = addSubtask(store, trip, { ...one('Visa'), list: other }).id;
  return { ...mac, ...begun, here, other, trip, book, pack, socks, visa };
}
/** What must be true at any time. */
function sound(store: Store) {
  const broken = store.db
    .prepare(
      `SELECT count(*) FROM subtasks s
       JOIN tasks t ON t.id = s.task JOIN tasks p ON p.id = s.parent
       WHERE t.deleted_at IS NULL AND p.deleted_at IS NOT NULL`
    )
    .pluck()
    .get();
  assert.equal(broken, 0, 'a task waits below one in the trash');
  assert.deepEqual(store.db.pragma('foreign_key_check'), []);
}

test('only the first subtask changes the format, with a copy before', async (t) => {
  const mac = await aMac(t);
  const { store, place } = await mac.begin();
  const list = store.lists()[0]?.id ?? '';
  const trip = store.add('task', task(list, 'Trip')).id;
  const copies = () =>
    Object.keys(snapshot(mac.root)).filter((name) => /format/.test(name));
  assert.equal(meta(store.db, 'format'), '1');
  assert.deepEqual(copies(), []);
  // What is refused leaves nothing behind.
  assert.throws(
    () => addSubtask(store, NOWHERE, one('Lost')),
    refused('not there')
  );
  assert.throws(() => addSubtask(store, trip, one(' ')), NotAllowed);
  assert.equal(meta(store.db, 'format'), '1');
  assert.deepEqual(copies(), []);
  assert.equal(store.used().entries, 1);

  addSubtask(store, trip, one('Book'));
  assert.equal(meta(store.db, 'format'), '10');
  assert.equal(meta(store.db, 'readable_from'), '10');
  assert.equal(copies().length, 1);
  addSubtask(store, trip, one('Pack'));
  assert.equal(copies().length, 1);
  store.db.close();
  const again = (await mac.start(place)).store;
  assert.deepEqual(below(again, trip), ['Book', 'Pack']);
});

test('a planner without subtasks keeps its format, however it is used', async (t) => {
  const mac = await aMac(t);
  const { store, place } = await mac.begin();
  const list = store.lists()[0]?.id ?? '';
  const { id } = store.add('task', task(list, 'Trip'));
  store.change('task', id, { name: 'Trip to Huế' });
  finishAll(store, id);
  openAgain(store, id, 0);
  assert.equal(openBelow(store, id), 0);
  assert.deepEqual(subtasksOf(store, [id]), []);
  assert.deepEqual(parentOf(store, id), {});
  store.remove('task', id);
  store.bringBack('task', id);
  assert.equal(JSON.parse(firstLine(store)).version, 1);
  store.db.close();
  const again = (await mac.start(place)).store;
  assert.equal(meta(again.db, 'format'), '1');
  assert.equal(again.hasTable('subtasks'), false);
});
const firstLine = (store: Store) =>
  exportText(store.db, new Date()).split('\n', 1)[0] ?? '';

test('no first subtask without a copy of the planner', async (t) => {
  const mac = await aMac(t);
  const { store } = await mac.begin();
  const list = store.lists()[0]?.id ?? '';
  const trip = store.add('task', task(list, 'Trip')).id;
  t.mock.method(Place.prototype, 'copy', () => {
    throw new Error('The disk is full');
  });
  assert.throws(() => addSubtask(store, trip, one('Book')), /disk is full/);
  assert.equal(meta(store.db, 'format'), '1');
  assert.equal(store.hasTable('subtasks'), false);
  assert.equal(store.used().entries, 1);
});

test('a stop or a full disk in the middle leaves the planner as it was', async (t) => {
  const mac = await aMac(t);
  const { store, place, key } = await mac.begin();
  const list = store.lists()[0]?.id ?? '';
  const trip = store.add('task', task(list, 'Trip')).id;
  const book = store.add('task', task(list, 'Book')).id;
  /** What a start would find if the power went off now. */
  const found = () => {
    const [then, look] = [temporary(t), temporary(t)];
    cpSync(place.folder, then, { recursive: true });
    const name = readdirSync(then).find((one) => one.endsWith('.db')) ?? '';
    const state = checkFile(join(then, name), key, place.id, join(look, 'x'));
    assert.ok(state.state === 'good');
    return [state.format, state.entries];
  };
  let during: unknown[] = [];
  assert.throws(
    () =>
      store.writeNew((at) => {
        link(store, book, trip, at);
        assert.equal(store.hasTable('subtasks'), true);
        during = found();
        throw new Error('The disk is full');
      }),
    /disk is full/
  );
  assert.deepEqual(during, [1, 2]);
  assert.deepEqual(found(), [1, 2]);
  assert.equal(meta(store.db, 'format'), '1');
  assert.equal(store.hasTable('subtasks'), false);
  store.writeNew((at) => link(store, book, trip, at));
  assert.deepEqual(found(), [10, 2]);
});

test('a subtask goes to the list of its parent, or to the one named', async (t) => {
  const { store, here, other, trip, book, socks, visa } = await aTrip(t);
  assert.equal(store.read('task', book)?.list, here);
  assert.equal(store.read('task', socks)?.list, here);
  assert.equal(store.read('task', visa)?.list, other);
  // Those that were beside it follow it to another list, on every level.
  const third = store.add('list', {
    name: 'Third',
    status: 'active',
    colour: 'RED',
  }).id;
  store.change('task', trip, { list: third });
  for (const id of [trip, book, socks])
    assert.equal(store.read('task', id)?.list, third);
  assert.equal(store.read('task', visa)?.list, other);
});

test('one parent, no circle, and no more than a hundred levels', async (t) => {
  const { store, here, trip, book, pack, socks } = await aTrip(t);
  const put = (id: string, parent: string) =>
    store.writeNew((at) => link(store, id, parent, at));
  assert.throws(() => put(trip, trip), refused('below itself'));
  assert.throws(() => put(trip, socks), refused('below itself'));
  assert.throws(() => put(book, NOWHERE), refused('not there'));
  put(socks, book);
  assert.equal(parentOf(store, socks).parent, book);
  assert.deepEqual(below(store, pack), []);
  put(book, pack);
  assert.throws(() => put(pack, socks), refused('below itself'));

  let last = store.add('task', task(here, 'Level 1')).id;
  const first = last;
  for (let level = 2; level <= MOST_LEVELS; level++)
    last = addSubtask(store, last, one(`Level ${level}`)).id;
  assert.throws(
    () => addSubtask(store, last, one('One more')),
    refused('too many levels')
  );
  // The levels below what moves count as well.
  assert.throws(() => put(first, trip), refused('too many levels'));
  sound(store);
});

test('a parent in the trash takes no subtask', async (t) => {
  const { store, trip, book } = await aTrip(t);
  const plain = store.add('task', task(store.lists()[0]?.id ?? '', 'Plain')).id;
  store.remove('task', trip);
  assert.throws(
    () => addSubtask(store, trip, one('Late')),
    refused('in the trash')
  );
  assert.throws(
    () => store.writeNew((at) => link(store, plain, book, at)),
    refused('in the trash')
  );
});

test('a deleted task takes all below it along, and one Undo brings it back', async (t) => {
  const trip = await aTrip(t);
  const { store } = trip;
  // This one was deleted before, so it is no part of what comes back.
  store.remove('task', trip.book);
  assert.equal(store.remove('task', trip.trip), 3);
  for (const id of [trip.trip, trip.pack, trip.socks, trip.visa])
    assert.equal(isActive(store, id), false);
  sound(store);
  assert.equal(store.bringBack('task', trip.trip), 0);
  assert.deepEqual(below(store, trip.trip), ['Pack', 'Visa']);
  assert.deepEqual(below(store, trip.pack), ['Socks']);
  assert.equal(isActive(store, trip.book), false);
  // Its parent is there, so it takes its old place.
  assert.equal(store.bringBack('task', trip.book), 0);
  assert.deepEqual(below(store, trip.trip), ['Book', 'Pack', 'Visa']);
});

test('a deleted list takes the subtasks in other lists along, and back', async (t) => {
  const { store, other, here, trip, visa } = await aTrip(t);
  assert.equal(store.remove('list', here), 5);
  assert.equal(isActive(store, visa), false);
  sound(store);
  store.remove('list', other);
  assert.equal(store.bringBack('list', here), 0);
  assert.deepEqual(below(store, trip), ['Book', 'Pack', 'Visa']);
  // Its own list is in the trash now, so it goes to one that is in use.
  const list = store.read('task', visa)?.list ?? '';
  assert.equal(store.read('list', list)?.deleted_at, null);
  sound(store);
});

test('a list with only a subtask leaves its parent alone', async (t) => {
  const { store, other, trip, visa } = await aTrip(t);
  assert.equal(store.remove('list', other), 1);
  assert.equal(isActive(store, trip), true);
  assert.deepEqual(below(store, trip), ['Book', 'Pack']);
  assert.equal(store.bringBack('list', other), 0);
  assert.deepEqual(below(store, trip), ['Book', 'Pack', 'Visa']);
  assert.equal(parentOf(store, visa).parent, trip);
});

test('a subtask that comes back alone is a task of its own', async (t) => {
  const { store, trip, pack, socks } = await aTrip(t);
  store.remove('task', trip);
  // What is below it comes along, and stays there.
  assert.equal(store.bringBack('task', pack), 1);
  assert.deepEqual(parentOf(store, pack), {});
  assert.deepEqual(below(store, pack), ['Socks']);
  assert.equal(isActive(store, socks), true);
  sound(store);
  store.bringBack('task', trip);
  assert.deepEqual(below(store, trip), ['Book', 'Visa']);
});

test('emptying the trash leaves no line behind, whichever went first', async (t) => {
  const { store, trip, book, pack } = await aTrip(t);
  const lines = () =>
    store.db.prepare('SELECT count(*) FROM subtasks').pluck().get();
  assert.equal(lines(), 4);
  store.remove('task', book);
  store.emptyTrash();
  assert.equal(lines(), 3);
  assert.equal(isActive(store, trip), true);
  store.remove('task', trip);
  store.emptyTrash();
  assert.equal(lines(), 0);
  assert.equal(store.read('task', pack), null);
  assert.equal(store.used().entries, 0);
  sound(store);
});

test('all below a task are finished with it, and Undo opens only those', async (t) => {
  const { store, clock, trip, book, pack, socks, visa } = await aTrip(t);
  const isDone = (id: string) => store.read('task', id)?.completed !== null;
  store.change('task', book, { completed: 5 });
  store.remove('task', visa);
  assert.equal(openBelow(store, trip), 2);
  clock.now = new Date(clock.now.getTime() + 1000);
  const { at, tasks } = finishAll(store, trip);
  assert.equal(tasks, 3);
  assert.deepEqual([trip, pack, socks, visa].map(isDone), [
    true,
    true,
    true,
    false,
  ]);
  openAgain(store, trip, at);
  assert.deepEqual([trip, book, pack, socks].map(isDone), [
    false,
    true,
    false,
    false,
  ]);
  assert.throws(() => finishAll(store, visa), NotAllowed);
  assert.throws(() => finishAll(store, NOWHERE), NotAllowed);
});

function saved(t: TestContext, text: string): string {
  const path = join(temporary(t), 'export.jsonl');
  writeFileSync(path, text);
  return path;
}

test('an export carries every link, and an import brings each back once', async (t) => {
  const from = await aTrip(t);
  from.store.remove('task', from.book);
  const text = exportText(from.store.db, new Date());
  assert.equal(JSON.parse(text.split('\n', 1)[0] ?? '').version, 10);
  const file = readExport(saved(t, text));
  const { store } = await (await aMac(t)).begin();
  assert.equal(bringsNewKind(store, file), true);
  assert.equal(countImport(store, file, ALL).linked, 4);
  assert.equal(store.hasTable('subtasks'), false);

  const counts = importFile(store, file, ALL, () => {});
  assert.deepEqual(
    [counts.added, counts.trash, counts.linked, counts.loose],
    [5, 1, 4, undefined]
  );
  assert.deepEqual(below(store, from.trip), ['Pack', 'Visa']);
  assert.deepEqual(below(store, from.pack), ['Socks']);
  assert.equal(parentOf(store, from.book).parent, from.trip);
  sound(store);
  assert.equal(bringsNewKind(store, file), false);
  const again = importFile(store, file, ALL, () => {});
  assert.deepEqual(
    [again.added, again.copied, again.linked, again.loose],
    [0, 0, undefined, undefined]
  );
  assert.deepEqual(below(store, from.trip), ['Pack', 'Visa']);
});

test('what was deleted together comes back together after an import too', async (t) => {
  const from = await aTrip(t);
  from.store.remove('task', from.socks);
  from.clock.now = new Date(from.clock.now.getTime() + 1000);
  from.store.remove('task', from.trip);
  const file = readExport(saved(t, exportText(from.store.db, new Date())));
  const { store } = await (await aMac(t)).begin();
  importFile(store, file, ALL, () => {});
  assert.equal(store.bringBack('task', from.trip), 0);
  assert.deepEqual(below(store, from.trip), ['Book', 'Pack', 'Visa']);
  // It had been deleted before, by itself.
  assert.equal(isActive(store, from.socks), false);
  sound(store);
  assert.equal(store.bringBack('task', from.socks), 0);
  assert.deepEqual(below(store, from.pack), ['Socks']);

  // All levels, from the middle too.
  const { store: next } = await (await aMac(t)).begin();
  from.store.bringBack('task', from.trip);
  from.store.bringBack('task', from.socks);
  from.store.remove('task', from.trip);
  const all = readExport(saved(t, exportText(from.store.db, new Date())));
  importFile(next, all, ALL, () => {});
  assert.equal(next.bringBack('task', from.pack), 1);
  assert.deepEqual(below(next, from.pack), ['Socks']);
  assert.equal(isActive(next, from.book), false);
  assert.equal(next.bringBack('task', from.trip), 0);
  assert.deepEqual(below(next, from.trip), ['Book', 'Visa']);
  sound(next);
});

test('a subtask that an import brings back goes below the parent of the file, and is told of once', async (t) => {
  const from = await aTrip(t);
  const text = exportText(from.store.db, new Date());
  const { store } = from;
  // Here the trip is another one by now, and all of it is in the trash.
  store.change('task', from.trip, task(from.here, 'Trip to Hue'));
  store.remove('task', from.trip);
  const file = readExport(saved(t, text));
  const counts = importFile(store, file, ALL, () => {});
  assert.deepEqual(
    [counts.copied, counts.broughtBack, counts.linked, counts.loose],
    [1, 4, 3, undefined]
  );
  const copy = parentOf(store, from.book).parent ?? '';
  assert.equal(store.read('task', copy)?.name, 'Trip');
  assert.deepEqual(below(store, copy), ['Book', 'Pack', 'Visa']);
  assert.deepEqual(below(store, from.pack), ['Socks']);
  sound(store);
});

test('a task that is here keeps its parent, and the difference is told', async (t) => {
  const from = await aTrip(t);
  const text = exportText(from.store.db, new Date());
  const { store } = from;
  store.writeNew((at) => link(store, from.socks, from.book, at));
  const counts = importFile(store, readExport(saved(t, text)), ALL, () => {});
  assert.deepEqual([counts.linked, counts.loose], [undefined, 1]);
  assert.equal(parentOf(store, from.socks).parent, from.book);
});

test('a link that can’t be is left out and counted, and its task comes in', async (t) => {
  const from = await aTrip(t);
  const lines = exportText(from.store.db, new Date()).trimEnd().split('\n');
  const altered = (change: (rows: string[]) => string[]) => {
    const rows = change(lines.slice(1));
    const head = { ...JSON.parse(lines[0] ?? ''), lines: rows.length };
    return saved(t, `${[JSON.stringify(head), ...rows].join('\n')}\n`);
  };
  const subtask = (id: string, parent: string) =>
    JSON.stringify({ subtask: { task: id, parent, position: 0 } });
  const bring = async (path: string) => {
    const { store } = await (await aMac(t)).begin();
    const counts = importFile(store, readExport(path), ALL, () => {});
    sound(store);
    return { store, counts };
  };
  // The parent is not in the file.
  const missing = await bring(
    altered((rows) => rows.filter((row) => !row.includes('"name":"Trip"')))
  );
  assert.deepEqual(
    [missing.counts.added, missing.counts.linked, missing.counts.loose],
    [4, 1, 3]
  );
  // A circle of two, made by hand.
  const circle = await bring(
    altered((rows) => [...rows, subtask(from.trip, from.socks)])
  );
  assert.equal(circle.counts.added, 5);
  assert.equal(circle.counts.loose, 1);
  // Two parents, itself, no ID, or a file that hides them: all are refused.
  for (const bad of [
    subtask(from.book, from.pack),
    subtask(from.trip, from.trip),
    subtask('x', from.trip),
  ])
    assert.throws(
      () => readExport(altered((rows) => [...rows, bad])),
      (error) => error instanceof BadFile && error.why === 'damaged'
    );
  const older = saved(
    t,
    `${[JSON.stringify({ ...JSON.parse(lines[0] ?? ''), version: 9 }), ...lines.slice(1)].join('\n')}\n`
  );
  assert.throws(
    () => readExport(older),
    (error) => error instanceof BadFile && error.why === 'damaged'
  );
});

test('who imports subtasks is told what older versions can’t do', () => {
  const counts = {
    ...{ added: 0, trash: 0, here: 5, copied: 0 },
    ...{ broughtBack: 0, moved: 0, inTrash: 0 },
  };
  const file = { name: 'a.jsonl', made: null, leftOut: 0, links: [{}] };
  for (const language of ['en', 'vi'] as const) {
    const t = messageText(language);
    const said = { t, language } as Parameters<typeof importCheck>[2];
    const shown = importCheck(file, { ...counts, linked: 2 }, said, false);
    assert.ok(shown.includes(t.importNoOlder));
    assert.ok(shown.includes(t.importTitle));
    const loose = importCheck(file, { ...counts, loose: 2 }, said, false);
    assert.ok(loose.includes(t.importLoose(2)));
    assert.equal(loose.includes(t.importNoOlder), false);
    assert.ok(loose.includes(t.importNothing));
  }
});

test('the page adds, reads, finishes and brings back subtasks', async (t) => {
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
  const call = createCalls(thisMac, {} as never, () => (time += 1000));
  const ask = async (name: string, value: object) => {
    const answer = await call(name, value);
    assert.ok(answer.ok, `${name}: ${JSON.stringify(answer)}`);
    return answer.value as any;
  };
  const add = (name: string, parent?: string, id?: string) =>
    ask('add', {
      kind: 'task',
      fields: { ...one(name), list: null },
      ...(parent && { parent }),
      ...(id && { id }),
    });
  assert.deepEqual(await ask('subtasks', { of: [NOWHERE] }), []);
  assert.equal(await ask('hasSubtasks', {}), false);
  const trip = await add('Trip');
  assert.equal('isFirst' in trip, false);
  assert.equal(await ask('hasSubtasks', {}), false);
  assert.equal('subtasks' in (await ask('tasks', { show: 'open' }))[0], false);
  const id = '3f2b8c1e-5a44-4f6d-9b7a-0c1d2e3f4a5b';
  assert.equal((await add('Book', trip.id, id)).isFirst, true);
  assert.equal(await ask('hasSubtasks', {}), true);
  // Asked again after a lost answer, it adds nothing.
  assert.equal((await add('Book', trip.id, id)).id, id);
  assert.equal((await add('Pack', trip.id)).isFirst, false);
  await ask('done', { id, done: true });

  const rows = await ask('tasks', { show: 'open' });
  const of = (name: string) =>
    rows.find((row: { name: string }) => row.name === name);
  assert.partialDeepStrictEqual(of('Trip'), {
    parent: null,
    subtasks: 2,
    subtasksDone: 1,
  });
  assert.partialDeepStrictEqual(of('Pack'), {
    parent: trip.id,
    parentName: 'Trip',
    subtasks: 0,
  });
  const children = await ask('subtasks', { of: [trip.id] });
  assert.deepEqual(
    children.map((row: any) => [row.name, row.parent, row.completed !== null]),
    [
      ['Book', trip.id, true],
      ['Pack', trip.id, false],
    ]
  );
  assert.equal((await ask('read', { kind: 'task', id })).parentName, 'Trip');
  assert.equal(await ask('openBelow', { id: trip.id }), 1);
  const { at, tasks } = await ask('finishAll', { id: trip.id });
  assert.equal(tasks, 2);
  await ask('openAgain', { id: trip.id, at });
  assert.equal(await ask('openBelow', { id: trip.id }), 1);
  assert.equal(await ask('remove', { kind: 'task', id: trip.id }), 2);
  assert.equal(await ask('bringBack', { kind: 'task', id }), 1);
  assert.equal(await ask('bringBack', { kind: 'task', id: trip.id }), null);

  const no = async (name: string, value: object) =>
    assert.equal((await call(name, value)).ok, false, name);
  const fields = { ...one('x'), list: null };
  await no('add', { kind: 'event', fields, parent: trip.id });
  await no('add', { kind: 'task', fields, parent: 'x' });
  await no('add', { kind: 'task', fields, parent: NOWHERE });
  await no('subtasks', { of: 'x' });
  await no('subtasks', { of: ['x'] });
  await no('subtasks', { of: Array.from({ length: 501 }, () => trip.id) });
  await no('openAgain', { id: trip.id, at: 'x' });
});
