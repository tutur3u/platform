import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import type { SyncView } from '../src/main/synced/route.ts';
import type { ListRow } from '../src/page/api.ts';
import { AddTask } from '../src/page/addtask.ts';
import { statusOf, SyncBar } from '../src/page/syncbar.ts';
import { syncText } from '../src/page/synctext.ts';
import { Tasks } from '../src/page/tasks.ts';
import { Undo } from '../src/page/undo.ts';
import { app, page, put } from './fake-page.ts';

Object.assign(document, { hasFocus: () => false });
const TEAM = '33333333-3333-4333-8333-333333333333';
const view: SyncView = {
  news: 1,
  person: 'An (test)',
  people: [
    { id: 'an', name: 'An (test)' },
    { id: 'binh', name: 'Bình (test)' },
  ],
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
const never = new Promise<never>(() => {});

/** The bar over a screen that does what the test says. */
async function aBar(first: SyncView, more: object = {}) {
  const done: string[] = [];
  const screen = {
    openId: null as string | null,
    save: async () => true,
    close: async () => void (screen.openId = null),
    open: async (id: string) => void done.push(`open ${id}`),
    show: async (at: string) => void done.push(`show ${at}`),
    refresh: async () => void done.push('refresh'),
    cover: (is: boolean) => void (is && done.push('cover')),
    forget: () => void done.push('forget'),
    hold: (is: boolean) => void done.push(is ? 'hold' : 'release'),
    ...more,
  };
  app.asked.length = 0;
  app.answers = { sync: { ok: true, value: first }, syncAfter: never };
  const bar = new SyncBar(page, screen);
  const root = put(bar.root);
  assert.equal(root.hidden, true, 'nothing of it before the app says so');
  bar.start();
  await wait(5);
  const press = async (key: string) => {
    root.find('data-key', key).dispatchEvent(new Event('click'));
    await wait(5);
  };
  const asked = () => app.asked.map(({ name }) => name);
  return { bar, root, screen, done, press, asked };
}
const said = (root: Awaited<ReturnType<typeof aBar>>['root']) =>
  root.all().map(({ textContent }) => textContent);

test('it says in both languages how the sync is doing', () => {
  for (const language of ['en', 'vi'] as const) {
    const t = syncText(language);
    const all = [
      statusOf(view, t),
      statusOf({ ...view, waiting: 2 }, t),
      statusOf({ ...view, connection: 'offline' }, t),
      statusOf({ ...view, isOffline: true, waiting: 1 }, t),
      statusOf({ ...view, connection: 'sign-in' }, t),
      statusOf({ ...view, connection: 'update' }, t),
      statusOf({ ...view, at: 'other' }, t),
    ];
    assert.equal(new Set(all).size, all.length);
    assert.ok(all.every(Boolean));
  }
});

test('it says that all of it is simulated, and offers a sync', async () => {
  const { root, press, asked } = await aBar(view);
  assert.equal(root.hidden, false);
  assert.ok(said(root).includes(syncText('en').testHere));
  await press('sync-now');
  assert.ok(asked().includes('syncNow'));
});

test('text that can’t be saved keeps the person where they are', async () => {
  const { press, asked, done } = await aBar(view, { save: async () => false });
  await press('sync-out');
  assert.ok(!asked().includes('syncSignOut'));
  assert.ok(!done.includes('show open'));
});

test('a sign-out that did not happen says so', async () => {
  const { root, press } = await aBar({ ...view, waiting: 2 });
  app.answers.syncSignOut = {
    ok: true,
    value: {
      is: 'unsent',
      connection: 'offline',
      waiting: 2,
      choices: 0,
      isUnreadable: false,
    },
  };
  await press('sync-out');
  assert.ok(said(root).includes(syncText('en').notSignedOut(2)));
});

test('a conflict shows both versions, and sends the choice', async () => {
  const conflict = {
    ...{
      id: TEAM,
      version: 'one',
      is: 'conflict' as const,
      why: null,
      kind: 'task' as const,
    },
    ...{ part: 'name', name: 'Rice' },
    mine: { name: 'Rice' },
    theirs: { name: 'Noodles', description: 'not the point' },
    changed: [],
  };
  const { root } = await aBar({ ...view, problems: [conflict] });
  const texts = said(root);
  assert.ok(texts.includes('Rice') && texts.includes('Noodles'));
  assert.ok(!texts.some((text) => text.includes('not the point')));
  const keep = root
    .all()
    .find((one) => one.textContent === 'Keep the other one');
  keep?.dispatchEvent(new Event('click'));
  await wait(5);
  assert.deepEqual(app.asked.find(({ name }) => name === 'syncChoose')?.value, {
    change: TEAM,
    keep: 'theirs',
    version: 'one',
  });
});

test('an open task that changed elsewhere is opened anew, unless somebody is in it', async () => {
  for (const isInIt of [false, true]) {
    Object.assign(document, { hasFocus: () => isInIt });
    app.answer = { ok: true, value: true };
    const { done } = await aBar(view, { openId: 'rice' });
    assert.equal(done.includes('open rice'), !isInIt);
  }
  app.answer = { ok: true, value: null };
  Object.assign(document, { hasFocus: () => false });
});

test('a shut workspace hides what is open, and another place closes it', async () => {
  const { bar, done, screen } = await aBar(view, { openId: 'rice' });
  const next = async (more: Partial<SyncView>) => {
    app.answers.sync = { ok: true, value: { ...view, news: 9, ...more } };
    done.length = 0;
    const now = (bar.root as unknown as ReturnType<typeof put>).find(
      'data-key',
      'sync-now'
    );
    now.dispatchEvent(new Event('click'));
    await wait(5);
  };
  await next({ places: [{ id: TEAM, name: 'Test team', isReady: false }] });
  assert.ok(done.includes('cover') && done.includes('forget'));
  assert.equal(screen.openId, 'rice', 'what was typed there is not lost');
  await next({ at: null, place: null, places: [] });
  assert.ok(done.includes('forget'), 'no Undo of another place');
  assert.equal(screen.openId, null);
});

test('a new task stays with the place where it was begun', async () => {
  const lists = (id: string): ListRow[] => [
    { id, name: 'To do', status: 'not_started', colour: 'BLUE', open: 0 },
  ];
  let added = 0;
  const add = new AddTask(page, () => void added++);
  const root = put(add.root);
  add.update(lists('there'), null, 'an team');
  const name = root.find('aria-label', page.t.addTask);
  name.write('Half a task');
  add.update(lists('here'), null, null);
  app.asked.length = 0;
  assert.equal(await add.add(), false);
  assert.deepEqual(app.asked, [], 'it asks for nothing');
  assert.ok(said(root).includes(syncText('en').draftAway));
  assert.equal(name.value, 'Half a task');

  // Back again: it goes to the list it was meant for, under one ID.
  add.update([...lists('other'), ...lists('there')], null, 'an team');
  app.answers = { add: { ok: false, why: 'failed' } };
  assert.equal(await add.add(), false);
  name.write('Half a task, and more');
  app.answers = { add: { ok: true, value: {} } };
  assert.equal(await add.add(), true);
  const [first, second, third] = app.asked as {
    name: string;
    value: Record<string, unknown>;
  }[];
  const given = first?.value as { fields: { list: string }; place: string };
  assert.deepEqual([given.fields.list, given.place], ['there', 'an team']);
  assert.equal(second?.value.id, first?.value.id);
  assert.equal(third?.name, 'change', 'what was typed since then counts');

  // Emptied, it may begin anew here.
  name.write('Another');
  add.update(lists('here'), null, null);
  added = 0;
  name.write('');
  assert.equal(added, 1);
});

test('a new list tried again keeps its ID and the name typed last', async () => {
  app.asked.length = 0;
  app.answers = {
    sync: { ok: true, value: null },
    lists: { ok: true, value: [] },
    counts: { ok: true, value: { open: 0, done: 0 } },
    tasks: { ok: true, value: [] },
    add: { ok: false, why: 'failed' },
  };
  const tasks = new Tasks(page, new Undo(page.t));
  const root = put(tasks.parts()[1] as HTMLElement);
  await tasks.show('new');
  const write = async (name: string) => {
    root.find('aria-label', page.t.listName).write(name);
    root
      .all()
      .find(({ textContent }) => textContent === page.t.add)
      ?.dispatchEvent(new Event('click'));
    await wait(5);
  };
  await write('Trip');
  // Only the answer was lost: the list is there, with its first name.
  const [first] = app.asked.filter(({ name }) => name === 'add');
  assert.ok(first);
  const { id } = first.value as { id: string };
  app.answers.add = { ok: true, value: { id, name: 'Trip' } };
  app.answers.change = { ok: true, value: { id, name: 'Trip to Huế' } };
  await write('Trip to Huế');
  const sent = app.asked.filter(({ name }) => ['add', 'change'].includes(name));
  assert.deepEqual(
    sent.map(({ name, value }) => {
      const { id: at, fields } = value as {
        id: string;
        fields: { name: string };
      };
      return [name, at === id, fields.name];
    }),
    [
      ['add', true, 'Trip'],
      ['add', true, 'Trip'],
      ['change', true, 'Trip to Huế'],
    ]
  );
});
