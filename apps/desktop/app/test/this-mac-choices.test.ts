import assert from 'node:assert/strict';
import test, { beforeEach, type TestContext } from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import type { ListedTask, ListRow } from '../src/page/api.ts';
import { AddTask, Tasks, taskRow } from '../src/page/tasks.ts';
import { Undo } from '../src/page/undo.ts';
import { type LocalChoices, USUAL_LOCAL } from '../src/shared/choices/calls.ts';
import { app, page, put } from './fake-page.ts';

const choose = (chosen: Partial<LocalChoices>) => {
  app.choices = { ...USUAL_LOCAL, ...chosen };
};
beforeEach(() => {
  choose({});
  app.asked.length = 0;
  app.answer = { ok: true, value: null };
  app.answers = {};
});

/** How loud each sound was. The highest of its tones says which one it is. */
function sounds(t: TestContext) {
  const played: { from: number; loud: number }[] = [];
  class Fake {
    currentTime = 0;
    state = 'running';
    destination = {};
    createOscillator() {
      const one = { from: 0, loud: 0 };
      played.push(one);
      return {
        frequency: {
          setValueAtTime: (value: number) => void (one.from = value),
          exponentialRampToValueAtTime() {},
        },
        connect: (next: object) => next,
        start() {},
        stop() {},
      };
    }
    createGain() {
      const mine = played.at(-1);
      return {
        gain: {
          setValueAtTime() {},
          exponentialRampToValueAtTime(value: number) {
            if (mine) mine.loud = Math.max(mine.loud, value);
          },
        },
        connect: (next: object) => next,
      };
    }
  }
  const { AudioContext: before } = globalThis as { AudioContext?: unknown };
  Object.assign(globalThis, { AudioContext: Fake });
  t.after(() => void Object.assign(globalThis, { AudioContext: before }));
  return () => played.splice(0);
}

const key = (more: object = {}) =>
  Object.assign(new Event('keydown', { cancelable: true }), {
    ...{ key: 'Enter', isComposing: false, metaKey: false, ctrlKey: false },
    ...more,
  });
const added = () =>
  app.asked.splice(0).filter(({ name }) => name === 'add').length;

test('Enter adds a task, or only together with ⌘', async () => {
  for (const [sendKey, more, count] of [
    ['enter', {}, 1],
    ['enter', { metaKey: true }, 1],
    ['cmd-enter', {}, 0],
    ['cmd-enter', { metaKey: true }, 1],
    ['cmd-enter', { ctrlKey: true }, 1],
    ['cmd-enter', { metaKey: true, isComposing: true }, 0],
  ] as const) {
    choose({ 'tasks.sendKey': sendKey });
    const add = new AddTask(page, () => {});
    const field = put(add.root).find('aria-label', page.t.addTask);
    field.write('Rice');
    field.dispatchEvent(key(more));
    await tick();
    assert.equal(added(), count, `${sendKey} ${JSON.stringify(more)}`);
  }
  // Both also change for a field that is already there.
  const add = new AddTask(page, () => {});
  const field = put(add.root).find('aria-label', page.t.addTask);
  field.write('Rice');
  choose({ 'tasks.sendKey': 'cmd-enter' });
  field.dispatchEvent(key());
  await tick();
  assert.equal(added(), 0);
  assert.equal(field.value, 'Rice');
});

const listOf = (status: string) =>
  ({ id: 'one', name: 'One', status, colour: 'BLUE', open: 1 }) as ListRow;
const old = new Date(2025, 0, 5).getTime();
const task = (more: object = {}) =>
  ({
    ...{ id: 'rice', name: 'Rice', list: 'one', priority: null, start: null },
    ...{ end: old, completed: null, position: 1, ...more },
  }) as unknown as ListedTask;

test('a task in a review list shows its date only if somebody wants it', () => {
  const isLateIn = (status: string, more: object = {}) => {
    const row = taskRow(task(more), page, {
      lists: [listOf(status)],
      open() {},
      tick() {},
    });
    return put(row).all().at(-1)?.attributes.get('class') === 'late';
  };
  assert.equal(isLateIn('active'), true);
  assert.equal(isLateIn('review'), false);
  choose({ 'tasks.reviewDates': 'yes' });
  assert.equal(isLateIn('review'), true);
});

test('a review list itself hides the dates as well', async () => {
  app.answers = {
    lists: { ok: true, value: [listOf('review')] },
    counts: { ok: true, value: { open: 1, done: 0 } },
    tasks: { ok: true, value: [task()] },
  };
  const tasks = new Tasks(page, new Undo(page.t));
  const root = put(tasks.parts()[1] as HTMLElement);
  const isLate = async () => {
    await tasks.show('one');
    assert.ok(root.find('data-key', 'rice'));
    return root.all().some((one) => one.attributes.get('class') === 'late');
  };
  const headings = () =>
    root
      .all()
      .filter(({ tag }) => tag === 'h2')
      .map(({ textContent }) => textContent);
  assert.equal(await isLate(), false);
  // Not "No date", because it has one.
  assert.deepEqual(headings(), ['One', page.t.inReview]);
  choose({ 'tasks.reviewDates': 'yes' });
  await tasks.refresh();
  assert.equal(await isLate(), true);
  assert.deepEqual(headings(), ['One', page.t.late]);
});

test('each thing somebody does has its sound, as loud as chosen', async (t) => {
  const heard = sounds(t);
  const add = new AddTask(page, () => {});
  const field = put(add.root).find('aria-label', page.t.addTask);
  const send = async () => {
    field.write('Rice');
    field.dispatchEvent(key());
    await tick();
    return heard();
  };
  const usual = await send();
  assert.deepEqual(
    usual.map(({ from }) => from),
    [560, 1180]
  );
  choose({ 'tasks.volume': 'bold' });
  const loud = await send();
  assert.ok(loud[0]!.loud > usual[0]!.loud);
  choose({ 'tasks.sounds': 'no', 'tasks.volume': 'bold' });
  assert.deepEqual(await send(), []);
  choose({});

  // Nothing was added, so nothing is heard.
  app.answers = { add: { ok: false, why: 'failed' } };
  assert.deepEqual(await send(), []);
  field.write('  ');
  field.dispatchEvent(key());
  await tick();
  assert.deepEqual(heard(), []);
  // Nor when the app ends and saves what is left.
  app.answers = {};
  field.write('Rice');
  assert.equal(await add.add(), true);
  assert.deepEqual(heard(), []);

  const ticked: boolean[] = [];
  const row = put(
    taskRow(task(), page, {
      lists: [],
      open() {},
      tick: (_task, done) => void ticked.push(done),
    })
  );
  const box = row.find('data-key', 'box-rice');
  box.checked = true;
  box.dispatchEvent(new Event('change'));
  assert.equal(heard().length, 3);
  box.checked = false;
  box.dispatchEvent(new Event('change'));
  assert.deepEqual(heard(), []);
  assert.deepEqual(ticked, [true, false]);
});
