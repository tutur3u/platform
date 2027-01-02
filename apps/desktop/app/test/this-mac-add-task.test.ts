import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import { AddTask } from '../src/page/tasks.ts';
import { app, page, put } from './fake-page.ts';

test('after Enter, the field for a new task has the keyboard again', async (t) => {
  const add = new AddTask(page, () => {});
  const root = put(add.root);
  const field = root.find('aria-label', page.t.addTask);
  let focused = 0;
  t.mock.method(field, 'focus', () => focused++);
  t.after(() => {
    app.answer = { ok: true, value: null };
    Object.assign(document, { activeElement: undefined });
  });
  const enter = async (name: string) => {
    field.write(name);
    field.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Enter' }));
    await tick();
    await tick();
  };
  app.answer = { ok: true, value: null };
  await enter('Rice');
  assert.equal(focused, 1);
  // Refused, the text is still there, and so is the keyboard.
  app.answer = { ok: false, why: 'disk-full' };
  await enter('Beans');
  assert.deepEqual([focused, field.value], [2, 'Beans']);
  app.answer = { ok: true, value: null };
  Object.assign(document, { activeElement: root });
  await enter('Tea');
  assert.equal(focused, 2);
});
