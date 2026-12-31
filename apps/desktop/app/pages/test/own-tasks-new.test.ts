import { expect, test } from 'bun:test';
import { Adder } from '../src/ui/routes/own-tasks/adder';
import type { Added, List, NewFields } from '../src/ui/routes/own-tasks/calls';
import { goesTo, NewTask } from '../src/ui/routes/own-tasks/new-task';

const list = (id: string, status = 'not_started'): List => ({
  ...{ id, name: id, status, colour: 'BLUE', open: 0 },
});
const LISTS = [list('done', 'done'), list('home'), list('work')];

/** The page with a store behind it that keeps what arrives. */
function aPage() {
  const kept = new Map<string, Added>();
  const store = { asked: 0, lost: 0, wait: Promise.resolve() };
  const fresh = new NewTask(
    new Adder({
      async add(_place, id, given: NewFields) {
        store.asked += 1;
        await store.wait;
        const task = kept.get(id) ?? {
          ...{ ...given, id, completed: null, deleted_at: null },
          list: given.list ?? 'made by the app',
        };
        kept.set(id, task);
        if (store.lost-- > 0) throw new Error('no answer');
        return task;
      },
      async change(_place, id, given) {
        const task = { ...kept.get(id), ...given } as Added;
        kept.set(id, task);
        return task;
      },
    })
  );
  const told: string[] = [];
  const add = (shown?: string, lists: List[] | undefined = LISTS) =>
    fresh.add({
      ...{ place: null, lists, shown },
      added: ({ name }) => told.push(name),
    });
  const all = () => [...kept.values()].map(({ name, list }) => [name, list]);
  return { add, all, fresh, store, told };
}

test('what was begun is added from every view, and to the list where it was begun', async () => {
  // Done, the trash and the field for a new list show no list at all.
  const { add, all, fresh, told } = aPage();
  fresh.write({ name: 'Buy tea' }, 'work');
  expect(fresh.isWaiting).toBe(true);
  expect(await add()).toBe(true);
  expect(all()).toEqual([['Buy tea', 'work']]);
  expect(told).toEqual(['Buy tea']);
  expect(fresh.isWaiting).toBe(false);
  expect(fresh.state().draft.name).toBe('');
  // Nothing is left, so whoever wants to go can go.
  expect(await add()).toBe(true);
  expect(all()).toHaveLength(1);
});

test('nobody leaves before a task that can’t be added yet is dealt with', async () => {
  const { all, add, fresh, store } = aPage();
  fresh.write({ name: 'x'.repeat(100_000) }, 'home');
  expect(await add()).toBe(false);
  fresh.write({ name: 'Buy tea' });
  // The app is locked, or the lists have not come yet.
  const unknown = { place: null, lists: undefined, added() {} };
  expect(await fresh.add(unknown)).toBe(false);
  expect(store.asked).toBe(0);
  expect(fresh.state().draft.name).toBe('Buy tea');
  expect(await add()).toBe(true);
  expect(all()).toEqual([['Buy tea', 'home']]);
});

test('after a lost answer the warning stays, and another try adds no second task', async () => {
  const { all, add, fresh, store, told } = aPage();
  store.lost = 1;
  fresh.write({ name: 'Buy tea' }, 'home');
  expect(await add('home')).toBe(false);
  expect(fresh.state().failure).toBeInstanceOf(Error);
  expect(fresh.state().draft.name).toBe('Buy tea');
  expect(told).toEqual([]);
  // The person looks at the trash and tries again from there.
  expect(await add()).toBe(true);
  expect(all()).toEqual([['Buy tea', 'home']]);
  expect(fresh.state().failure).toBeUndefined();
  expect(told).toEqual(['Buy tea']);
});

test('whoever asks while it is on its way waits for the same answer', async () => {
  const { all, add, fresh, store } = aPage();
  let arrive = () => {};
  store.wait = new Promise((resolve) => {
    arrive = resolve;
  });
  fresh.write({ name: 'Buy tea' }, 'home');
  const both = [add('home'), add()];
  expect(fresh.state().isAdding).toBe(true);
  // It can't change under way: this would be neither added nor kept.
  fresh.write({ name: 'Buy tea and cups' });
  expect(fresh.state().draft.name).toBe('Buy tea');
  arrive();
  expect(await Promise.all(both)).toEqual([true, true]);
  expect(store.asked).toBe(1);
  expect(all()).toEqual([['Buy tea', 'home']]);
});

test('an emptied field begins another task, with its own list', async () => {
  const { all, add, fresh, store } = aPage();
  store.lost = 1;
  fresh.write({ name: 'Buy tea' }, 'home');
  expect(await add('home')).toBe(false);
  fresh.write({ name: '' }, 'home');
  expect(fresh.state().failure).toBeUndefined();
  expect(fresh.isWaiting).toBe(false);
  fresh.write({ name: 'Call Anna' }, 'work');
  expect(await add('work')).toBe(true);
  // The first one had arrived, and the second one is no change of it.
  expect(all()).toEqual([
    ['Buy tea', 'home'],
    ['Call Anna', 'work'],
  ]);
});

test('a new task goes to the chosen list, then where it was begun, then to the first open one', () => {
  const { draft } = new NewTask().state();
  const both = { ...draft, list: 'work', begun: 'home' };
  expect(goesTo(both, LISTS, 'done')).toBe('work');
  expect(goesTo({ ...both, list: null }, LISTS, 'work')).toBe('home');
  // A list that is gone meanwhile counts no more.
  expect(goesTo({ ...both, list: 'gone' }, LISTS)).toBe('home');
  expect(goesTo({ ...both, list: null, begun: 'gone' }, LISTS)).toBe('home');
  expect(goesTo(draft, LISTS, 'work')).toBe('work');
  expect(goesTo(draft, [])).toBeUndefined();
});

test('the first task of all is added before there is any list', async () => {
  const { all, add, fresh } = aPage();
  fresh.write({ name: 'Buy tea' });
  expect(await add(undefined, [])).toBe(true);
  expect(all()).toEqual([['Buy tea', 'made by the app']]);
});
