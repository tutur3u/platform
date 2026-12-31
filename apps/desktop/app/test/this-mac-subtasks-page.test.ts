import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import type { ListedTask, ListRow, TaskRow } from '../src/page/api.ts';
import {
  byParent,
  onTop,
  Subtasks,
  tick,
  waitingBelow,
} from '../src/page/subtasks.ts';
import { pickTask, placeTask } from '../src/page/picktask.ts';
import { taskRow } from '../src/page/taskrow.ts';
import { AddTask, Tasks } from '../src/page/tasks.ts';
import { Undo } from '../src/page/undo.ts';
import { app, type FakeElement, page, put } from './fake-page.ts';

const { t } = page;
const row = (id: string, more: Partial<ListedTask> = {}) =>
  ({
    ...{ id, name: id, list: 'todo', priority: null, start: null, end: null },
    ...{ completed: null, position: 0, created_at: 1, changed_at: 1 },
    ...{ deleted_at: null, parent: null, subtasks: 0, subtasksDone: 0 },
    ...more,
  }) as ListedTask;
const lists = [
  { id: 'todo', name: 'To do', status: 'not_started', colour: 'GRAY', open: 1 },
] as ListRow[];
const say = (value: unknown) => ({ ok: true as const, value });
const asked = (name: string) =>
  app.asked.filter((one) => one.name === name).map(({ value }) => value);
const names = (root: FakeElement) =>
  root
    .all()
    .filter(({ attributes }) => attributes.get('class') === 'name')
    .map(({ textContent }) => textContent);
function fresh(test: TestContext) {
  app.asked.length = 0;
  app.answers = { lists: say(lists), counts: say({ open: 1, done: 0 }) };
  test.after(() => {
    app.answers = {};
    app.answer = say(null);
  });
}
const soon = () => wait(5);

test('a subtask waits below its parent, and is never shown twice or not at all', () => {
  const trip = row('trip', { subtasks: 2 });
  const pack = row('pack', { parent: 'trip', subtasks: 1 });
  const socks = row('socks', { parent: 'pack' });
  const alone = row('alone', { parent: 'finished' });
  const rows = [trip, pack, socks, alone];
  const ids = (some: ListedTask[]) => some.map(({ id }) => id);
  assert.deepEqual(ids(onTop(rows, new Map())), ['trip', 'alone']);
  const waiting = waitingBelow('trip', byParent(rows));
  assert.deepEqual(ids(waiting), ['pack', 'socks']);
  // Its own parent is done, so it is not in the list of what is open. Unfolded,
  // it stands there; folded, it stands by itself.
  const gone = row('gone', { parent: 'trip', subtasks: 1, completed: 5 });
  const under = row('under', { parent: 'gone' });
  const some = [trip, under];
  assert.deepEqual(ids(onTop(some, new Map([['trip', [gone]]]))), [
    'trip',
    'under',
  ]);
  const unfolded = new Map([
    ['trip', [gone]],
    ['gone', [under]],
  ]);
  assert.deepEqual(ids(onTop(some, unfolded)), ['trip']);
  assert.deepEqual(ids(onTop(some, new Map([['gone', [under]]]))), [
    'trip',
    'under',
  ]);
  // The app sends only so many at once. What is cut off is not lost from view.
  assert.deepEqual(ids(onTop(rows, new Map([['trip', []]]))), [
    'trip',
    'pack',
    'alone',
  ]);
});

test('drawing a list goes through its tasks once, not once for each', async (test) => {
  fresh(test);
  app.answers.tasks = say(
    Array.from({ length: 50 }, (_, i) => row(`Task ${i}`))
  );
  const tasks = new Tasks(page, new Undo(t));
  const root = put(tasks.parts()[1]!);
  const group = test.mock.method(Map, 'groupBy');
  await tasks.refresh();
  assert.equal(names(root).length, 50);
  assert.equal(group.mock.callCount(), 1);
});

test('the list folds and unfolds subtasks, with the mouse and the keyboard', async (test) => {
  fresh(test);
  const trip = row('Trip', { subtasks: 2, subtasksDone: 1 });
  const pack = row('Pack', { parent: 'Trip' });
  const book = row('Book', { parent: 'Trip', completed: 5 });
  app.answers.tasks = say([trip, pack]);
  app.answers.subtasks = say([book, pack]);
  const tasks = new Tasks(page, new Undo(t));
  const root = put(tasks.parts()[1]!);
  await tasks.refresh();
  assert.deepEqual(names(root), ['Trip']);
  assert.deepEqual(asked('subtasks'), []);
  const fold = () => root.find('data-key', 'fold-Trip');
  assert.equal(fold().getAttribute('aria-expanded'), 'false');
  assert.equal(fold().getAttribute('aria-label'), 'Subtasks of “Trip”: 1 of 2');
  fold().click();
  await soon();
  assert.deepEqual(names(root), ['Trip', 'Book', 'Pack']);
  assert.deepEqual(asked('subtasks'), [{ of: ['Trip'] }]);
  assert.equal(fold().getAttribute('aria-expanded'), 'true');
  const press = async (key: string) => {
    root
      .find('data-key', 'Trip')
      .dispatchEvent(Object.assign(new Event('keydown'), { key }));
    await soon();
    return names(root).length;
  };
  assert.equal(await press('ArrowRight'), 3);
  assert.equal(await press('ArrowLeft'), 1);
  assert.equal(await press('ArrowLeft'), 1);
  assert.equal(await press('ArrowRight'), 3);
});

test('a late subtask is never hidden below a task without a date', async (test) => {
  fresh(test);
  app.answers.tasks = say([
    row('Trip', { subtasks: 1 }),
    row('Visa', { parent: 'Trip', end: Date.now() - 3 * 86_400_000 }),
  ]);
  const tasks = new Tasks(page, new Undo(t));
  const root = put(tasks.parts()[1]!);
  await tasks.refresh();
  const heads = root.all().filter(({ tag }) => tag === 'h2');
  assert.deepEqual(
    heads.map(({ textContent }) => textContent),
    [t.late]
  );
  assert.equal(
    root.find('data-key', 'fold-Trip').getAttribute('aria-label'),
    'Subtasks of “Trip”: 0 of 1, 1 late'
  );
});

test('an open task adds a subtask, and says once what older versions can’t do', async (test) => {
  fresh(test);
  let changed = 0;
  const said: string[] = [];
  app.answers.subtasks = say([]);
  const parts = new Subtasks({
    page,
    task: row('Trip') as TaskRow,
    lists,
    changed: () => changed++,
    open() {},
    tick() {},
    say: (text) => void said.push(text),
    place: async () => {},
  });
  const root = put(parts.root);
  const field = root.find('aria-label', t.addSubtask);
  const enter = () =>
    field.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Enter' }));
  app.answers.add = say({ id: 'Book', isFirst: true });
  field.write('Book');
  // A second Enter before the answer adds nothing more.
  enter();
  enter();
  await soon();
  assert.deepEqual(
    asked('add').map(({ kind, parent, fields }) => [
      kind,
      parent,
      (fields as { name: string }).name,
    ]),
    [['task', 'Trip', 'Book']]
  );
  assert.equal(field.value, '');
  assert.equal(changed, 1);
  const says = () =>
    root
      .all()
      .some((one) => one.textContent === t.noOlder && !one.parent?.hidden);
  assert.equal(says(), true);
  app.answers.add = say({ id: 'Pack', isFirst: false });
  field.write('Pack');
  enter();
  await soon();
  assert.equal(says(), false);

  // What could not be saved stays, and only who saw that may leave.
  app.answers.add = { ok: false, why: 'disk-full' };
  field.write('Visa');
  assert.equal(await parts.leave(), false);
  assert.equal(field.value, 'Visa');
  assert.equal(await parts.leave(), true);
  field.write('x'.repeat(1025));
  assert.equal(await parts.leave(), false);
  // The same once more has the same ID, so it can't be added twice.
  field.write('Visas');
  await parts.save();
  app.answers.add = say({ id: 'Visas', isFirst: false });
  await parts.save();
  field.write('Visas');
  await parts.save();
  const sent = asked('add').map(({ id }) => id as string);
  const which = sent.map((id) => sent.indexOf(id));
  assert.deepEqual(which, [0, 1, 2, 2, 4, 4, 6]);
  assert.match(sent[0] ?? '', /^[0-9a-f]{8}-[0-9a-f]{4}-4/);

  // Who leaves with the first one still in the field is told as well.
  assert.deepEqual(said, []);
  assert.equal(await parts.leave(), true);
  app.answers.add = say({ id: 'Map', isFirst: true });
  field.write('Map');
  assert.equal(await parts.leave(), true);
  assert.equal(await parts.leave(), true);
  assert.deepEqual(said, [t.noOlder]);
});

test('who puts a task or a list back is told what lost its parent', async (test) => {
  fresh(test);
  const told = async (kind: string, value: number | null) => {
    app.answers.trash = say([
      { ...{ kind, id: 'gone', name: 'Trip' }, deleted_at: Date.now() },
    ]);
    app.answers.bringBack = say(value);
    const undo = new Undo(t);
    // Tasks makes a place of its own; each place shows the same.
    const place = put(undo.place('home'));
    const tasks = new Tasks(page, undo);
    const root = put(tasks.parts()[1]!);
    await tasks.show('trash');
    root.find('data-key', 'gone').click();
    await soon();
    const says = place.all().map(({ textContent }) => textContent);
    return place.hidden ? null : says.find((text) => text !== '');
  };
  assert.equal(await told('task', 1), t.backAlone('Trip'));
  assert.equal(await told('list', 2), t.listBackAlone('Trip', 2));
  assert.equal(await told('list', null), null);
  assert.equal(await told('doc', 1), null);
});

test('finishing a task with open subtasks asks what becomes of them', async (test) => {
  const trip = row('Trip', { subtasks: 3, subtasksDone: 1 });
  const press = async (text: string | null, open = 2) => {
    fresh(test);
    app.answers.openBelow = say(open);
    app.answers.finishAll = say({ at: 77, tasks: 3 });
    const undo = new Undo(t);
    const place = put(undo.place('tasks'));
    let drawn = 0;
    const done = tick(page, undo, trip, true, async () => void drawn++);
    await soon();
    const body = place.parent as FakeElement;
    const dialog = body.querySelector('dialog');
    if (open > 0) {
      assert.ok(dialog);
      if (text === null) dialog.dispatchEvent(new Event('close'));
      else
        dialog
          .all()
          .find((one) => one.tag === 'button' && one.textContent === text)
          ?.click();
    } else assert.equal(dialog, null);
    await done;
    assert.equal(body.querySelector('dialog'), null);
    assert.equal(drawn, 1);
    return place;
  };
  for (const nothing of [t.cancel, null]) {
    await press(nothing);
    assert.deepEqual([asked('done'), asked('finishAll')], [[], []]);
  }
  await press(t.finishOne);
  assert.deepEqual(asked('done'), [{ id: 'Trip', done: true }]);
  assert.deepEqual(asked('finishAll'), []);
  await press('', 0);
  assert.deepEqual(asked('done'), [{ id: 'Trip', done: true }]);
  const place = await press(t.finishAll);
  assert.deepEqual([asked('done'), asked('finishAll')], [[], [{ id: 'Trip' }]]);
  place
    .all()
    .find((one) => one.textContent === t.undo)
    ?.click();
  await soon();
  assert.deepEqual(asked('openAgain'), [{ id: 'Trip', at: 77 }]);
});

const press = (one: FakeElement | null | undefined, key: string) =>
  one?.dispatchEvent(
    Object.assign(new Event('keydown', { cancelable: true }), { key })
  );
const theDialog = () =>
  (document.body as unknown as FakeElement).querySelector('dialog');
const buttonNamed = (root: FakeElement | null, text: string) =>
  root?.all().find((one) => one.tag === 'button' && one.textContent === text);

test('a task is picked with the keyboard, the mouse, or not at all', async (test) => {
  fresh(test);
  put(document.createElement('div'));
  const [trip, move] = [row('Trip'), row('Move', { parentName: 'Plans' })];
  app.answers.tasksFor = say([trip, move]);
  const open = async () => {
    const picked = pickTask(page, 'Which?', 'Pack', 'parent');
    await soon();
    const dialog = theDialog();
    assert.ok(dialog);
    return { picked, dialog, field: dialog.find('placeholder', t.findTask) };
  };
  const first = await open();
  assert.deepEqual(asked('tasksFor'), [
    { id: 'Pack', as: 'parent', typed: '' },
  ]);
  const texts = first.dialog.all().map(({ textContent }) => textContent);
  assert.ok(texts.includes(t.partOf('Plans')));
  press(first.field, 'Enter');
  assert.equal(await first.picked, trip);
  assert.equal(theDialog(), null);

  const second = await open();
  second.dialog.find('data-key', 'Move').click();
  assert.equal(await second.picked, move);

  // Enter comes before the rows for this text do.
  const third = await open();
  app.answers.tasksFor = say([move]);
  third.field.value = 'mov';
  press(third.field, 'Enter');
  assert.equal(await third.picked, move);
  assert.equal(asked('tasksFor').at(-1)?.typed, 'mov');

  app.answers.tasksFor = say([]);
  const none = await open();
  press(none.field, 'Enter');
  await soon();
  assert.ok(
    none.dialog.all().some((one) => one.textContent === t.noTaskMatches)
  );
  none.dialog.dispatchEvent(new Event('close'));
  assert.equal(await none.picked, null);
  const cancelled = await open();
  buttonNamed(cancelled.dialog, t.cancel)?.click();
  assert.equal(await cancelled.picked, null);
});

test('the arrows go through the tasks to pick from', async (test) => {
  fresh(test);
  put(document.createElement('div'));
  app.answers.tasksFor = say([row('Trip'), row('Move')]);
  const picked = pickTask(page, 'Which?', null, 'parent');
  await soon();
  const dialog = theDialog()!;
  const field = dialog.find('placeholder', t.findTask);
  const [trip, move] = ['Trip', 'Move'].map((id) =>
    dialog.find('data-key', id)
  );
  const went: string[] = [];
  for (const [name, one] of Object.entries({ field, trip: trip!, move: move! }))
    test.mock.method(one, 'focus', () => went.push(name));
  press(field, 'ArrowUp');
  press(field, 'ArrowDown');
  press(trip, 'ArrowDown');
  press(move, 'ArrowDown');
  press(move, 'ArrowUp');
  press(trip, 'ArrowUp');
  assert.deepEqual(went, ['trip', 'move', 'trip', 'field']);
  dialog.dispatchEvent(new Event('close'));
  assert.equal(await picked, null);
});

test('moving a task says so, and Undo puts it back where it was', async (test) => {
  const move = async (value: object | null, parent: ListedTask | null) => {
    fresh(test);
    app.answers.putBelow = value ? say(value) : { ok: false, why: 'disk-full' };
    const undo = new Undo(t);
    const place = put(undo.place('tasks'));
    let drawn = 0;
    await placeTask(page, undo, row('Pack'), parent, async () => void drawn++);
    assert.equal(drawn, 1);
    return place;
  };
  const says = (place: FakeElement, text: string) =>
    place.all().some(({ textContent }) => textContent === text);
  const before = { parent: 'Move', position: 3 };
  const moved = await move({ before, isFirst: false }, row('Trip'));
  assert.ok(says(moved, t.nowPartOf('Pack', 'Trip')));
  buttonNamed(moved, t.undo)?.click();
  await soon();
  assert.deepEqual(asked('putBelow'), [
    { id: 'Pack', parent: 'Trip' },
    { id: 'Pack', parent: 'Move', position: 3 },
  ]);
  const first = await move({ before: null, isFirst: true }, row('Trip'));
  assert.ok(says(first, `${t.nowPartOf('Pack', 'Trip')} ${t.noOlder}`));
  app.answers.putBelow = { ok: false, why: 'not-allowed' };
  buttonNamed(first, t.undo)?.click();
  await soon();
  assert.deepEqual(asked('putBelow').at(-1), { id: 'Pack', parent: null });
  assert.ok(says(first, t.notUndone('Pack')));
  const own = await move({ before, isFirst: false }, null);
  assert.ok(says(own, t.nowItsOwn('Pack')));
  const refused = await move(null, null);
  assert.equal(says(refused, t.nowItsOwn('Pack')), false);
  assert.equal(refused.hidden, false);
});

test('an open task moves, stands alone again, and takes one that is there', async (test) => {
  fresh(test);
  const placed: (string | null)[][] = [];
  const task = row('Pack', { parent: 'Trip', parentName: 'Trip' }) as TaskRow;
  app.answers.subtasks = say([]);
  app.answers.read = say(task);
  const parts = new Subtasks({
    ...{ page, task, lists },
    ...{ changed() {}, open() {}, tick() {}, say() {} },
    place: async (one, parent) =>
      void placed.push([one.name, parent?.name ?? null]),
  });
  const root = put(parts.root);
  await soon();
  assert.ok(buttonNamed(root, t.partOf('Trip')));
  app.answers.tasksFor = say([row('Move')]);
  const pick = async (text: string) => {
    buttonNamed(root, text)?.click();
    await soon();
    theDialog()?.find('data-key', 'Move').click();
    await soon();
  };
  await pick(t.putBelow);
  await pick(t.addExisting);
  buttonNamed(root, t.makeOwn)?.click();
  assert.deepEqual(placed, [
    ['Pack', 'Move'],
    ['Move', 'Pack'],
    ['Pack', null],
  ]);
  assert.deepEqual(
    asked('tasksFor').map(({ as }) => as),
    ['parent', 'child']
  );
  // Elsewhere it became a task of its own.
  app.answers.read = say(row('Pack'));
  await parts.refresh();
  assert.equal(buttonNamed(root, t.partOf('Trip')), undefined);
  assert.equal(buttonNamed(root, t.makeOwn), undefined);
  assert.ok(buttonNamed(root, t.putBelow));
});

test('a new task goes below the one that was picked for it, and beside it', async (test) => {
  fresh(test);
  const add = new AddTask(page, () => {});
  const root = put(add.root);
  add.update([...lists, { ...lists[0]!, id: 'home', name: 'Home' }], null);
  const field = root.find('aria-label', t.addTask);
  const pick = async () => {
    field.write('Socks');
    buttonNamed(root, t.partOfOther)?.click();
    await soon();
    theDialog()?.find('data-key', 'Trip').click();
    await soon();
  };
  app.answers.tasksFor = say([row('Trip', { list: 'home' })]);
  app.answers.add = say({ id: 'Socks', isFirst: true });
  await pick();
  assert.ok(buttonNamed(root, t.partOf('Trip')));
  field.value = '';
  assert.equal(add.canUpdate(), false);
  field.value = 'Socks';
  assert.equal(await add.add(), true);
  const sent = asked('add')[0] as { parent?: string; fields: { list: string } };
  assert.deepEqual([sent.parent, sent.fields.list], ['Trip', 'home']);
  assert.ok(root.all().some((one) => one.textContent === t.noOlder));
  assert.equal(add.canUpdate(), true);
  // The next one is a task of its own again, also after a change of mind.
  app.answers.add = say({ id: 'Rice' });
  await pick();
  root.find('aria-label', t.makeOwn).click();
  await add.add();
  assert.equal('parent' in (asked('add')[1] ?? {}), false);
  assert.equal(
    root.all().some((one) => one.textContent === t.noOlder),
    false
  );
});

test('a line says what its task is part of, and how far its subtasks are', () => {
  const task = row('Pack', {
    parentName: 'Trip',
    subtasks: 5,
    subtasksDone: 2,
  });
  const texts = (showsParent?: boolean) =>
    put(taskRow(task, page, { lists, showsParent, open() {}, tick() {} }))
      .all()
      .map(({ textContent }) => textContent);
  assert.ok(texts().includes(t.partOf('Trip')));
  assert.ok(texts().includes('2 of 5'));
  assert.equal(texts(false).includes(t.partOf('Trip')), false);
});
