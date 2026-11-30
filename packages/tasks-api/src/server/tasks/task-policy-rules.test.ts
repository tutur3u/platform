import { describe, expect, it } from 'vitest';
import {
  findTaskMoveTargetViolation,
  isArchivedTaskList,
  isTaskDateInput,
  taskDateInputSchema,
} from './task-policy-rules';

describe('task date input', () => {
  it.each([
    ['a calendar date from date inputs and the CLI', '2026-12-01'],
    ['a leap day', '2028-02-29'],
    ['a leap-century leap day', '2000-02-29T00:00:00Z'],
    ['a local date-time without a time zone', '2026-12-01T10:00:00'],
    ['a local date-time with milliseconds', '2026-12-01T10:00:00.000'],
    ['a local date-time without seconds', '2026-12-01T10:00'],
    ['toISOString() output', '2026-12-01T03:00:00.000Z'],
    ['Dart microsecond UTC output', '2026-12-01T16:59:59.999999Z'],
    ['a stored value with a UTC offset', '2026-12-01T03:00:00+00:00'],
    ['a local offset', '2026-12-01T10:00:00+07:00'],
    ['the first year PostgreSQL accepts', '0001-01-01'],
  ])('accepts %s', (_case, value) => {
    expect(isTaskDateInput(value)).toBe(true);
    expect(taskDateInputSchema.safeParse(value).success).toBe(true);
  });

  it.each([
    ['an impossible calendar date', '2026-02-30'],
    ['an impossible date inside a date-time', '2026-02-30T10:00:00Z'],
    ['an impossible date with an offset', '2026-04-31T10:00:00+07:00'],
    ['an impossible date without a time zone', '2026-02-30T10:00:00'],
    ['a non-leap February 29', '2026-02-29'],
    ['a non-leap century February 29', '2100-02-29T00:00:00Z'],
    ['an out-of-range month', '2026-13-01'],
    ['an out-of-range hour', '2026-12-01T25:00:00Z'],
    ['natural language', 'tomorrow'],
    ['an empty string', ''],
    ['a year-zero calendar date', '0000-01-01'],
    ['a year-zero date-time', '0000-06-15T10:00:00Z'],
    ['a year-zero local date-time', '0000-12-31T23:59:59'],
  ])('rejects %s', (_case, value) => {
    expect(isTaskDateInput(value)).toBe(false);
    expect(taskDateInputSchema.safeParse(value).success).toBe(false);
  });
});

describe('task move target rules', () => {
  const list = { board_id: 'board-a', archived: false, deleted: false };

  it('treats either archive flag as archived', () => {
    expect(isArchivedTaskList(list)).toBe(false);
    expect(isArchivedTaskList({ ...list, archived: true })).toBe(true);
    expect(isArchivedTaskList({ ...list, deleted: true })).toBe(true);
  });

  it('refuses archived targets for every caller', () => {
    expect(
      findTaskMoveTargetViolation({
        accessMode: 'member',
        sourceBoardId: 'board-b',
        targetList: { ...list, deleted: true },
      })
    ).toBe('archived_list');
  });

  it('keeps guests on the shared board and lets members cross boards', () => {
    const crossBoard = { sourceBoardId: 'board-b', targetList: list };
    expect(
      findTaskMoveTargetViolation({ accessMode: 'guest', ...crossBoard })
    ).toBe('guest_cross_board');
    expect(
      findTaskMoveTargetViolation({ accessMode: 'member', ...crossBoard })
    ).toBeNull();
    expect(
      findTaskMoveTargetViolation({
        accessMode: 'guest',
        sourceBoardId: 'board-a',
        targetList: list,
      })
    ).toBeNull();
  });
});
