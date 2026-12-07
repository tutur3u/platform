import { describe, expect, it } from 'vitest';
import {
  type DayPlanBoard,
  type DayPlanSourceTask,
  dayOf,
  initialsOf,
  shapeDayPlanItems,
} from './roadmap-day-plan';

const BOARD: DayPlanBoard = {
  id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
  ticket_prefix: 'DP',
};

type List = NonNullable<DayPlanSourceTask['list']>;

function task(
  overrides: Partial<DayPlanSourceTask> = {},
  list: Partial<List> = {}
): DayPlanSourceTask {
  return {
    id: '11111111-2222-4333-8444-555555555555',
    name: '14. Roadmap Day plan',
    display_number: 418,
    // 00:00 on 7 Dec in Vietnam time.
    start_date: '2026-12-06T17:00:00Z',
    end_date: '2026-12-07T11:00:00+00:00',
    completed_at: null,
    closed_at: null,
    deleted_at: null,
    list: {
      board_id: BOARD.id,
      status: 'active',
      deleted: false,
      archived: false,
      ...list,
    },
    assignees: [
      { user: { display_name: 'Võ Hoàng Phúc' } },
      { user: { display_name: 'Linh Đan' } },
    ],
    ...overrides,
  };
}

const shape = (...tasks: DayPlanSourceTask[]) =>
  shapeDayPlanItems(BOARD, tasks);

describe('shapeDayPlanItems', () => {
  it('emits exactly the public field set', () => {
    const [item] = shape(task());
    expect(Object.keys(item ?? {}).sort()).toEqual([
      'date',
      'due',
      'key',
      'owner',
      'progress',
      'status',
      'title',
      'url',
    ]);
    expect(Object.keys(item?.owner ?? {}).sort()).toEqual(['initials', 'name']);
    expect(item).toEqual({
      date: '2026-12-07',
      title: '14. Roadmap Day plan',
      owner: { name: 'Linh Đan', initials: 'LĐ' },
      status: 'in_progress',
      progress: 50,
      due: '2026-12-07T11:00:00.000Z',
      key: 'DP-418',
      url: 'https://tuturuuu.com/tasks/internal/tasks/11111111-2222-4333-8444-555555555555',
    });
  });

  it('carries no private source values', () => {
    const json = JSON.stringify(
      shape(
        task({
          description: 'secret body',
          creator_id: 'user-1',
          email: 'a@example.com',
        } as Partial<DayPlanSourceTask>)
      )
    );
    for (const value of ['secret body', 'user-1', 'a@example.com', BOARD.id])
      expect(json).not.toContain(value);
  });

  it('maps the D-list stages through the board list to status and progress', () => {
    const shaped = shape(
      task({}, { status: 'not_started' }),
      task({}, { status: 'active' }),
      task({}, { status: 'review' }),
      task({}, { status: 'done' }),
      task({ completed_at: '2026-12-07T03:00:00Z' }, { status: 'active' })
    );
    expect(shaped.map((item) => [item.status, item.progress])).toEqual([
      ['planned', 0],
      ['in_progress', 50],
      ['review', 80],
      ['done', 100],
      ['done', 100],
    ]);
  });

  it('leaves out cancelled, deleted, moved and undated tasks', () => {
    const shaped = shape(
      task({}, { status: 'closed' }),
      task({}, { status: 'documents' }),
      task({}, { status: null }),
      task({}, { status: 'blocked' }),
      task({ closed_at: '2026-12-07T03:00:00Z' }),
      task({ deleted_at: '2026-12-07T03:00:00Z' }),
      task({}, { deleted: true }),
      task({}, { archived: true }),
      task({}, { board_id: '99999999-0000-4000-8000-000000000000' }),
      task({ list: null }),
      task({ start_date: null }),
      task({ start_date: '7 Dec' }),
      task({ start_date: '2026-12-07T17:00:00Z' })
    );
    expect(shaped.map((item) => item.date)).toEqual(['2026-12-08']);
  });

  it('puts a task on its start day in Vietnam time', () => {
    expect(dayOf('2026-12-06T16:59:59Z')).toBe('2026-12-06');
    expect(dayOf('2026-12-06T17:00:00Z')).toBe('2026-12-07');
    expect(dayOf('2026-12-07T00:00:00+07:00')).toBe('2026-12-07');
    expect(dayOf('2026-12-07 03:00:00+00')).toBe('2026-12-07');
    expect(dayOf(null)).toBeNull();
    expect(dayOf('soon')).toBeNull();
    expect(dayOf('7 Dec')).toBeNull();
    expect(dayOf('Dec 7, 2026')).toBeNull();
  });

  it('orders each day by its item numbers', () => {
    const shaped = shape(
      task({ name: '10. Ten' }),
      task({ name: '2. Two' }),
      task({ name: '1. One', start_date: '2026-12-07T17:00:00Z' }),
      task({ name: '1. One' })
    );
    expect(shaped.map((item) => `${item.date} ${item.title}`)).toEqual([
      '2026-12-07 1. One',
      '2026-12-07 2. Two',
      '2026-12-07 10. Ten',
      '2026-12-08 1. One',
    ]);
  });

  it('shows an unassigned item without an owner and no key without a prefix', () => {
    const [item] = shapeDayPlanItems({ ...BOARD, ticket_prefix: null }, [
      task({ assignees: [] }),
    ]);
    expect(item?.owner).toBeNull();
    expect(item?.key).toBeNull();
    expect(shape(task({ display_number: null }))[0]?.key).toBeNull();
  });

  it('carries the due date as the promised time, or null', () => {
    const shaped = shape(
      task({ name: '1', end_date: null }),
      task({ name: '2', end_date: 'not a date' }),
      task({ name: '3', end_date: '2026-12-07T18:00:00+07:00' })
    );
    expect(shaped.map((item) => item.due)).toEqual([
      null,
      null,
      '2026-12-07T11:00:00.000Z',
    ]);
  });
});

describe('initialsOf', () => {
  it('takes the first and last word', () => {
    expect(initialsOf('Minh Anh')).toBe('MA');
    expect(initialsOf('Nguyễn Văn Đức')).toBe('NĐ');
    expect(initialsOf('Tuấn')).toBe('T');
  });
});
