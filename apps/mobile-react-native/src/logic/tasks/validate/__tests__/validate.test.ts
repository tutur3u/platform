import type { TaskBoardList } from '../../board-detail';
import {
  clampTaskDateRange,
  DEFAULT_TASK_LABEL_COLOR,
  normalizeTaskLabelColor,
  taskLabelColorOrDefault,
  validateBoardForm,
  validateBoardRenameForm,
  validateLabelForm,
  validateListForm,
  validateListStatusMove,
  validateTaskForm,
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
    taskCount: 0,
    ...overrides,
  };
}

describe('tasks/validate board form rules', () => {
  test('rejects empty or whitespace-only board names with ARB key', () => {
    expect(validateBoardForm({ name: '' })).toEqual({
      valid: false,
      errors: { name: 'taskBoardsNameRequired' },
    });
    expect(validateBoardForm({ name: '   \t\n ' })).toEqual({
      valid: false,
      errors: { name: 'taskBoardsNameRequired' },
    });
    expect(validateBoardRenameForm({ name: '   ' })).toEqual({
      valid: false,
      errors: { name: 'taskBoardDetailNameRequired' },
    });
  });

  test('trims board name and strips unknown icon keys', () => {
    const supported = new Set(['Folder', 'Kanban']);
    expect(
      validateBoardForm({
        name: '  Kế hoạch quý 1  ',
        icon: 'UnknownIcon',
        supportedIconKeys: supported,
      })
    ).toEqual({
      valid: true,
      value: { name: 'Kế hoạch quý 1', icon: null },
    });

    expect(
      validateBoardForm({
        name: 'Roadmap',
        icon: 'Kanban',
        supportedIconKeys: supported,
      })
    ).toEqual({
      valid: true,
      value: { name: 'Roadmap', icon: 'Kanban' },
    });
  });
});

describe('tasks/validate list form rules', () => {
  test('validates required name, defaults unknown status/color, and enforces single closed list', () => {
    const existingClosed = makeList({ id: 'l-closed', status: 'closed' });

    expect(
      validateListForm({
        name: '   ',
        status: 'closed',
        existingLists: [existingClosed],
      })
    ).toEqual({
      valid: false,
      errors: {
        name: 'taskBoardDetailNameRequired',
        status: 'taskBoardDetailCannotCreateMoreClosedLists',
      },
    });

    // Editing the existing closed list itself is allowed.
    expect(
      validateListForm({
        name: '  Lưu trữ  ',
        status: 'CLOSED',
        color: 'invalid',
        defaultColor: 'GRAY',
        existingLists: [existingClosed],
        currentListId: 'l-closed',
      })
    ).toEqual({
      valid: true,
      value: { name: 'Lưu trữ', status: 'closed', color: 'GRAY' },
    });

    // Unknown status falls back to active, unknown color to BLUE on create.
    expect(
      validateListForm({ name: 'Backlog', status: 'bogus', color: 'neon' })
    ).toEqual({
      valid: true,
      value: { name: 'Backlog', status: 'active', color: 'BLUE' },
    });
  });

  test('forbids moving lists to or from closed status', () => {
    expect(validateListStatusMove('closed', 'active')).toEqual({
      valid: false,
      errorKey: 'taskBoardDetailCannotMoveToClosedStatus',
    });
    expect(validateListStatusMove('active', 'closed')).toEqual({
      valid: false,
      errorKey: 'taskBoardDetailCannotMoveToClosedStatus',
    });
    expect(validateListStatusMove('active', 'REVIEW')).toEqual({
      valid: true,
      targetStatus: 'review',
    });
  });
});

describe('tasks/validate task form rules', () => {
  test('rejects blank titles and inverted start/end dates simultaneously', () => {
    expect(
      validateTaskForm({
        name: '  ',
        startDate: new Date('2026-12-20T00:00:00.000Z'),
        endDate: new Date('2026-12-19T23:59:59.000Z'),
      })
    ).toEqual({
      valid: false,
      errors: {
        name: 'taskBoardDetailTaskTitleRequired',
        dateRange: 'taskBoardDetailInvalidDateRange',
      },
    });
  });

  test('accepts equal start/end dates, normalizes priority, and sanitizes workspace assignees', () => {
    const instant = new Date('2026-12-20T12:00:00.000Z');
    const result = validateTaskForm({
      name: '  Phát hành bản mới  ',
      priority: 'unknown',
      startDate: instant,
      endDate: instant,
      assigneeIds: ['u-3', 'u-1', 'u-ghost', 'u-1', ' '],
      workspaceMemberIds: new Set(['u-1', 'u-3']),
      labelIds: ['l-2', 'l-2', ' l-1 '],
      projectIds: ['p-1', ''],
    });
    expect(result).toEqual({
      valid: true,
      value: {
        name: 'Phát hành bản mới',
        priority: 'normal',
        startDate: instant,
        endDate: instant,
        estimationPoints: null,
        assigneeIds: ['u-1', 'u-3'],
        labelIds: ['l-2', 'l-1'],
        projectIds: ['p-1'],
      },
    });
  });

  test('auto-clamps start and end dates when picking an inverted date in a timezone', () => {
    const zone = 'America/New_York';
    // Picking end date Dec 18 when start is Dec 20 clamps start to Dec 18 00:00 EST (05:00Z).
    const clampedStart = clampTaskDateRange(
      {
        startDate: new Date('2026-12-20T05:00:00.000Z'),
        endDate: null,
      },
      { year: 2026, month: 12, day: 18 },
      'end',
      zone
    );
    expect(clampedStart.startDate?.toISOString()).toBe(
      '2026-12-18T05:00:00.000Z'
    );
    expect(clampedStart.endDate?.toISOString()).toBe(
      '2026-12-19T04:59:59.000Z'
    );

    // Picking start date Dec 22 when end is Dec 18 clamps end to Dec 22 23:59:59 EST.
    const clampedEnd = clampTaskDateRange(
      clampedStart,
      { year: 2026, month: 12, day: 22 },
      'start',
      zone
    );
    expect(clampedEnd.startDate?.toISOString()).toBe(
      '2026-12-22T05:00:00.000Z'
    );
    expect(clampedEnd.endDate?.toISOString()).toBe('2026-12-23T04:59:59.000Z');
  });
});

describe('tasks/validate label form rules', () => {
  test('normalizes 6-digit and 8-digit ARGB hex colors and rejects 3-digit or non-hex values', () => {
    expect(normalizeTaskLabelColor('  #ab12cd ')).toBe('#AB12CD');
    expect(normalizeTaskLabelColor('ff3b82f6')).toBe('#3B82F6');
    expect(normalizeTaskLabelColor('#80102030')).toBe('#102030');
    expect(normalizeTaskLabelColor('#fff')).toBeNull();
    expect(normalizeTaskLabelColor('#12345')).toBeNull();
    expect(normalizeTaskLabelColor('#1234567')).toBeNull();
    expect(normalizeTaskLabelColor('blue')).toBeNull();
    expect(normalizeTaskLabelColor('')).toBeNull();
    expect(normalizeTaskLabelColor(null)).toBeNull();
    expect(taskLabelColorOrDefault('bad')).toBe(DEFAULT_TASK_LABEL_COLOR);
  });

  test('returns both name and color ARB keys when both are invalid', () => {
    expect(validateLabelForm({ name: '   ', color: '#xyz' })).toEqual({
      valid: false,
      errors: {
        name: 'taskLabelsNameRequired',
        color: 'taskLabelsColorInvalid',
      },
    });

    expect(
      validateLabelForm({ name: '  Khẩn cấp ', color: '00ef4444' })
    ).toEqual({
      valid: true,
      value: { name: 'Khẩn cấp', color: '#EF4444' },
    });
  });
});
