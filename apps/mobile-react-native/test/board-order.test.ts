import type { BoardTask, TaskList } from '../src/data/task-api';
import { inBoardOrder, inListOrder } from '../src/state/board-order';

const list = (id: string, status: string, position: number): TaskList => ({
  id,
  name: id,
  status,
  position,
});
const task = (id: string, listId: string, extra: Partial<BoardTask> = {}) => ({
  id,
  listId,
  title: id,
  priority: null,
  endDate: null,
  assignees: [],
  labels: [],
  sortKey: null,
  createdAt: null,
  completedAt: null,
  closedAt: null,
  ...extra,
});
const day = (date: number) => new Date(2026, 0, date);
const ids = (rows: readonly { id: string }[]) => rows.map(({ id }) => id);

test('lists go by status, then by position', () => {
  const lists = [
    list('closed', 'closed', 0),
    list('odd', 'unheard-of', 0),
    list('second', 'active', 2),
    list('done', 'done', 1),
    list('first', 'active', 1),
    list('todo', 'not_started', 9),
  ];
  expect(ids(inBoardOrder(lists))).toEqual([
    'todo',
    'first',
    'second',
    'done',
    'closed',
    'odd',
  ]);
});

test('open tasks go by their place, then the oldest first', () => {
  const lists = [list('l', 'active', 0)];
  const tasks = [
    task('new', 'l', { createdAt: day(3) }),
    task('old', 'l', { createdAt: day(1) }),
    task('b', 'l', { sortKey: 2000, createdAt: day(1) }),
    task('a', 'l', { sortKey: 1000, createdAt: day(2) }),
  ];
  expect(ids(inListOrder(tasks, lists))).toEqual(['a', 'b', 'old', 'new']);
});

test.each([
  ['done', 'completedAt'],
  ['closed', 'closedAt'],
] as const)('%s tasks go by %s, the latest first', (status, key) => {
  const lists = [list('l', status, 0)];
  const tasks = [
    task('none', 'l', { sortKey: 1 }),
    task('early', 'l', { sortKey: 2, [key]: day(1) }),
    task('late', 'l', { sortKey: 3, [key]: day(2) }),
  ];
  expect(ids(inListOrder(tasks, lists))).toEqual(['late', 'early', 'none']);
});
