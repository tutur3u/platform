import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import type { SyncView } from '../src/main/synced/route.ts';
import type { Problem } from '../src/main/synced/workspace.ts';
import type { ListRow } from '../src/page/api.ts';
import { AddTask } from '../src/page/addtask.ts';
import { syncText } from '../src/page/synctext.ts';
import { Tasks } from '../src/page/tasks.ts';
import { Undo } from '../src/page/undo.ts';
import { app, FakeElement, page, put } from './fake-page.ts';

Object.assign(document, { hasFocus: () => false });
const t = syncText('en');
const TEAM = '33333333-3333-4333-8333-333333333333';
const view: SyncView = {
  news: 1,
  person: 'An (test)',
  people: [{ id: 'an', name: 'An (test)' }],
  at: TEAM,
  place: `an ${TEAM}`,
  isUnreadable: false,
  places: [{ id: TEAM, name: 'Test team', isReady: true }],
  connection: 'online',
  isSyncing: false,
  isOffline: false,
  waiting: 0,
  problems: [],
};
const list = (id: string, name: string): ListRow => ({
  ...{ id, name, status: 'not_started', colour: 'BLUE', open: 1 },
});
const LISTS = [list('a', 'Secret garden'), list('b', 'Secret kitchen')];
const TASK = {
  ...{ id: 'one', name: 'Secret roses', description: 'Secret words' },
  ...{ list: 'a', priority: null, start: null, end: null, completed: null },
  ...{ deleted_at: null, created_at: 0, changed_at: 0, position: 0 },
};
const ok = (value: unknown) => ({ ok: true as const, value });
const later = <T>() => {
  let done: (value: T) => void = () => {};
  const promise = new Promise<T>((resolve) => (done = resolve));
  return { promise, done };
};
const says = (root: FakeElement) =>
  root
    .all()
    .flatMap(({ hidden, textContent, value }) =>
      hidden ? [] : [textContent, value]
    )
    .join('\n');
const press = async (root: FakeElement, text: string) => {
  const one = root.all().find(({ textContent }) => textContent === text);
  assert.ok(one, `a button "${text}"`);
  one.dispatchEvent(new Event('click'));
  await wait(5);
};
const asked = (name: string) => app.asked.filter((one) => one.name === name);

/** The real screen under the real bar. `next`: what the app says then. */
async function aScreen(first = view) {
  app.asked.length = 0;
  app.lists.length = 0;
  let news = later<ReturnType<typeof ok>>();
  app.answers = {
    sync: ok(first),
    syncAfter: news.promise,
    lists: ok(LISTS),
    counts: ok({ open: 1, done: 0 }),
    tasks: ok([TASK]),
    read: ok(TASK),
  };
  const tasks = new Tasks(page, new Undo(page.t));
  const root = put(tasks.parts()[1] as HTMLElement);
  tasks.sync.start();
  await wait(5);
  const next = async (more: Partial<SyncView>) => {
    const value = { ...first, news: Math.random(), ...more };
    const old = news;
    news = later();
    app.answers.sync = ok(value);
    app.answers.syncAfter = news.promise;
    old.done(ok(value));
    await wait(5);
  };
  const shut = (more: Partial<SyncView> = {}) =>
    next({
      places: [{ id: TEAM, name: 'Test team', isReady: false }],
      ...more,
    });
  return { tasks, root, next, shut };
}

test('a lock takes everything of the workspace off the screen at once', async () => {
  const moved: Problem = {
    ...{
      id: TEAM,
      version: 'one',
      is: 'conflict',
      why: null,
      kind: 'task',
      part: 'list',
    },
    ...{ name: 'Mine', mine: { list: 'a' }, theirs: { list: 'b' } },
    changed: [],
  };
  const { tasks, root, next, shut } = await aScreen({
    ...view,
    problems: [moved],
  });
  assert.match(says(root), /Secret garden/);
  assert.match(says(root), /Secret roses/);
  root.find('aria-label', page.t.addTask).write('My half task');
  await tasks.show('a');
  await press(root, page.t.rename);
  root.find('data-list', 'a').value = 'My new name';

  await shut({ problems: [{ ...moved, theirs: null }] });
  const text = says(root);
  assert.doesNotMatch(text, /Secret/);
  assert.match(text, /My half task/);
  assert.match(text, /My new name/);
  assert.doesNotMatch(JSON.stringify(app.lists.at(-1)), /Secret/);
  assert.ok(text.includes(t.draftShut) && text.includes(t.nameAway));
  // Nothing brings it back, and nothing is sent.
  const before = app.asked.length;
  await tasks.refresh();
  await tasks.open('one');
  await tasks.show('b');
  assert.equal(await tasks.save(), false);
  assert.equal(tasks.canUpdate(), false);
  assert.deepEqual(app.asked.slice(before), []);
  assert.doesNotMatch(says(root), /Secret/);

  await next({});
  assert.match(says(root), /Secret roses/);
  assert.match(says(root), /My new name/, 'until the person says so');
  await press(root, t.discard);
  assert.doesNotMatch(says(root), /My new name/);
  app.answers.add = ok({ id: 'x' });
  assert.equal(await tasks.save(), true);
});

test('what was asked before a lock is not shown after it', async () => {
  const { tasks, root, shut } = await aScreen();
  const [rows, entry] = [later<never>(), later<never>()];
  app.answers.tasks = rows.promise;
  void tasks.refresh();
  app.answers.read = entry.promise;
  void tasks.open('one');
  const remove = later<never>();
  app.answers.done = remove.promise;
  await shut();
  rows.done(ok([TASK]) as never);
  entry.done(ok(TASK) as never);
  remove.done(ok(TASK) as never);
  await wait(5);
  assert.equal(tasks.openId, null);
  assert.doesNotMatch(says(root), /Secret/);
});

test('while a sign-out waits for its answer nothing begins, and then all is clear', async () => {
  for (const isDone of [true, false]) {
    const { tasks, root } = await aScreen();
    const answer = later<ReturnType<typeof ok>>();
    app.answers.syncSignOut = answer.promise;
    root.find('data-key', 'sync-out').dispatchEvent(new Event('click'));
    await wait(5);
    assert.equal(asked('syncSignOut').length, 1);
    const before = app.asked.length;
    const scroll = root.find('class', 'scroll') as unknown as HTMLElement;
    assert.equal(scroll.inert, true);
    await tasks.open('one');
    await tasks.show('a');
    tasks.done({ is: 'open', id: 'a' } as never);
    assert.equal(app.asked.length, before);
    assert.equal(tasks.openId, null);
    const unsent = {
      ...{ is: 'unsent', connection: 'offline', waiting: 0, choices: 0 },
      isUnreadable: false,
    };
    if (isDone) {
      app.answers.sync = ok({
        ...{ ...view, news: 2, person: null, at: null, place: null },
        places: [],
      });
      app.answers.lists = ok([list('m', 'On this Mac')]);
      app.answers.tasks = ok([]);
    }
    answer.done(ok(isDone ? { is: 'done' } : unsent));
    await wait(10);
    assert.equal(scroll.inert, false);
    assert.equal(/Secret roses/.test(says(root)), !isDone);
    if (!isDone) assert.ok(says(root).includes(t.notConfirmed));
  }
});

test('a task whose list is gone asks for another one', async () => {
  const add = new AddTask(page, () => {});
  const root = put(add.root);
  add.update(LISTS, 'b', 'an team');
  root.find('aria-label', page.t.addTask).write('For the kitchen');
  app.asked.length = 0;
  app.answers = { add: ok({ id: 'x' }) };
  add.update([LISTS[0] as ListRow], null, 'an team');
  assert.ok(says(root).includes(t.listAway));
  assert.equal(await add.add(), false);
  assert.deepEqual(app.asked, [], 'never into a list that nobody chose');
  root.find('aria-label', page.t.list).write('a');
  assert.ok(!says(root).includes(t.listAway));
  assert.equal(await add.add(), true);
  const sent = asked('add')[0]?.value as
    | { fields: { list: string } }
    | undefined;
  assert.equal(sent?.fields.list, 'a');
});

test('a task tried again says the same, and then only what is new', async () => {
  const add = new AddTask(page, () => {});
  const root = put(add.root);
  add.update(LISTS, null, 'an team');
  const name = root.find('aria-label', page.t.addTask);
  const tries = () =>
    app.asked.map(({ name: call, value }) => {
      const { id, fields } = value as { id: string; fields: object };
      return { call, id, fields: fields as Record<string, unknown> };
    });
  const failed = { ok: false as const, why: 'failed' as const };
  app.asked.length = 0;
  app.answers = { add: failed, change: ok({}) };
  name.write('Rice');
  await add.add();
  app.answers.add = ok({});
  assert.equal(await add.add(), true);
  assert.deepEqual(
    tries().map(({ call }) => call),
    ['add', 'add'],
    'nothing is new, so nothing is changed'
  );
  assert.equal(tries()[0]?.id, tries()[1]?.id);

  app.asked.length = 0;
  app.answers.add = failed;
  name.write('Rice');
  await add.add();
  name.write('Brown rice');
  app.answers.add = ok({});
  assert.equal(await add.add(), true);
  const all = tries();
  assert.equal(all[1]?.fields.name, 'Rice');
  assert.deepEqual(
    [all[2]?.call, all[2]?.fields],
    ['change', { name: 'Brown rice' }]
  );

  // Emptied, and begun anew: that is another task.
  app.asked.length = 0;
  app.answers.add = failed;
  name.write('Tea');
  await add.add();
  name.write('');
  name.write('Coffee');
  await add.add();
  const [tea, coffee] = tries();
  assert.notEqual(tea?.id, coffee?.id);
  assert.equal(coffee?.fields.name, 'Coffee');

  // A clear no to the first try: the new words go as they are.
  app.asked.length = 0;
  app.answers.add = { ok: false, why: 'not-allowed' };
  name.write('Green tea');
  await add.add();
  assert.deepEqual(
    tries().map(({ fields }) => fields.name),
    ['Coffee', 'Green tea']
  );
});

test('a deletion that needs a choice shows what the other one wrote', async () => {
  const problem: Problem = {
    ...{
      id: TEAM,
      version: 'one',
      is: 'conflict',
      why: null,
      kind: 'task',
      part: 'trash',
    },
    ...{ name: 'Roses', mine: { trash: TEAM }, changed: ['description'] },
    theirs: { trash: null, name: 'Roses', description: 'Only the red ones' },
  };
  const { root } = await aScreen({ ...view, problems: [problem] });
  assert.match(says(root), /Only the red ones/);
  await press(root, t.keepTheirs);
  assert.deepEqual(asked('syncChoose')[0]?.value, {
    change: TEAM,
    keep: 'theirs',
    version: 'one',
  });
  const { root: other } = await aScreen({
    ...view,
    problems: [{ ...problem, is: 'refused', why: 'no-access', theirs: null }],
  });
  await press(other, t.discard);
  assert.equal(asked('syncChoose')[0]?.value.keep, 'discard');
});

type Said = { id: string; fields: Record<string, unknown> };
const sent = () =>
  app.asked
    .filter(({ name }) => name === 'add' || name === 'change')
    .map(({ name, value }) => ({ call: name, ...(value as Said) }));
const lost = { ok: false as const, why: 'failed' as const };

test('a task that is saved from behind another screen goes to its own list', async () => {
  for (const place of ['an team', undefined]) {
    const add = new AddTask(page, () => {});
    const root = put(add.root);
    add.update(LISTS, 'a', place);
    root.find('aria-label', page.t.addTask).write('For the kitchen');
    root.find('aria-label', page.t.list).write('b');
    // Home is in front now, and the app quits.
    put(new FakeElement('div') as unknown as HTMLElement);
    app.asked.length = 0;
    app.answers = { add: ok({}) };
    assert.equal(add.hasDraft, true);
    assert.equal(await add.add(), true);
    assert.equal(sent()[0]?.fields.list, 'b');
  }
});

test('a lock behind another screen takes the names of the lists as well', async () => {
  const { tasks, root, shut } = await aScreen();
  root.find('aria-label', page.t.addTask).write('My half task');
  const work = tasks.parts()[1] as HTMLElement;
  put(new FakeElement('div') as unknown as HTMLElement);
  await shut();
  assert.doesNotMatch(says(root), /Secret/);
  put(work);
  await tasks.refresh();
  assert.doesNotMatch(says(root), /Secret/);
  assert.match(says(root), /My half task/);
  assert.doesNotMatch(JSON.stringify(app.lists.at(-1)), /Secret/);
});

test('a rename that waits for the lists does not bring a name back', async () => {
  for (const isShut of [true, false]) {
    const { tasks, root, shut } = await aScreen();
    await tasks.show('a');
    const lists = later<ReturnType<typeof ok>>();
    app.answers.lists = lists.promise;
    tasks.done({ is: 'menu', id: 'a', action: 'rename' } as never);
    if (isShut) await shut();
    lists.done(ok([list('a', 'Secret orchard'), LISTS[1]]));
    await wait(5);
    if (isShut) assert.doesNotMatch(says(root), /Secret/);
    else assert.equal(root.find('data-list', 'a').value, 'Secret orchard');
  }
});

test('nothing of a task goes to the next person', async () => {
  const add = new AddTask(page, () => {});
  const root = put(add.root);
  add.update(LISTS, 'a', 'an team');
  const name = root.find('aria-label', page.t.addTask);
  const fill = () => {
    name.write('Of An');
    root.find('aria-label', page.t.due).value = '2026-12-31';
    root.find('aria-label', page.t.priority).write('high');
    root.find('aria-label', page.t.list).write('b');
  };
  fill();
  app.answers = { add: lost };
  assert.equal(await add.add(), false);
  assert.ok(root.all().some((one) => one.textContent === page.t.tryAgain));
  name.write('');
  assert.ok(!root.all().some((one) => one.textContent === page.t.tryAgain));
  assert.equal(await add.add(), true, 'nothing is left to add');
  // An signs out, and Bình signs in. Both have a list with this ID.
  add.wipe();
  add.update(LISTS, 'a', 'binh team');
  assert.equal(add.canUpdate(), true);
  app.asked.length = 0;
  app.answers = { add: ok({}) };
  name.write('Of Bình');
  assert.equal(await add.add(), true);
  const [first] = sent();
  assert.deepEqual(
    [first?.fields.name, first?.fields.end, first?.fields.priority],
    ['Of Bình', null, null]
  );
  assert.equal(first?.fields.list, 'a');
});

test('back to the first name after two lost answers says so', async () => {
  const add = new AddTask(page, () => {});
  const root = put(add.root);
  add.update(LISTS, null, 'an team');
  const name = root.find('aria-label', page.t.addTask);
  app.asked.length = 0;
  app.answers = { add: lost };
  name.write('Rice');
  await add.add();
  app.answers = { add: ok({}), change: lost };
  name.write('Bread');
  assert.equal(await add.add(), false);
  app.answers.change = ok({});
  name.write('Rice');
  assert.equal(await add.add(), true);
  const last = sent().at(-1);
  assert.deepEqual([last?.call, last?.fields], ['change', { name: 'Rice' }]);

  // The same for the name of a list.
  const { tasks, root: screen } = await aScreen();
  await tasks.show('a');
  await press(screen, page.t.rename);
  const field = screen.find('data-list', 'a');
  const enter = async (text: string) => {
    field.value = text;
    field.dispatchEvent(new Event('blur'));
    await wait(5);
  };
  app.answers.change = lost;
  await enter('Other garden');
  app.answers.change = ok({ id: 'a' });
  await enter('Secret garden');
  assert.deepEqual(
    sent().map(({ fields }) => fields.name),
    ['Other garden', 'Secret garden']
  );
  assert.deepEqual(
    asked('syncSaw').map(({ value }) => (value as Said).fields.name),
    ['Secret garden', 'Other garden']
  );
});
