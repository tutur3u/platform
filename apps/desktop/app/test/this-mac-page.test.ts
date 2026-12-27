import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import { LONGEST } from '../src/main/this-mac/fields.ts';
import type { EventRow, ListRow, TaskRow } from '../src/page/api.ts';
import { Calendar } from '../src/page/calendar.ts';
import { dueAt } from '../src/page/dates.ts';
import { eventPanel, newDraft, taskPanel } from '../src/page/panel.ts';
import { MOST } from '../src/page/room.ts';
import { AddTask, Tasks } from '../src/page/tasks.ts';
import { Undo } from '../src/page/undo.ts';
import { app, page, put } from './fake-page.ts';

const kept = { created_at: 1, changed_at: 1, deleted_at: null };
const rice = {
  ...kept,
  id: 'rice',
  name: 'Rice',
  description: '',
  list: null,
  priority: null,
  start: null,
  end: null,
  completed: null,
  position: 1,
} as unknown as TaskRow;
const host = {
  page,
  saved() {},
  close() {},
  deleted() {},
  drafted() {},
  cancelled() {},
  added() {},
};
/** The fields of each change that the page asked for since the last look. */
const changes = () =>
  app.asked
    .splice(0)
    .filter(({ name }) => name === 'change')
    .map(({ value }) => value.fields);

test('Tasks keeps its name and actions outside the scrolling list', () => {
  let opened = false;
  const tasks = new Tasks(
    {
      ...page,
      showTrash() {
        opened = true;
      },
    },
    new Undo(page.t)
  );
  const header = tasks.parts()[0]!;
  const top = put(header);
  assert.equal(top.querySelector('h1')?.textContent, page.t.tasks);
  assert.ok(top.find('aria-label', page.t.addTask));
  top.find('aria-label', page.t.trash).dispatchEvent(new Event('click'));
  assert.equal(opened, true);
  assert.equal(tasks.parts()[0], header);
});

test('an entry that closes tries again to save what failed before', async () => {
  const at = new Date(2026, 11, 30, 9);
  const dentist = { ...kept, ...newDraft(at), id: 'dentist' };
  for (const panel of [
    taskPanel(host, { ...rice }, []),
    eventPanel(host, dentist as unknown as EventRow, dentist),
  ]) {
    const root = put(panel.root);
    app.answer = { ok: false, why: 'disk-full' };
    root.find('id', 'text').write('Two kilos');
    // Nobody has seen yet that it failed, so the entry stays open.
    assert.equal(await panel.leave(), false);
    changes();
    app.answer = { ok: true, value: null };
    assert.equal(await panel.leave(), true);
    assert.deepEqual(changes(), [{ description: 'Two kilos' }]);

    app.answer = { ok: false, why: 'disk-full' };
    root.find('id', 'text').write('Three kilos');
    await tick();
    changes();
    // The message was there before, so the person may go.
    assert.equal(await panel.leave(), true);
    assert.deepEqual(changes(), [{ description: 'Three kilos' }]);
  }
});

const visit = () => ({
  ...kept,
  ...newDraft(new Date(2026, 11, 30, 9)),
  id: 'dentist',
});
const longer = (most: number) => 'x'.repeat(most + 1);

test('no field cuts a text, and each knows how much the store takes', () => {
  for (const [name, most] of Object.entries(MOST))
    assert.equal(most, LONGEST[name as keyof typeof LONGEST], name);
  const event = visit();
  for (const { root } of [
    taskPanel(host, { ...rice }, []),
    eventPanel(host, event as unknown as EventRow, event),
    eventPanel(host, null, event),
    new AddTask(page, () => {}),
  ])
    for (const one of put(root).all())
      assert.equal(one.attributes.has('maxlength'), false);
});

test('a text that is too long stays whole, and is saved once it fits', async () => {
  const event = visit();
  const task = () => taskPanel(host, { ...rice }, []);
  const old = () => eventPanel(host, event as unknown as EventRow, event);
  for (const [open, id, name, most] of [
    [task, 'title', 'name', MOST.taskName],
    [task, 'text', 'description', MOST.taskDescription],
    [old, 'title', 'title', MOST.eventTitle],
    [old, 'where', 'location', MOST.location],
    [old, 'text', 'description', MOST.eventDescription],
  ] as const) {
    const panel = open();
    const root = put(panel.root);
    const field = root.find('id', id);
    const says = () => root.all().map(({ textContent }) => textContent);
    const message = page.t.tooLongText(1);
    app.answer = { ok: true, value: null };
    changes();
    field.write(longer(most));
    // However often somebody tries to go: only the person can give it up.
    for (let round = 0; round < 3; round += 1)
      assert.equal(await panel.leave(), false, name);
    assert.equal(await panel.save(), false);
    assert.deepEqual(changes(), []);
    assert.equal(field.value, longer(most));
    assert.ok(says().includes(message));
    assert.ok(says().includes(page.t.notSaved));

    field.write('x'.repeat(most));
    assert.equal(await panel.leave(), true);
    assert.deepEqual(changes().at(-1), { [name]: 'x'.repeat(most) });
    assert.ok(says().includes(page.t.saved));
  }
});

test('beside a text that is too long, the other fields are saved', async () => {
  const panel = taskPanel(host, { ...rice }, []);
  const root = put(panel.root);
  app.answer = { ok: true, value: null };
  changes();
  root.find('id', 'text').write(longer(MOST.taskDescription));
  root.find('id', 'title').write('Brown rice');
  assert.equal(await panel.save(), false);
  assert.deepEqual(changes(), [{ name: 'Brown rice' }]);
  // An empty name is no name, and the long one must not go out in its place.
  const title = root.find('id', 'title');
  title.write(longer(MOST.taskName));
  title.value = '';
  title.dispatchEvent(new Event('input'));
  await panel.save();
  assert.deepEqual(changes(), []);
});

test('who saw that saving failed may leave, but not from a text that is too long', async () => {
  const panel = taskPanel(host, { ...rice }, []);
  const root = put(panel.root);
  app.answer = { ok: false, why: 'disk-full' };
  root.find('id', 'title').write('Brown rice');
  assert.equal(await panel.save(), false);
  const text = root.find('id', 'text');
  text.write(longer(MOST.taskDescription));
  assert.equal(await panel.leave(), false);
  assert.equal(await panel.leave(), false);
  assert.equal(text.value, longer(MOST.taskDescription));
  // Shortened, it is like any other text that could not be saved.
  text.write('One kilo');
  assert.equal(await panel.leave(), true);
  app.answer = { ok: true, value: null };
  assert.equal(await panel.save(), true);
});

test('who gives up a text that is too long gets the saved one back', async () => {
  const panel = taskPanel(host, { ...rice, description: 'One kilo' }, []);
  const root = put(panel.root);
  const text = root.find('id', 'text');
  const discard = async () => {
    const buttons = root
      .all()
      .filter(({ textContent }) => textContent === page.t.discard);
    // The one of the title comes first.
    buttons[1]?.dispatchEvent(new Event('click'));
    await tick();
  };
  app.answer = { ok: true, value: null };
  text.write(longer(MOST.taskDescription));
  await discard();
  assert.equal(text.value, 'One kilo');
  text.write('Two kilos');
  assert.equal(await panel.save(), true);
  changes();
  text.write(longer(MOST.taskDescription));
  await discard();
  assert.equal(text.value, 'Two kilos');
  assert.equal(await panel.leave(), true);
  assert.deepEqual(changes(), []);
});

test('a new event or task with a text that is too long is not sent', async () => {
  const added = () => app.asked.splice(0).filter(({ name }) => name === 'add');
  const panel = eventPanel(host, null, newDraft(new Date(2026, 11, 30, 9)));
  const text = put(panel.root).find('id', 'text');
  app.answer = { ok: true, value: { id: 'new' } };
  added();
  text.write(longer(MOST.eventDescription));
  assert.equal(await panel.leave(), false);
  assert.equal(await panel.leave(), false);
  assert.deepEqual(added(), []);
  assert.equal(text.value, longer(MOST.eventDescription));
  text.write('Bring the card');
  assert.equal(await panel.leave(), true);
  assert.equal(added().length, 1);

  const add = new AddTask(page, () => {});
  const root = put(add.root);
  const name = root.find('aria-label', page.t.addTask);
  name.write(longer(MOST.taskName));
  const [, message] = root.children;
  assert.equal(message?.hidden, false);
  assert.equal(await add.add(), false);
  assert.deepEqual(added(), []);
  assert.equal(name.value, longer(MOST.taskName));
  name.write('Rice');
  assert.equal(message?.hidden, true);
  assert.equal(await add.add(), true);
  assert.equal(added().length, 1);
});

test('a list name that is too long stays until it fits or is given up', async (t) => {
  const row = (id: string, name: string) => ({
    id,
    name,
    status: 'not_started',
    colour: 'BLUE',
    open: 0,
  });
  app.answers = {
    lists: { ok: true, value: [row('home', 'Home'), row('work', 'Work')] },
    counts: { ok: true, value: { open: 0, done: 0 } },
    tasks: { ok: true, value: [] },
    change: { ok: true, value: { id: 'home' } },
  };
  t.after(() => {
    app.answers = {};
  });
  const tasks = new Tasks(page, new Undo(page.t));
  const root = put(tasks.parts()[1] as HTMLElement);
  const press = async (name: string, value: string) => {
    root.find(name, value).dispatchEvent(new Event('click'));
    await tick();
  };
  const field = () => root.find('aria-label', page.t.listName);
  const isThere = () =>
    root
      .all()
      .some((one) => one.attributes.get('aria-label') === page.t.listName);

  // The name of a list, and one for a new list.
  for (const [at, other] of [
    ['home', 'work'],
    ['new', 'home'],
  ] as const) {
    await tasks.show(at);
    if (at === 'home') await press('data-key', 'rename');
    changes();
    field().write(longer(MOST.listName));
    await tasks.show(other);
    tasks.done({ is: 'open', id: other });
    tasks.done({ is: 'menu', id: other, action: 'rename' });
    await tick();
    assert.equal(field().value, longer(MOST.listName));
    assert.equal(app.lists.at(-1)?.selected, at);
    // Closing the window asks first.
    assert.equal(await tasks.save(), false);
    assert.deepEqual(changes(), []);

    const discard = root
      .all()
      .find(({ textContent }) => textContent === page.t.discard);
    assert.ok(discard?.isConnected);
    // The press begins, and the field is left: the button has to stay there.
    const { parent } = discard;
    let moves = 0;
    const message = parent?.parent;
    assert.ok(message);
    message.remove = () => {
      moves += 1;
    };
    field().dispatchEvent(new Event('blur'));
    await tick();
    assert.equal(moves, 0);
    Reflect.deleteProperty(message, 'remove');
    discard.dispatchEvent(new Event('click'));
    await tick();
    assert.equal(isThere(), false);
    assert.equal(await tasks.save(), true);
    assert.deepEqual(changes(), []);
  }

  await tasks.show('home');
  await press('data-key', 'rename');
  field().write('x'.repeat(MOST.listName));
  await tick();
  assert.deepEqual(changes(), [{ name: 'x'.repeat(MOST.listName) }]);
  assert.equal(isThere(), false);
});

test('unattended checks leave detached planner drafts untouched', () => {
  const tasks = new Tasks(page, new Undo(page.t));
  const root = put(tasks.parts()[1]!);
  const name = root.find('aria-label', page.t.addTask);
  assert.equal(tasks.canUpdate(), true);
  name.write('Still typing');
  root.remove();
  const count = app.asked.length;
  assert.equal(tasks.canUpdate(), false);
  assert.equal(tasks.canUpdate(), false);
  assert.equal(name.value, 'Still typing');
  assert.equal(app.asked.length, count);
});

test('update retries and normal quit see short drafts and unfinished list writes', async (t) => {
  const pending = Promise.withResolvers<typeof app.answer>();
  app.answers = {
    lists: {
      ok: true,
      value: [
        {
          id: 'home',
          name: 'Home',
          status: 'not_started',
          colour: 'BLUE',
          open: 0,
        },
      ],
    },
    counts: { ok: true, value: { open: 0, done: 0 } },
    tasks: { ok: true, value: [] },
    change: pending.promise,
  };
  t.after(() => {
    app.answers = {};
  });
  const tasks = new Tasks(page, new Undo(page.t));
  const root = put(tasks.parts()[1] as HTMLElement);
  const press = async (key: string) => {
    root.find('data-key', key).dispatchEvent(new Event('click'));
    await tick();
  };
  const field = () => root.find('aria-label', page.t.listName);
  // Both update signals and the normal quit prompt ask the same page to save.
  const blocked = async () => {
    for (const attempt of ['update', 'second update', 'normal quit'])
      assert.equal(await tasks.save(), false, attempt);
  };
  await tasks.show('new');
  assert.equal(await tasks.save(), true);
  changes();
  field().write('Trip');
  await blocked();
  await tasks.show('home');
  assert.equal(field().value, 'Trip');
  assert.deepEqual(
    app.asked.filter(({ name }) => name === 'add'),
    []
  );
  await press('cancel-list');
  assert.equal(await tasks.save(), true);

  await tasks.show('home');
  await press('rename');
  assert.equal(await tasks.save(), true);
  field().value = 'Work';
  field().dispatchEvent(new Event('input'));
  await blocked();
  assert.deepEqual(changes(), []);
  field().dispatchEvent(new Event('blur'));
  await press('cancel-list');
  await blocked();
  assert.deepEqual(changes(), [{ name: 'Work' }]);
  pending.resolve({ ok: false, why: 'not-allowed' });
  await tick();
  await blocked();
  assert.equal(field().value, 'Work');
  assert.deepEqual(changes(), []);
  await press('cancel-list');
  assert.equal(await tasks.save(), true);

  app.answers.change = { ok: true, value: { id: 'home' } };
  await press('rename');
  field().write('Office');
  await tick();
  assert.deepEqual(changes(), [{ name: 'Office' }]);
  assert.equal(await tasks.save(), true);
});

test('a new task keeps the list and the date chosen for it', async () => {
  const lists = (open: number, name = 'Home') =>
    [
      { id: 'home', name, status: 'active', colour: 'BLUE', open },
      { id: 'work', name: 'Work', status: 'active', colour: 'RED', open: 0 },
      { id: 'trip', name: 'Trip', status: 'active', colour: 'RED', open: 0 },
    ] as ListRow[];
  const add = new AddTask(page, () => {});
  const root = put(add.root);
  app.answer = { ok: true, value: null };
  const { addTask, due, list } = page.t;
  const name = root.find('aria-label', addTask);
  const field = (label: string) => root.find('aria-label', label);
  const added = async () => {
    app.asked.length = 0;
    assert.equal(await add.add(), true);
    const fields = app.asked[0]?.value.fields as TaskRow | undefined;
    return { list: fields?.list, end: fields?.end };
  };

  add.update(lists(1), null);
  name.write('Rice');
  field(list).write('work');
  field(due).write('2026-12-30');
  const open = field(due);
  // Each minute, after another task, after a new name, and in another list.
  add.update(lists(1), null);
  add.update(lists(2), null);
  add.update(lists(2, 'House'), null);
  add.update(lists(2, 'House'), 'trip');
  assert.equal(field(due), open);
  assert.equal(field(list).value, 'work');
  assert.deepEqual(await added(), {
    list: 'work',
    end: dueAt('2026-12-30', ''),
  });

  // The next one begins anew, in the list that is showing.
  name.write('Salt');
  assert.equal(field(list).value, 'trip');
  assert.equal(field(due).value, '');
  add.update(lists(2), 'home');
  assert.equal(field(list).value, 'home');
  // A list that is gone can't be the choice any more.
  field(list).write('trip');
  add.update(lists(2).slice(0, 2), 'home');
  assert.deepEqual(await added(), { list: 'home', end: null });
});

test('a due date changes only when somebody changes it', async (t) => {
  const { TZ } = process.env;
  t.after(() => {
    if (TZ === undefined) delete process.env.TZ;
    else process.env.TZ = TZ;
  });
  process.env.TZ = 'Asia/Ho_Chi_Minh';
  const end = dueAt('2026-12-30', '');
  process.env.TZ = 'Europe/Paris';
  app.answer = { ok: true, value: null };
  const panel = taskPanel(host, { ...rice, end }, []);
  const root = put(panel.root);
  const date = root.find('id', 'due-date');
  const time = root.find('id', 'due-time');
  // Six hours behind, the end of that day has a time.
  assert.deepEqual([date.value, time.value], ['2026-12-30', '17:59']);
  changes();
  date.dispatchEvent(new Event('blur'));
  time.dispatchEvent(new Event('blur'));
  assert.equal(await panel.save(), true);
  assert.equal(await panel.leave(), true);
  assert.deepEqual(changes(), []);

  // Another date counts, and so does the way back.
  for (const day of ['2026-12-31', '2026-12-30']) {
    date.write(day);
    assert.equal(await panel.save(), true);
    assert.deepEqual(changes(), [{ end: dueAt(day, '17:59') }]);
  }
});

test('a discard waiting on an earlier save leaves a later edit alone', async () => {
  const panel = taskPanel(host, { ...rice }, []);
  const root = put(panel.root);
  const text = root.find('id', 'text');
  changes();
  const pending = Promise.withResolvers<typeof app.answer>();
  app.answers.change = pending.promise;
  text.write('First');
  await tick();
  assert.deepEqual(changes(), [{ description: 'First' }]);
  text.write(longer(MOST.taskDescription));
  const discard = root
    .all()
    .filter(({ textContent }) => textContent === page.t.discard)[1];
  assert.ok(discard);
  discard.dispatchEvent(new Event('click'));
  text.value = 'Correction';
  text.dispatchEvent(new Event('input'));
  delete app.answers.change;
  app.answer = { ok: true, value: null };
  pending.resolve(app.answer);
  await tick();
  assert.equal(text.value, 'Correction');
  assert.equal(await panel.save(), true);
  assert.deepEqual(changes(), [{ description: 'Correction' }]);
});

test('an earlier Calendar read cannot replace a newer draft', async (t) => {
  const pending = Promise.withResolvers<typeof app.answer>();
  app.answers = { read: pending.promise, events: { ok: true, value: [] } };
  t.after(() => {
    app.answers = {};
  });
  const calendar = new Calendar(page, new Undo(page.t));
  const root = put(calendar.parts()[1]!);
  const opening = calendar.open('dentist');
  await tick();
  await calendar.addNew();
  const field = root.find('id', 'text');
  field.write(longer(MOST.eventDescription));
  pending.resolve({ ok: true, value: visit() });
  await opening;
  assert.equal(field.isConnected, true);
  assert.equal(await calendar.save(), false);
  assert.equal(field.value, longer(MOST.eventDescription));
  assert.equal(
    root.all().filter((one) => one.attributes.get('id') === 'text').length,
    1
  );
});

test('editing during a pending save keeps the draft open for another save', async (t) => {
  const pending = Promise.withResolvers<typeof app.answer>();
  app.answers = { change: pending.promise };
  t.after(() => {
    app.answers = {};
  });
  const panel = taskPanel(host, { ...rice }, []);
  const field = put(panel.root).find('id', 'text');
  field.write('before');
  const leaving = panel.leave();
  await tick();
  field.write('after');
  pending.resolve({ ok: true, value: null });
  assert.equal(await leaving, false);
  assert.equal(field.value, 'after');
  assert.equal(await panel.leave(), true);
  assert.deepEqual(changes().at(-1), { description: 'after' });
});

test('Cancel during Add cannot dismiss the submitted event', async (t) => {
  const pending = Promise.withResolvers<typeof app.answer>();
  app.answers = { add: pending.promise };
  t.after(() => {
    app.answers = {};
  });
  let cancelled = 0;
  let added = 0;
  const panel = eventPanel(
    {
      ...host,
      cancelled: () => {
        cancelled++;
      },
      added: () => {
        added++;
      },
    },
    null,
    newDraft(page.now())
  );
  const root = put(panel.root);
  root.find('id', 'text').write('draft A');
  const saving = panel.save();
  await tick();
  assert.equal(panel.root.inert, true);
  const cancel = root.all().find((one) => one.textContent === page.t.cancel);
  assert.ok(cancel);
  cancel.dispatchEvent(new Event('click'));
  assert.equal(cancelled, 0);
  pending.resolve({ ok: true, value: { id: 'saved' } });
  assert.equal(await saving, true);
  assert.equal(added, 1);
  assert.equal(panel.root.inert, false);
});

test('navigation continues after saving a new event', async (t) => {
  const pending = Promise.withResolvers<typeof app.answer>();
  app.answers = {
    add: pending.promise,
    events: { ok: true, value: [] },
    read: { ok: true, value: { ...visit(), description: 'second' } },
  };
  t.after(() => {
    app.answers = {};
  });
  const calendar = new Calendar(page, new Undo(page.t));
  const root = put(calendar.parts()[1]!);
  await calendar.addNew();
  root.find('id', 'text').write('first');
  const opening = calendar.open('dentist');
  await tick();
  pending.resolve({ ok: true, value: { id: 'first' } });
  await opening;
  assert.equal(root.find('id', 'text').value, 'second');
});

test('late list replies preserve later input and update the saved baseline only', async (t) => {
  const row = {
    id: 'home',
    name: 'Home',
    status: 'not_started',
    colour: 'BLUE',
    open: 0,
  };
  app.answers = {
    lists: { ok: true, value: [row] },
    counts: { ok: true, value: { open: 0, done: 0 } },
    tasks: { ok: true, value: [] },
  };
  t.after(() => {
    app.answers = {};
  });
  const tasks = new Tasks(page, new Undo(page.t));
  const root = put(tasks.parts()[1] as HTMLElement);
  const field = () => root.find('aria-label', page.t.listName);
  const enter = () =>
    field().dispatchEvent(
      Object.assign(new Event('keydown'), { key: 'Enter' })
    );
  const type = (value: string) => {
    field().value = value;
    field().dispatchEvent(new Event('input'));
  };
  const pending = Promise.withResolvers<typeof app.answer>();
  app.answers.add = pending.promise;
  await tasks.show('new');
  changes();
  type('Trip');
  enter();
  type('Holiday');
  assert.equal(await tasks.save(), false);
  pending.resolve({ ok: true, value: { id: 'trip', name: 'Trip' } });
  await tick();
  assert.equal(field().value, 'Holiday');
  assert.equal(await tasks.save(), false);
  tasks.done({ is: 'open', id: 'home' });
  assert.equal(field().value, 'Holiday');
  app.answers.change = { ok: false, why: 'not-allowed' };
  enter();
  await tick();
  assert.equal(app.asked.filter(({ name }) => name === 'add').length, 1);
  assert.equal(
    app.asked.find(({ name }) => name === 'change')?.value.id,
    'trip'
  );
  assert.equal(await tasks.save(), false);
  root.find('data-key', 'cancel-list').dispatchEvent(new Event('click'));
  await tick();

  await tasks.show('home');
  root.find('data-key', 'rename').dispatchEvent(new Event('click'));
  const rename = Promise.withResolvers<typeof app.answer>();
  app.answers.change = rename.promise;
  field().write('Office');
  type('Home');
  rename.resolve({ ok: true, value: { id: 'home', name: 'Office' } });
  await tick();
  assert.equal(field().value, 'Home');
  assert.equal(await tasks.save(), false);
  await tasks.show('new');
  assert.equal(field().value, 'Home');
  const late = Promise.withResolvers<typeof app.answer>();
  app.answers.change = late.promise;
  enter();
  type('Another');
  type('Home');
  late.resolve({ ok: false, why: 'not-allowed' });
  await tick();
  assert.equal(field().value, 'Home');
  assert.equal(await tasks.save(), false);
  assert.ok(!root.all().some((one) => one.textContent === page.t.nameTaken));
});
