import {
  DEFAULT_BOARD_VIEW_SETTINGS,
  EMPTY_BOARD_DETAIL_FILTERS,
  filterBoardTasks,
  filterTasksForListView,
  getListViewVisibleLists,
  getVisibleKanbanLists,
  groupTasksByListId,
  hasAdvancedTaskFilters,
  sortDoneOrClosedListTasks,
  sortListViewTasks,
  type TaskBoardDetailFilters,
  type TaskBoardList,
  type TaskBoardTask,
} from '../index';

function makeList(overrides: Partial<TaskBoardList> = {}): TaskBoardList {
  return {
    id: 'l-act',
    boardId: 'b-1',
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
    id: 't-1',
    listId: 'l-act',
    displayNumber: 1,
    sortKey: null,
    isPersonalExternal: false,
    name: 'Default Task',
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

describe('board-detail filtering, search, and grouping', () => {
  const lists = [
    makeList({ id: 'l-doc', status: 'documents', name: 'Specs' }),
    makeList({ id: 'l-act', status: 'active', name: 'Doing' }),
    makeList({ id: 'l-done', status: 'done', name: 'Done' }),
    makeList({ id: 'l-closed', status: 'closed', name: 'Closed' }),
  ];

  const tasks = [
    makeTask({
      id: 't-doc',
      listId: 'l-doc',
      name: 'Tài liệu thiết kế',
      priority: 'low',
    }),
    makeTask({
      id: 't-open',
      listId: 'l-act',
      name: 'Kiểm thử thanh toán',
      priority: null,
      assigneeIds: ['u-1', 'u-2'],
      labelIds: ['lbl-1'],
      projectIds: ['proj-1'],
    }),
    makeTask({
      id: 't-dated',
      listId: 'l-act',
      name: 'Deploy release',
      priority: 'critical',
      startDate: new Date('2026-06-02T00:00:00.000Z'),
      assigneeIds: ['u-2'],
      labelIds: ['lbl-2'],
    }),
    makeTask({
      id: 't-finished',
      listId: 'l-act',
      name: 'Finished in active',
      completed: true,
    }),
    makeTask({
      id: 't-done',
      listId: 'l-done',
      name: 'Done item',
      completedAt: new Date('2026-06-02T00:00:00.000Z'),
    }),
    makeTask({
      id: 't-closed',
      listId: 'l-closed',
      name: 'Closed item',
      closedAt: new Date('2026-06-03T00:00:00.000Z'),
    }),
  ];

  test('searches name and description index with Vietnamese accents', () => {
    const descIndex = {
      't-dated': 'kiểm tra tích hợp ngân hàng',
    };
    const matched = filterBoardTasks(
      tasks,
      lists,
      EMPTY_BOARD_DETAIL_FILTERS,
      '  KIỂM ',
      descIndex
    );
    expect(matched.map((t) => t.id)).toEqual(['t-open', 't-dated']);
  });

  test('combines filters with AND across dimensions and OR within each set; null priority matches normal', () => {
    const filters: TaskBoardDetailFilters = {
      listIds: new Set(['l-act', 'l-doc']),
      statuses: new Set(['ACTIVE']),
      priorities: new Set(['NORMAL', 'critical']),
      assigneeIds: new Set(['u-1']),
      labelIds: new Set(['lbl-1', 'lbl-9']),
      projectIds: new Set(['proj-1']),
      undatedOnly: true,
    };
    expect(hasAdvancedTaskFilters(filters)).toBe(true);
    expect(hasAdvancedTaskFilters(EMPTY_BOARD_DETAIL_FILTERS)).toBe(false);

    const matched = filterBoardTasks(tasks, lists, filters, '');
    expect(matched.map((t) => t.id)).toEqual(['t-open']);
  });

  test('groups tasks into lists preserving task order', () => {
    const grouped = groupTasksByListId(tasks);
    expect(Object.keys(grouped).sort()).toEqual([
      'l-act',
      'l-closed',
      'l-doc',
      'l-done',
    ]);
    expect(grouped['l-act']?.map((t) => t.id)).toEqual([
      't-open',
      't-dated',
      't-finished',
    ]);
  });

  test('hides documents, done, closed, and finished tasks by default in list view and keeps unknown-list open tasks', () => {
    const unknownListTask = makeTask({ id: 't-orphan', listId: 'l-missing' });
    const allTasks = [...tasks, unknownListTask];

    expect(
      getListViewVisibleLists(
        lists,
        EMPTY_BOARD_DETAIL_FILTERS,
        DEFAULT_BOARD_VIEW_SETTINGS
      ).map((l) => l.id)
    ).toEqual(['l-act']);

    const defaultVisible = filterTasksForListView(
      allTasks,
      lists,
      EMPTY_BOARD_DETAIL_FILTERS,
      DEFAULT_BOARD_VIEW_SETTINGS
    );
    expect(defaultVisible.map((t) => t.id)).toEqual([
      't-open',
      't-dated',
      't-orphan',
    ]);

    // Enabling showCompleted reveals done/closed and finished tasks, while documents remain hidden without explicit filter.
    const withCompleted = filterTasksForListView(
      allTasks,
      lists,
      EMPTY_BOARD_DETAIL_FILTERS,
      { ...DEFAULT_BOARD_VIEW_SETTINGS, showCompleted: true }
    );
    expect(withCompleted.map((t) => t.id)).toEqual([
      't-open',
      't-dated',
      't-finished',
      't-done',
      't-closed',
      't-orphan',
    ]);

    // Explicit status filter overrides default hiding of documents and terminal lists.
    const explicitFilter: TaskBoardDetailFilters = {
      ...EMPTY_BOARD_DETAIL_FILTERS,
      statuses: new Set(['documents', 'done']),
    };
    expect(
      getListViewVisibleLists(
        lists,
        explicitFilter,
        DEFAULT_BOARD_VIEW_SETTINGS
      ).map((l) => l.id)
    ).toEqual(['l-doc', 'l-act', 'l-done', 'l-closed']);
    const explicitTasks = filterTasksForListView(
      filterBoardTasks(allTasks, lists, explicitFilter, ''),
      lists,
      explicitFilter,
      DEFAULT_BOARD_VIEW_SETTINGS
    );
    expect(explicitTasks.map((t) => t.id)).toEqual(['t-doc', 't-done']);
  });

  test('hides known-empty kanban lists unless all lists would be hidden', () => {
    const l1 = makeList({ id: 'l1', taskCount: 0 });
    const l2 = makeList({ id: 'l2', taskCount: 0 });
    const l3 = makeList({ id: 'l3', taskCount: null });

    // All empty -> fallback keeps all columns so the user can create tasks.
    expect(
      getVisibleKanbanLists([l1, l2], {}, DEFAULT_BOARD_VIEW_SETTINGS).map(
        (l) => l.id
      )
    ).toEqual(['l1', 'l2']);

    // Unknown taskCount (null) is not known-empty; l1 is hidden while l3 remains visible.
    expect(
      getVisibleKanbanLists([l1, l3], {}, DEFAULT_BOARD_VIEW_SETTINGS).map(
        (l) => l.id
      )
    ).toEqual(['l3']);

    // hideEmptyLists: false keeps all columns.
    expect(
      getVisibleKanbanLists(
        [l1, l3],
        {},
        { ...DEFAULT_BOARD_VIEW_SETTINGS, hideEmptyLists: false }
      ).map((l) => l.id)
    ).toEqual(['l1', 'l3']);
  });
});

describe('board-detail list view sorting', () => {
  test('always sorts closed tasks after open tasks in both directions', () => {
    const openLow = makeTask({
      id: 'open-low',
      priority: 'low',
      name: 'Zebra',
    });
    const openCrit = makeTask({
      id: 'open-crit',
      priority: 'critical',
      name: 'Alpha',
    });
    const closedCrit = makeTask({
      id: 'closed-crit',
      priority: 'critical',
      name: 'AAA',
      closedAt: new Date('2026-06-05T00:00:00.000Z'),
    });

    const byPriorityDesc = sortListViewTasks([closedCrit, openLow, openCrit], {
      field: 'priority',
      ascending: false,
    });
    expect(byPriorityDesc.map((t) => t.id)).toEqual([
      'open-crit',
      'open-low',
      'closed-crit',
    ]);

    const byNameAsc = sortListViewTasks([closedCrit, openLow, openCrit], {
      field: 'name',
      ascending: true,
    });
    expect(byNameAsc.map((t) => t.id)).toEqual([
      'open-crit',
      'open-low',
      'closed-crit',
    ]);
  });

  test('sorts by assignees count, end_date, start_date, and done/closed list timestamps', () => {
    const t0 = makeTask({
      id: 't0',
      endDate: null,
      assignees: [],
      completedAt: new Date('2026-06-01T00:00:00.000Z'),
      closedAt: new Date('2026-06-01T00:00:00.000Z'),
    });
    const t2 = makeTask({
      id: 't2',
      endDate: new Date('2026-06-10T00:00:00.000Z'),
      assignees: [
        { id: 'u1', displayName: null, email: null, avatarUrl: null },
        { id: 'u2', displayName: null, email: null, avatarUrl: null },
      ],
      completedAt: new Date('2026-06-05T00:00:00.000Z'),
      closedAt: new Date('2026-06-02T00:00:00.000Z'),
    });
    const t1 = makeTask({
      id: 't1',
      endDate: new Date('2026-06-03T00:00:00.000Z'),
      assignees: [
        { id: 'u1', displayName: null, email: null, avatarUrl: null },
      ],
      completedAt: null,
      closedAt: null,
    });

    // Sort within one status so closed-last ordering cannot mask the field order.
    const open = [t1, t0, t2].map((task) => ({
      ...task,
      closedAt: null,
      startDate: task.endDate,
    }));
    expect(
      sortListViewTasks(open, { field: 'assignees', ascending: false }).map(
        (t) => t.id
      )
    ).toEqual(['t2', 't1', 't0']);
    for (const field of ['end_date', 'start_date'] as const) {
      expect(
        sortListViewTasks(open, { field, ascending: true }).map((t) => t.id)
      ).toEqual(['t0', 't1', 't2']);
    }
    expect(
      sortListViewTasks([t0, t2, t1], {
        field: 'assignees',
        ascending: false,
      }).map((t) => t.id)
    ).toEqual(['t1', 't2', 't0']);

    const doneList = makeList({ id: 'ld', status: 'done' });
    const closedList = makeList({ id: 'lc', status: 'closed' });
    expect(
      sortDoneOrClosedListTasks(doneList, [t0, t1, t2]).map((t) => t.id)
    ).toEqual(['t2', 't0', 't1']);
    expect(
      sortDoneOrClosedListTasks(closedList, [t0, t1, t2]).map((t) => t.id)
    ).toEqual(['t2', 't0', 't1']);
  });
});
