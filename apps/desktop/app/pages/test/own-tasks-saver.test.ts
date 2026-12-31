import { describe, expect, test } from 'bun:test';
import type { TaskFields } from '../src/ui/routes/own-tasks/calls';
import { ROOM, TaskSaver } from '../src/ui/routes/own-tasks/task-saver';

const TASK: TaskFields = {
  name: 'Buy tea',
  description: '',
  list: 'a',
  priority: null,
  start: null,
  end: null,
};
/** A store that answers when the test says so. */
function aStore() {
  let kept = { ...TASK };
  const sent: Partial<TaskFields>[] = [];
  const fails: ('refused' | 'lost')[] = [];
  let gate: Promise<void> = Promise.resolve();
  return {
    sent,
    fails,
    kept: () => kept,
    /** Saves wait until the returned function is called. */
    hold() {
      let open = () => {};
      gate = new Promise((done) => {
        open = done;
      });
      return open;
    },
    async send(fields: Partial<TaskFields>) {
      sent.push(fields);
      await gate;
      const fail = fails.shift();
      if (fail === 'refused') throw new Error('refused');
      kept = { ...kept, ...fields };
      if (fail === 'lost') throw new Error('lost');
      return { ...kept };
    },
  };
}
const saverOf = (store: ReturnType<typeof aStore>) =>
  new TaskSaver(TASK, store.send, () => {});

describe('the saver of an open task', () => {
  test('sends only what was changed', async () => {
    const store = aStore();
    const saver = saverOf(store);
    saver.write({ name: 'Buy green tea' }, true);
    saver.write({ priority: 'high' });
    expect(await saver.flush()).toBe(true);
    expect(store.sent).toEqual([{ name: 'Buy green tea', priority: 'high' }]);
    expect(saver.state.waits).toBe(false);
  });

  test('saves what is written while a save runs', async () => {
    const store = aStore();
    const saver = saverOf(store);
    const open = store.hold();
    saver.write({ name: 'One' });
    const first = saver.flush();
    await Promise.resolve();
    saver.write({ name: 'Two' }, true);
    open();
    await first;
    expect(await saver.flush()).toBe(true);
    expect(store.kept().name).toBe('Two');
  });

  test('sends a field again when its answer got lost, also if it is back to the first words', async () => {
    const store = aStore();
    store.fails.push('lost');
    const saver = saverOf(store);
    saver.write({ name: 'Another' });
    expect(await saver.flush()).toBe(false);
    saver.write({ name: TASK.name });
    expect(saver.state.waits).toBe(true);
    expect(await saver.flush()).toBe(true);
    expect(store.kept().name).toBe(TASK.name);
  });

  test('tries what failed again only when asked to', async () => {
    const store = aStore();
    store.fails.push('refused');
    const saver = saverOf(store);
    saver.write({ description: 'Two boxes' });
    expect(await saver.flush()).toBe(false);
    expect(await saver.flush()).toBe(false);
    expect(store.sent).toHaveLength(1);
    expect(await saver.flush(true)).toBe(true);
    expect(store.kept().description).toBe('Two boxes');
  });

  test('keeps a text that is too long, and saves the rest', async () => {
    const store = aStore();
    const saver = saverOf(store);
    const long = 'x'.repeat(ROOM.name + 1);
    saver.write({ name: long, priority: 'low' });
    expect(await saver.flush()).toBe(false);
    expect(store.sent).toEqual([{ priority: 'low' }]);
    expect(saver.fields.name).toBe(long);
    saver.write({ name: 'Short' });
    expect(await saver.flush()).toBe(true);
  });

  test('never saves an empty name', async () => {
    const store = aStore();
    const saver = saverOf(store);
    saver.write({ name: '  ' });
    expect(await saver.flush()).toBe(true);
    expect(store.sent).toEqual([]);
  });

  test('takes a newer task only when nothing waits', async () => {
    const store = aStore();
    const saver = saverOf(store);
    expect(saver.follow({ ...TASK, name: 'Elsewhere' })).toBe(true);
    expect(saver.fields.name).toBe('Elsewhere');
    saver.write({ name: 'Mine' }, true);
    expect(saver.follow({ ...TASK, name: 'Again' })).toBe(false);
    expect(saver.fields.name).toBe('Mine');
    await saver.stop();
  });

  test('saves nothing after it was stopped', async () => {
    const store = aStore();
    const saver = saverOf(store);
    saver.write({ name: 'Gone' }, true);
    await saver.stop();
    expect(await saver.flush(true)).toBe(false);
    expect(store.sent).toEqual([]);
  });
});
