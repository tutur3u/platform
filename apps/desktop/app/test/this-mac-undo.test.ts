import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import { Calendar } from '../src/page/calendar.ts';
import { h } from '../src/page/dom.ts';
import { Home } from '../src/page/home.ts';
import { Tasks } from '../src/page/tasks.ts';
import { Undo } from '../src/page/undo.ts';
import { app, page, put } from './fake-page.ts';

const { t } = page;
const refused = { ok: false, why: 'disk-full' } as const;
const settle = async () => {
  for (let turn = 0; turn < 20; turn++) await tick();
};
const kept = { created_at: 1, changed_at: 1, deleted_at: null };
const lists = [
  { id: 'home', name: 'Home', status: 'active', colour: 'BLUE', open: 1 },
];
const rice = {
  ...{ ...kept, id: 'rice', name: 'Rice', description: '', list: 'home' },
  ...{ priority: null, start: null, end: null, completed: null, position: 1 },
};
const start = new Date().setHours(12, 0, 0, 0);
const lunch = {
  ...{ ...kept, id: 'lunch', title: 'Lunch', description: '', location: '' },
  ...{ first: null, last: null, start, end: start + 3_600_000 },
  ...{ colour: 'BLUE', zone: 'UTC' },
};

/** One screen, and a way to have something done that can be undone. */
async function screen(name: 'home' | 'tasks' | 'calendar') {
  const ok = (value: unknown) => ({ ok: true as const, value });
  app.answer = ok(0);
  app.answers = {
    lists: ok(lists),
    tasks: ok([rice]),
    events: ok([lunch]),
    counts: ok({ open: 1, done: 0 }),
    trash: ok([{ kind: 'task', id: 'old', name: 'Old', deleted_at: 1 }]),
    read: ok(name === 'calendar' ? lunch : rice),
  };
  const undo = new Undo(t);
  const views = {
    home: () => new Home(page, undo),
    tasks: () => new Tasks(page, undo),
    calendar: () => new Calendar(page, undo, h('div', null)),
  };
  const view = views[name]();
  const root = put(h('div', null, ...view.parts()));
  await view.refresh();
  return { root, undo, view };
}

/** The refused call is told, and the button of the message does it again. */
async function isToldAndTriedAgain(
  root: ReturnType<typeof put>,
  call: string
): Promise<void> {
  assert.ok(root.said().includes(t.failDisk), `${call} says nothing`);
  delete app.answers[call];
  app.asked.length = 0;
  root.click(t.tryAgain);
  await settle();
  assert.equal(app.asked.filter(({ name }) => name === call).length, 1);
  assert.ok(!root.said().includes(t.failDisk));
}

test('a tick that can’t be undone says so, on both screens', async () => {
  for (const name of ['home', 'tasks'] as const) {
    const { root, undo } = await screen(name);
    root.find('type', 'checkbox').tick(true);
    await settle();
    app.answers.done = refused;
    root.click(t.undo);
    await settle();
    await isToldAndTriedAgain(root, 'done');
    undo.hide();
  }
});

test('an entry that can’t come back from the trash says so', async () => {
  for (const name of ['tasks', 'calendar'] as const) {
    const { root, undo, view } = await screen(name);
    await (view as Tasks | Calendar).open(name === 'tasks' ? 'rice' : 'lunch');
    root.click(t.delete);
    await settle();
    app.answers.bringBack = refused;
    root.click(t.undo);
    await settle();
    await isToldAndTriedAgain(root, 'bringBack');
    undo.hide();
  }

  const { root, undo, view } = await screen('tasks');
  await (view as Tasks).show('trash');
  app.answers.bringBack = refused;
  root.click(t.putBack);
  await settle();
  await isToldAndTriedAgain(root, 'bringBack');
  undo.hide();
});
