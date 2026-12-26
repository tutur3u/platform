import {
  canCreateListInStatus,
  compareKanbanTasks,
  computeKanbanPlacementKeys,
  computeListReorderPositions,
  MAX_SORT_KEY,
  nextListPositionForStatus,
  planKanbanTaskMove,
  SORT_KEY_SPACING,
  sortListsByPosition,
  sortListsByStatusOrder,
  sortListsForListView,
  type TaskBoardList,
  type TaskBoardTask,
} from '../index';

function makeList(overrides: Partial<TaskBoardList> = {}): TaskBoardList {
  return {
    id: 'list-1',
    boardId: 'board-1',
    name: 'Active',
    status: 'active',
    color: 'BLUE',
    position: 0,
    archived: false,
    taskCount: 1,
    ...overrides,
  };
}

function makeTask(overrides: Partial<TaskBoardTask> = {}): TaskBoardTask {
  return {
    id: 'task-1',
    listId: 'list-1',
    displayNumber: 1,
    sortKey: null,
    isPersonalExternal: false,
    name: 'Task',
    description: null,
    priority: 'normal',
    completed: false,
    startDate: null,
    endDate: null,
    createdAt: new Date('2026-06-01T10:00:00.000Z'),
    completedAt: null,
    closedAt: null,
    estimationPoints: null,
    assigneeIds: [],
    labelIds: [],
    projectIds: [],
    assignees: [],
    labels: [],
    projects: [],
    ...overrides,
  };
}

describe('board-detail list ordering and layout mutations', () => {
  test('orders lists by status group then position and name tie-breaker', () => {
    const lists = [
      makeList({
        id: 'l-closed',
        status: 'closed',
        position: 0,
        name: 'Closed',
      }),
      makeList({ id: 'l-done', status: 'done', position: 0, name: 'Done' }),
      makeList({ id: 'l-act-b', status: 'active', position: 1, name: 'Beta' }),
      makeList({ id: 'l-act-a', status: 'active', position: 1, name: 'alpha' }),
      makeList({
        id: 'l-act-0',
        status: null,
        position: null,
        name: 'Default',
      }),
      makeList({ id: 'l-doc', status: 'documents', position: 5, name: 'Docs' }),
      makeList({ id: 'l-rev', status: 'review', position: 0, name: 'Review' }),
      makeList({
        id: 'l-ns',
        status: 'not_started',
        position: 0,
        name: 'Todo',
      }),
    ];

    expect(sortListsByStatusOrder(lists).map((l) => l.id)).toEqual([
      'l-doc',
      'l-ns',
      'l-act-0',
      'l-act-a',
      'l-act-b',
      'l-rev',
      'l-done',
      'l-closed',
    ]);

    expect(sortListsForListView(lists).map((l) => l.id)).toEqual([
      'l-act-b',
      'l-act-a',
      'l-act-0',
      'l-rev',
      'l-ns',
      'l-doc',
      'l-done',
      'l-closed',
    ]);
  });

  test('enforces max one closed list and computes reorder and next positions', () => {
    const lists = [
      makeList({ id: 'a1', status: 'active', position: 2, name: 'Two' }),
      makeList({ id: 'a0', status: 'active', position: 0, name: 'Zero' }),
      makeList({ id: 'c1', status: 'closed', position: 0, name: 'Closed' }),
    ];

    expect(canCreateListInStatus(lists, 'closed')).toBe(false);
    expect(canCreateListInStatus(lists, 'closed', 'c1')).toBe(true);
    expect(canCreateListInStatus(lists, 'active')).toBe(true);
    expect(nextListPositionForStatus(lists, 'active')).toBe(3);
    expect(nextListPositionForStatus(lists, 'review')).toBe(0);

    expect(sortListsByPosition(lists).map((l) => l.id)).toEqual([
      'c1',
      'a0',
      'a1',
    ]);
    expect(computeListReorderPositions(lists, 'a1', -1)).toEqual({
      a1: 0,
      a0: 1,
    });
    expect(computeListReorderPositions(lists, 'a0', -1)).toEqual({});
    expect(computeListReorderPositions(lists, 'c1', 1)).toEqual({});
  });
});

describe('board-detail kanban ordering and placement keys', () => {
  test('orders kanban tasks by ascending sortKey with nulls last and createdAt descending', () => {
    const tasks = [
      makeTask({
        id: 'null-old',
        sortKey: null,
        createdAt: new Date('2026-01-01T00:00:00Z'),
      }),
      makeTask({ id: 'k2', sortKey: 200 }),
      makeTask({
        id: 'k1-old',
        sortKey: 100,
        createdAt: new Date('2026-01-01T00:00:00Z'),
      }),
      makeTask({
        id: 'k1-new',
        sortKey: 100,
        createdAt: new Date('2026-06-01T00:00:00Z'),
      }),
      makeTask({
        id: 'null-new',
        sortKey: null,
        createdAt: new Date('2026-05-01T00:00:00Z'),
      }),
    ];

    expect([...tasks].sort(compareKanbanTasks).map((t) => t.id)).toEqual([
      'k1-new',
      'k1-old',
      'k2',
      'null-new',
      'null-old',
    ]);
  });

  test('computes placement keys for empty, first, middle, and last positions', () => {
    expect(computeKanbanPlacementKeys([], 'moved', 0)).toEqual({
      moved: SORT_KEY_SPACING,
    });

    const others = [
      makeTask({ id: 'a', sortKey: 1_000_000 }),
      makeTask({ id: 'b', sortKey: 2_000_000 }),
    ];

    expect(computeKanbanPlacementKeys(others, 'moved', 0)).toEqual({
      moved: 500_000,
    });
    expect(computeKanbanPlacementKeys(others, 'moved', 1)).toEqual({
      moved: 1_500_000,
    });
    expect(computeKanbanPlacementKeys(others, 'moved', 2)).toEqual({
      moved: 3_000_000,
    });
  });

  test('spreads minimal surrounding run on equal or adjacent neighbour sortKeys', () => {
    const equalNeighbours = [
      makeTask({ id: 'a', sortKey: 10 }),
      makeTask({ id: 'b', sortKey: 10 }),
      makeTask({ id: 'c', sortKey: 20 }),
    ];
    expect(computeKanbanPlacementKeys(equalNeighbours, 'moved', 1)).toEqual({
      moved: 13,
      b: 16,
    });

    const adjacent = [
      makeTask({ id: 'a', sortKey: 100 }),
      makeTask({ id: 'b', sortKey: 101 }),
    ];
    expect(computeKanbanPlacementKeys(adjacent, 'moved', 1)).toEqual({
      moved: 100 + SORT_KEY_SPACING,
      b: 100 + 2 * SORT_KEY_SPACING,
    });

    const atCeiling = [
      makeTask({ id: 'a', sortKey: MAX_SORT_KEY }),
      makeTask({ id: 'b', sortKey: MAX_SORT_KEY }),
    ];
    expect(computeKanbanPlacementKeys(atCeiling, 'moved', 2)).toEqual({
      a: SORT_KEY_SPACING,
      b: 2 * SORT_KEY_SPACING,
      moved: 3 * SORT_KEY_SPACING,
    });
  });

  test('numbers only unkeyed predecessors when inserting among null-key tasks', () => {
    const others = [
      makeTask({ id: 'a', sortKey: 100 }),
      makeTask({ id: 'b', sortKey: null }),
      makeTask({ id: 'c', sortKey: null }),
    ];
    expect(computeKanbanPlacementKeys(others, 'moved', 2)).toEqual({
      b: 100 + SORT_KEY_SPACING,
      moved: 100 + 2 * SORT_KEY_SPACING,
    });
  });

  test('plans task moves, skips no-ops, and filters personal external sortKeys to self', () => {
    const taskA = makeTask({ id: 'a', listId: 'l1', sortKey: 1_000_000 });
    const taskB = makeTask({ id: 'b', listId: 'l1', sortKey: 2_000_000 });

    expect(
      planKanbanTaskMove({
        task: taskA,
        sourceListId: 'l1',
        targetListId: 'l1',
        targetListTasks: [taskA, taskB],
        positionCard: false,
      })
    ).toBeNull();

    expect(
      planKanbanTaskMove({
        task: taskA,
        sourceListId: 'l1',
        targetListId: 'l2',
        targetListTasks: [],
        positionCard: true,
      })
    ).toEqual({
      targetListId: 'l2',
      targetIndex: 0,
      sortKeys: {},
      previousTaskId: null,
      nextTaskId: null,
    });

    const externalTask = makeTask({
      id: 'ext',
      listId: 'l1',
      isPersonalExternal: true,
    });
    const tight = [
      makeTask({ id: 'x', listId: 'l2', sortKey: 10 }),
      makeTask({ id: 'y', listId: 'l2', sortKey: 10 }),
      makeTask({ id: 'z', listId: 'l2', sortKey: 20 }),
    ];
    const plan = planKanbanTaskMove({
      task: externalTask,
      sourceListId: 'l1',
      targetListId: 'l2',
      targetListTasks: tight,
      beforeTaskId: 'y',
      positionCard: true,
    });
    expect(plan).toEqual({
      targetListId: 'l2',
      targetIndex: 1,
      sortKeys: { ext: 13 },
      previousTaskId: 'x',
      nextTaskId: 'y',
    });
  });
});
