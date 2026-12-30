import {
  buildTaskListDateGroups,
  getTaskDueDateLabel,
  getTaskPriorityMeta,
  getTimeUntilNextDayMs,
  isTaskOverdue,
  parseTaskPriority,
  resolveTaskPriority,
  taskEndOfDayInZone,
  taskPriorityRank,
  taskStartOfDayInZone,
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

describe('board-detail priority and timezone due date labels', () => {
  test('maps priorities, unknown fallback, and ranks accurately', () => {
    expect(parseTaskPriority(' CRITICAL ')).toBe('critical');
    expect(parseTaskPriority('unknown')).toBeNull();
    expect(resolveTaskPriority(null)).toBe('normal');

    expect(taskPriorityRank('critical')).toBe(4);
    expect(taskPriorityRank('high')).toBe(3);
    expect(taskPriorityRank('normal')).toBe(2);
    expect(taskPriorityRank('low')).toBe(1);
    expect(taskPriorityRank(null)).toBe(0);
    expect(taskPriorityRank('invalid')).toBe(0);

    expect(getTaskPriorityMeta('critical')).toEqual({
      level: 'critical',
      rank: 4,
      labelKey: 'tasksPriorityUrgent',
      tone: 'red',
      emphasized: true,
    });
    expect(getTaskPriorityMeta(undefined)).toEqual({
      level: 'normal',
      rank: 2,
      labelKey: 'tasksPriorityMedium',
      tone: 'yellow',
      emphasized: false,
    });
  });

  test('computes overdue, today, tomorrow, and later across negative and positive zones', () => {
    const now = new Date('2026-12-25T03:00:00.000Z');
    const dueEarlyUtc = new Date('2026-12-24T17:30:00.000Z');

    expect(isTaskOverdue(dueEarlyUtc, now, 'Asia/Ho_Chi_Minh')).toBe(false);
    expect(getTaskDueDateLabel(dueEarlyUtc, now, 'Asia/Ho_Chi_Minh')).toEqual({
      kind: 'today',
      day: { year: 2026, month: 12, day: 25 },
      dayOffset: 0,
      isOverdue: false,
      isYesterday: false,
    });

    const dueYesterdayHcm = new Date('2026-12-24T16:59:59.000Z');
    expect(
      getTaskDueDateLabel(dueYesterdayHcm, now, 'Asia/Ho_Chi_Minh')
    ).toEqual({
      kind: 'overdue',
      day: { year: 2026, month: 12, day: 24 },
      dayOffset: -1,
      isOverdue: true,
      isYesterday: true,
    });
    expect(
      getTaskDueDateLabel(dueYesterdayHcm, now, 'America/New_York')
    ).toEqual({
      kind: 'today',
      day: { year: 2026, month: 12, day: 24 },
      dayOffset: 0,
      isOverdue: false,
      isYesterday: false,
    });

    const nye = new Date('2027-01-01T05:00:00.000Z');
    const jan1La = taskEndOfDayInZone(
      { year: 2027, month: 1, day: 1 },
      'America/Los_Angeles'
    );
    const jan2La = taskEndOfDayInZone(
      { year: 2027, month: 1, day: 2 },
      'America/Los_Angeles'
    );
    expect(getTaskDueDateLabel(jan1La, nye, 'America/Los_Angeles')?.kind).toBe(
      'tomorrow'
    );
    expect(getTaskDueDateLabel(jan2La, nye, 'America/Los_Angeles')).toEqual({
      kind: 'later',
      day: { year: 2027, month: 1, day: 2 },
      dayOffset: 2,
      isOverdue: false,
      isYesterday: false,
    });

    const feb28 = new Date('2024-02-28T12:00:00.000Z');
    const feb29 = new Date('2024-02-29T23:59:59.000Z');
    expect(getTaskDueDateLabel(feb29, feb28, 'UTC')).toEqual({
      kind: 'tomorrow',
      day: { year: 2024, month: 2, day: 29 },
      dayOffset: 1,
      isOverdue: false,
      isYesterday: false,
    });
  });

  test('computes day boundaries and time-until-next-day across DST spring-forward and fall-back', () => {
    const springMidnight = taskStartOfDayInZone(
      { year: 2026, month: 3, day: 8 },
      'America/New_York'
    );
    expect(springMidnight.toISOString()).toBe('2026-03-08T05:00:00.000Z');
    expect(getTimeUntilNextDayMs(springMidnight, 'America/New_York')).toBe(
      23 * 3_600_000
    );

    const fallMidnight = taskStartOfDayInZone(
      { year: 2026, month: 11, day: 1 },
      'America/New_York'
    );
    expect(fallMidnight.toISOString()).toBe('2026-11-01T04:00:00.000Z');
    expect(getTimeUntilNextDayMs(fallMidnight, 'America/New_York')).toBe(
      25 * 3_600_000
    );

    // Midnight spring-forward in Asia/Beirut (2026-03-29 00:00 -> 01:00+03) must stay on Mar 29.
    const beirutSpringMidnight = taskStartOfDayInZone(
      { year: 2026, month: 3, day: 29 },
      'Asia/Beirut'
    );
    expect(beirutSpringMidnight.toISOString()).toBe('2026-03-28T22:00:00.000Z');
  });

  test('buckets tasks into overdue, today, upcoming, and noDate honoring list deadline suppression', () => {
    const activeList = makeList({ id: 'l-act', status: 'active' });
    const reviewList = makeList({ id: 'l-rev', status: 'review' });
    const doneList = makeList({ id: 'l-done', status: 'done' });
    const now = new Date('2026-12-25T03:00:00.000Z');
    const zone = 'Asia/Ho_Chi_Minh';

    const tasks = [
      makeTask({
        id: 't-overdue',
        listId: 'l-act',
        endDate: new Date('2026-12-24T16:59:59.000Z'),
      }),
      makeTask({
        id: 't-review-past',
        listId: 'l-rev',
        endDate: new Date('2026-12-24T16:59:59.000Z'),
      }),
      makeTask({
        id: 't-done-today',
        listId: 'l-done',
        endDate: new Date('2026-12-25T16:59:59.000Z'),
      }),
      makeTask({
        id: 't-done-today-with-start',
        listId: 'l-done',
        startDate: new Date('2026-12-24T17:00:00.000Z'),
        endDate: new Date('2026-12-25T16:59:59.000Z'),
      }),
      makeTask({
        id: 't-today',
        listId: 'l-act',
        endDate: new Date('2026-12-24T17:30:00.000Z'),
      }),
      makeTask({
        id: 't-start-only',
        listId: 'l-act',
        startDate: new Date('2026-12-20T00:00:00.000Z'),
      }),
      makeTask({ id: 't-nodate', listId: 'l-act' }),
    ];

    const groups = buildTaskListDateGroups(
      tasks,
      [activeList, reviewList, doneList],
      now,
      zone
    );
    expect(
      groups.map((g) => ({ bucket: g.bucket, ids: g.tasks.map((t) => t.id) }))
    ).toEqual([
      { bucket: 'overdue', ids: ['t-overdue'] },
      { bucket: 'today', ids: ['t-today'] },
      {
        bucket: 'upcoming',
        ids: ['t-review-past', 't-done-today-with-start', 't-start-only'],
      },
      { bucket: 'noDate', ids: ['t-done-today', 't-nodate'] },
    ]);
  });
});
