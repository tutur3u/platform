import { afterAll, beforeAll, expect, test } from 'bun:test';
import {
  addPlace,
  type Counts,
  MOST,
  type TaskRow,
} from '../src/ui/routes/own-tasks/calls';
import { compare, compared } from '../src/ui/routes/own-tasks/compare';
import { tasksIn } from '../src/ui/routes/own-tasks/workspace';
import type { Fields, Page, Read, Row } from '../../src/shared/places/contract';

const row = (id: string, more: Partial<TaskRow> = {}): TaskRow => ({
  ...{ id, name: id, list: 'home', priority: null },
  ...{ start: null, end: null, completed: null },
  ...more,
});
const side = (
  open: TaskRow[],
  done: TaskRow[] = [],
  counts: Partial<Counts> = {}
) => ({ open, done, counts: { open: open.length, done: done.length, ...counts } });
const NOON = new Date(2027, 0, 4, 12).getTime();
const NIGHT = new Date(2027, 0, 4, 23, 59, 59, 999).getTime();

test('counts what is new, what is there already and what is unclear', () => {
  const mac = side(
    [
      row('Tea', { end: NOON }),
      row('Milk'),
      row('Bread', { end: NOON }),
      row('Moved before'),
      row('Trip', { subtasks: 1 }),
      row('Part of Trip', { parent: 'Trip' }),
    ],
    [row('Old', { completed: 5 })]
  );
  const there = side(
    [
      row('x', { name: '  tea ', end: NIGHT }),
      row('y', { name: 'Bread' }),
      // Somebody gave it another name since. It is still the same task.
      row('Moved before', { name: 'Trip' }),
    ],
    [row('z', { name: 'MILK', completed: 5 })]
  );
  expect(compare(mac, there)).toEqual({
    ...{ goes: 1, there: 1, family: 2, done: 1 },
    ...{ isPart: false, isLoading: false },
    unclear: [
      { ...{ id: 'Tea', name: 'Tea' }, end: NOON, completed: null, isDoneThere: false },
      { ...{ id: 'Milk', name: 'Milk' }, end: null, completed: null, isDoneThere: true },
    ],
  });
});

test('one task there stands for one on this Mac only', () => {
  const twice = [row('1', { name: 'Tea' }), row('2', { name: 'Tea' })];
  const { goes, unclear } = compare(
    side(twice),
    side([row('x', { name: 'Tea' })])
  );
  expect([goes, unclear.length]).toEqual([1, 1]);
});

test('the same letters written in another way are the same name', () => {
  const name = 'Họp nhóm';
  const mac = side([row('1', { name: name.normalize('NFD') })]);
  expect(compare(mac, side([row('x', { name })])).unclear).toHaveLength(1);
});

test('says that the numbers are not complete', () => {
  const [some, more] = [side([row('1')]), side([row('1')], [], { open: 2_001 })];
  expect(compare(some, some).isPart).toBe(false);
  expect(compare(more, some).isPart).toBe(true);
  expect(compare(some, more).isPart).toBe(true);
  expect(compare(some, side([], [], { isPart: true })).isPart).toBe(true);
  // Nobody has counted the finished ones, and no more than these came.
  const full = Array.from({ length: MOST }, (_, n) => row(`d${n}`));
  expect(compare(some, side([], full, { done: undefined })).isPart).toBe(true);
  expect(compare(some, side([], [], { done: undefined })).isPart).toBe(false);
});

const calls: string[] = [];
const before = Object.getOwnPropertyDescriptor(globalThis, 'window');
beforeAll(() => {
  const tuturuuu = {
    async call(name: string) {
      calls.push(name);
      const value = name === 'counts' ? { open: 0, done: 0 } : [];
      return { ok: true, value };
    },
  };
  Object.defineProperty(globalThis, 'window', {
    ...{ configurable: true, value: { tuturuuu } },
  });
});
afterAll(() => {
  if (before) Object.defineProperty(globalThis, 'window', before);
  else Reflect.deleteProperty(globalThis, 'window');
});

test('only reads, on both sides', async () => {
  const asked: string[] = [];
  const remove = addPlace('w', {
    async ask(name) {
      asked.push(name);
      return name === 'counts' ? { open: 0, done: 0 } : [];
    },
    renew() {},
  });
  await compared('w');
  remove();
  expect(calls.sort()).toEqual(['counts', 'tasks', 'tasks']);
  expect(asked.sort()).toEqual(['counts', 'tasks', 'tasks']);
});

test('a large workspace that comes in parts is counted once it is all there', async () => {
  const OPEN = 1_500;
  const FINISHED = 700;
  const rowOf = (kind: string, id: string, fields: Fields): Row => ({
    ...{ id, kind, fields, seen: '', cannot: {}, locked: {}, inTrash: false },
  });
  const some = (count: number, done: boolean) =>
    Array.from({ length: count }, (_, n) =>
      rowOf('task', `${done}${n}`, {
        ...{ name: `Task ${n}`, board: 'b', list: 'l', priority: null },
        ...{ start: null, end: null, estimate: null, done, finished: null },
      })
    );
  const parts: Record<string, Row[]> = {
    open: some(OPEN, false),
    completed: some(FINISHED, true),
  };
  const list = async (name: string, given: Fields = {}): Promise<Read<Page>> => {
    await new Promise((resolve) => setTimeout(resolve, 1));
    const from = Number(given.from ?? 0);
    const half = parts[String(given.part)] ?? [];
    const rows =
      name === 'boards'
        ? [rowOf('board', 'b', { name: 'Board' })]
        : name === 'lists'
          ? [rowOf('list', 'l', { name: 'List', board: 'b', status: 'active' })]
          : half.slice(from, from + 200);
    // As the app does it: the next part begins with the last entry of this one.
    const end = from + rows.length;
    const next = end < half.length ? String(end - 1) : null;
    return { is: 'here', value: { rows, next } };
  };
  const asker = tasksIn(
    { list } as unknown as Parameters<typeof tasksIn>[0],
    Date.now,
    () => {}
  );
  const remove = addPlace('large', asker);
  try {
    const first = await compared('large');
    // Whatever came first, the numbers say when they are not the last ones.
    if (first.isLoading) expect(first.isPart).toBe(false);
    const isLoading = async () =>
      ((await asker.ask('counts', {})) as Counts).isLoading;
    while (await isLoading()) await new Promise((go) => setTimeout(go, 1));
    const all = await asker.ask('tasks', { show: 'open' });
    expect(all).toHaveLength(OPEN);
    const open = Array.from({ length: 2_000 }, (_, n) =>
      row(`m${n}`, { name: `Task ${n}` })
    );
    const now = compare(side(open), {
      open: all as TaskRow[],
      done: (await asker.ask('tasks', { show: 'done' })) as TaskRow[],
      counts: (await asker.ask('counts', {})) as Counts,
    });
    // 700 names stand there twice, but each of them is one task here.
    expect(now).toMatchObject({ goes: 500, there: 0, isPart: false });
    expect(now.unclear).toHaveLength(1_500);
    expect(now.unclear.some(({ isDoneThere }) => isDoneThere)).toBe(false);
  } finally {
    remove();
    asker.stop();
  }
});
