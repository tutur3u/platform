import { expect, test } from 'bun:test';
import { Adder } from '../src/ui/routes/own-tasks/adder';
import type {
  NewFields,
  Task,
  TaskFields,
} from '../src/ui/routes/own-tasks/calls';

const fields = (name: string): TaskFields => ({
  ...{ name, description: '', list: 'a' },
  ...{ priority: null, start: null, end: null },
});
/** A store that keeps what arrives. The first answers get lost if the test says so. */
function aStore(lost = 0) {
  const kept = new Map<string, Task>();
  return {
    kept,
    parents: [] as (string | null | undefined)[],
    async add(
      _place: string | null,
      id: string,
      given: NewFields,
      parent?: string | null
    ) {
      this.parents.push(parent);
      const task = kept.get(id) ?? {
        ...{ ...given, id, completed: null, deleted_at: null },
        // As the store does: without a list, it goes to the one of its task.
        list: given.list ?? 'of the parent',
      };
      kept.set(id, task);
      if (lost-- > 0) throw new Error('no answer');
      return task;
    },
    async change(
      _place: string | null,
      id: string,
      given: Partial<TaskFields>
    ) {
      const task = { ...kept.get(id), ...given } as Task;
      kept.set(id, task);
      return task;
    },
  };
}
const names = (store: ReturnType<typeof aStore>) =>
  [...store.kept.values()].map(({ name }) => name);

test('two tasks get two IDs', async () => {
  const store = aStore();
  const adder = new Adder(store);
  await adder.add(null, fields('One'));
  await adder.add(null, fields('Two'));
  expect(names(store)).toEqual(['One', 'Two']);
});

test('a try after a lost answer adds no second task, and the last words count', async () => {
  const store = aStore(1);
  const adder = new Adder(store);
  await expect(adder.add(null, fields('Buy tea'))).rejects.toThrow('no answer');
  await adder.add(null, fields('Buy green tea'));
  expect(names(store)).toEqual(['Buy green tea']);
});

test('a subtask names its task, and goes to its list unless another one is named', async () => {
  const store = aStore();
  const adder = new Adder(store);
  const cups = { ...fields('Buy cups'), list: null };
  const added = await adder.add(null, cups, 'the party');
  expect(store.parents).toEqual(['the party']);
  expect(added.list).toBe('of the parent');
  expect([...store.kept.values()][0]?.list).toBe('of the parent');
  // Whoever names another list gets that one.
  const other = await adder.add(null, fields('Buy tea'), 'the party');
  expect(other.list).toBe('a');
});
