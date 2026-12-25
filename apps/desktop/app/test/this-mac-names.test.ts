import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import { Tasks } from '../src/page/tasks.ts';
import { Undo } from '../src/page/undo.ts';
import { app, hasKeyboard, page, put } from './fake-page.ts';

const { t } = page;
const list = (id: string, name: string) => ({
  ...{ id, name, status: 'active', colour: 'BLUE', open: 1 },
});

/** The screen with two lists, one of them showing. */
async function atList(at: string) {
  app.answer = { ok: true, value: null };
  app.answers = {
    lists: { ok: true, value: [list('home', 'Home'), list('work', 'Work')] },
    add: { ok: true, value: { id: 'home' } },
    change: { ok: true, value: { id: 'home' } },
  };
  const tasks = new Tasks(page, new Undo(t));
  const root = put(tasks.parts()[0] as HTMLElement);
  await tasks.show(at);
  app.asked.length = 0;
  const settle = async () => {
    for (let turn = 0; turn < 10; turn++) await tick();
  };
  /** What was asked to be written since the last look. */
  const names = () =>
    app.asked
      .splice(0)
      .filter(({ name }) => name === 'add' || name === 'change')
      .map(({ value }) => (value.fields as { name: string }).name);
  const field = () => root.find('aria-label', t.listName);
  const isNaming = () => root.querySelector(`[aria-label="${t.listName}"]`);
  /** The list that is marked at the side. */
  const showing = () => root.find('aria-current', 'page').dataset.key;
  return { field, isNaming, names, root, settle, showing, tasks };
}

test('the name of a list is saved on the way out, or the app hears of it', async () => {
  for (const [at, open] of [
    ['new', () => {}],
    ['home', (root) => root.click(t.rename)],
  ] as [string, (root: ReturnType<typeof put>) => void][]) {
    const { field, isNaming, names, root, settle, tasks } = await atList(at);
    // An empty field holds nothing back.
    assert.equal(await tasks.save(), true);
    assert.deepEqual(names(), []);
    open(root);
    field().value = 'Garden';
    app.answers.add = { ok: false, why: 'disk-full' };
    app.answers.change = { ok: false, why: 'disk-full' };
    assert.equal(await tasks.save(), false);
    assert.deepEqual(names(), ['Garden']);
    assert.equal(field().value, 'Garden');
    app.answers.add = { ok: true, value: { id: 'home' } };
    app.answers.change = { ok: true, value: { id: 'home' } };
    assert.equal(await tasks.save(), true);
    await settle();
    assert.deepEqual(names(), ['Garden']);
    assert.equal(isNaming(), null);
    // Once is enough, or there would be two lists.
    assert.equal(await tasks.save(), true);
    assert.deepEqual(names(), []);
  }
});

test('the name of a new list is saved before another list shows', async () => {
  const { field, names, root, settle, showing } = await atList('new');
  field().value = 'Garden';
  app.answers.add = { ok: false, why: 'not-allowed' };
  root.click('Work');
  await settle();
  // The name is taken, and nobody knew that yet.
  assert.deepEqual(names(), ['Garden']);
  assert.equal(showing(), 'new');
  assert.ok(root.said().includes(t.nameTaken));
  root.click('Work');
  await settle();
  assert.equal(showing(), 'work');

  root.click(t.newList);
  await settle();
  names();
  field().value = 'Garden';
  app.answers.add = { ok: true, value: { id: 'home' } };
  root.click('Work');
  await settle();
  assert.deepEqual(names(), ['Garden']);
  assert.equal(showing(), 'work');
});

test('Escape leaves the name of a list as it was', async () => {
  const { field, isNaming, names, root, settle } = await atList('home');
  root.click(t.rename);
  field().value = 'Halfway';
  field().press('Escape');
  await settle();
  assert.deepEqual(names(), []);
  assert.equal(isNaming(), null);
});

test('a name that is taken does not call the keyboard back', async () => {
  const { field, names, root, settle, showing } = await atList('home');
  root.click(t.rename);
  field().value = 'Work';
  app.answers.change = { ok: false, why: 'not-allowed' };
  field().press('Enter');
  await settle();
  // Whoever pressed Return goes on writing.
  assert.equal(hasKeyboard(field()), true);
  field().value = 'Work ';
  field().blur();
  await settle();
  assert.equal(hasKeyboard(field()), false);
  assert.ok(root.said().includes(t.nameTaken));
  assert.equal(field().value, 'Work ');
  names();
  root.click('Work');
  await settle();
  assert.equal(showing(), 'work');
});

test('leaving a list with a refused name shows the message first', async () => {
  const { field, root, settle, showing } = await atList('home');
  root.click(t.rename);
  field().value = 'Work';
  app.answers.change = { ok: false, why: 'not-allowed' };
  // The field is left and the other list clicked in one go.
  root.click('Work');
  await settle();
  assert.equal(showing(), 'home');
  assert.equal(field().value, 'Work');
  root.click('Work');
  await settle();
  assert.equal(showing(), 'work');
});

test('a task that was begun is saved in its list from any page', async () => {
  const saved = () =>
    app.asked
      .splice(0)
      .filter(({ name }) => name === 'add')
      .map(({ value }) => (value.fields as { list: string }).list);
  for (const at of ['new', 'done', 'trash']) {
    const { root, tasks } = await atList('work');
    const name = root.find('aria-label', t.addTask);
    name.write('Rice');
    await tasks.show(at);
    // Every minute, and after each change.
    await tasks.refresh();
    assert.equal(await tasks.save(), true);
    assert.deepEqual(saved(), ['work'], at);

    // The next one is for the list that shows then.
    await tasks.show('home');
    name.write('Salt');
    assert.equal(await tasks.save(), true);
    assert.deepEqual(saved(), ['home'], at);

    // If its list is gone, it goes to the first one.
    await tasks.show('work');
    name.write('Tea');
    await tasks.show(at);
    app.answers.lists = { ok: true, value: [list('home', 'Home')] };
    await tasks.refresh();
    assert.equal(await tasks.save(), true);
    assert.deepEqual(saved(), ['home'], at);
  }
});
