import type { HabitTrackerInput } from '@tuturuuu/types/primitives/HabitTracker';
import { describe, expect, it } from 'vitest';
import { updateHabitTracker } from './edits';
import { createHabitTracker } from './writes';
import { dayNumber } from './plan';
import {
  input,
  type Row,
  type SupabaseTables,
  Query,
  database,
  READ,
  habit,
  plan,
  habits,
} from './edits.test-fixture';

describe('the plan of a habit that is edited', () => {
  it('keeps what earlier days needed, once for each day', async () => {
    const row: Row = { ...habit, ...plan, weekly_days: 4 };
    const db = database(habits(row));
    const change = (target_value: number, today: string, more = {}) =>
      updateHabitTracker(
        db,
        'ws-1',
        'habit-1',
        { target_value, expected_updated_at: READ, ...more },
        today
      );
    await change(3, '2026-12-30');
    await change(4, '2026-12-30');
    await change(4, '2026-12-31');
    await change(5, '2027-01-01');
    const was = [
      [2554, 2, 0, 4],
      [2556, 4, 0, 4],
    ];
    expect(row.plan_history).toEqual({ v: 1, was, pauses: [] });
    // An app that sends back what it read gets the last plan closed too.
    await change(6, '2027-01-02', { plan_history: row.plan_history });
    was.push([2557, 5, 0, 4]);
    expect(row.plan_history).toEqual({ v: 1, was, pauses: [] });
  });

  it('takes further plans from an app, and never loses an earlier one', async () => {
    const first: [number, number, number, number] = [2550, 1, 0, 0];
    const stored = { v: 1, was: [first], pauses: [[2551, 2552]] };
    const row: Row = { ...habit, ...plan, plan_history: stored };
    const send = (
      was: [number, number, number, number][],
      pauses: [number, number][]
    ) =>
      updateHabitTracker(
        database(habits(row)),
        'ws-1',
        'habit-1',
        {
          target_value: 3,
          plan_history: { v: 1, was, pauses },
          expected_updated_at: READ,
        },
        '2026-12-30'
      );
    for (const edit of [
      send([], [[2551, 2552]]),
      send([[2550, 9, 0, 0]], [[2551, 2552]]),
      send([[2552, 2, 0, 0]], [[2551, 2552]]),
      send([first], []),
      send([first], [[2551, 0]]),
      // Nothing may be added out of order, twice or for a day to come.
      send([first, [2549, 2, 0, 0]], [[2551, 2552]]),
      send([first, [2550, 2, 0, 0]], [[2551, 2552]]),
      send([first, [2555, 2, 0, 0]], [[2551, 2552]]),
      send([first], [[2551, 2551]]),
      send([first], [[2551, 2556]]),
      send(
        [first],
        [
          [2551, 2552],
          [2553, 0],
        ]
      ),
      send(
        [first],
        [
          [2551, 2552],
          [2551, 2554],
        ]
      ),
    ]) {
      await expect(edit).rejects.toMatchObject({ status: 422 });
    }
    expect(row).toMatchObject({ target_value: 2, plan_history: stored });
    // The goal changed offline two days ago, so the days since have the new one.
    await send([first, [2552, 2, 0, 0]], [[2551, 2552]]);
    expect(row).toMatchObject({
      target_value: 3,
      plan_history: {
        was: [first, [2552, 2, 0, 0]],
        pauses: [[2551, 2552]],
      },
    });
  });

  it('keeps every goal when another device has an earlier date', async () => {
    // The goal was 2 through 1 January and is 5 since.
    const stored = { v: 1 as const, was: [[2557, 2, 0, 0]], pauses: [] };
    const row: Row = {
      ...habit,
      ...plan,
      target_value: 5,
      plan_history: stored,
    };
    const edit = (plan_history?: HabitTrackerInput['plan_history']) =>
      updateHabitTracker(
        database(habits(row)),
        'ws-1',
        'habit-1',
        { target_value: 6, plan_history, expected_updated_at: READ },
        '2026-12-31'
      );
    const earlier = { v: 1 as const, was: [], pauses: [] };
    await expect(edit(earlier)).rejects.toMatchObject({ status: 422 });
    expect(row).toMatchObject({ target_value: 5, plan_history: stored });
    await edit();
    expect(row).toMatchObject({ target_value: 6, plan_history: stored });
  });

  it('leaves the history alone when only the period changes', async () => {
    const stored = { v: 1, was: [[2550, 1, 0, 0]], pauses: [] };
    const row: Row = { ...habit, ...plan, plan_history: stored };
    const change = (target_period: 'daily' | 'weekly') =>
      updateHabitTracker(database(habits(row)), 'ws-1', 'habit-1', {
        target_period,
        expected_updated_at: READ,
      });
    await change('weekly');
    expect(row).toMatchObject({
      target_period: 'weekly',
      plan_history: stored,
    });
    await change('daily');
    expect(row).toMatchObject({ target_period: 'daily', plan_history: stored });
  });

  it('adds no earlier goal to a habit that starts today', async () => {
    const row: Row = { ...habit, ...plan, start_date: '2026-12-30' };
    await updateHabitTracker(
      database(habits(row)),
      'ws-1',
      'habit-1',
      { target_value: 3, expected_updated_at: READ },
      '2026-12-30'
    );
    expect(row).toMatchObject({ target_value: 3, plan_history: {} });
  });

  it('keeps a plan from an app that does not say what it read', async () => {
    const was = [[2554, 1, 0, 0]];
    const planned = {
      ...habit,
      ...plan,
      target_value: 5,
      weekly_days: 3,
      plan_history: { v: 1, was, pauses: [] },
    };
    const row: Row = structuredClone(planned);
    const edit = (changes: Partial<HabitTrackerInput>) =>
      updateHabitTracker(database(habits(row)), 'ws-1', 'habit-1', changes);
    for (const changes of [
      { name: 'Tea', target_value: 1 },
      { weekly_days: null },
      { plan_history: {} },
      { target_period: 'weekly' as const },
    ]) {
      await expect(edit(changes)).rejects.toMatchObject({ status: 409 });
    }
    expect(row).toEqual(planned);
    await edit({ name: 'Tea', target_value: 5, target_period: 'daily' });
    expect(row).toEqual({ ...planned, name: 'Tea' });
  });

  it('writes no repeated goal over one that changes meanwhile', async () => {
    const row: Row = { ...habit, ...plan };
    const tables = habits(row);
    const db = {
      from: () => {
        const query = new Query(tables.workspace_habit_trackers);
        const { update } = query;
        query.update = (changes) => {
          Object.assign(row, {
            target_value: 9,
            updated_at: `${row.updated_at} later`,
          });
          return update.call(query, changes);
        };
        return query;
      },
    } as unknown as SupabaseTables;
    await updateHabitTracker(db, 'ws-1', 'habit-1', {
      name: 'Tea',
      target_value: 2,
    });
    expect(row).toMatchObject({ name: 'Tea', target_value: 9 });
    await expect(
      updateHabitTracker(db, 'ws-1', 'habit-1', { target_value: 3 })
    ).rejects.toMatchObject({ status: 409 });
    expect(row.target_value).toBe(9);
  });
});

describe('the plan of a new habit', () => {
  const create = async (
    plan_history: HabitTrackerInput['plan_history'],
    today?: string
  ) => {
    const rows: Row[] = [];
    await createHabitTracker(
      database({ workspace_habit_trackers: rows }),
      'ws-1',
      'me',
      { ...input, plan_history },
      today
    );
    return rows;
  };
  const day = (at: number) =>
    dayNumber(new Date().toISOString().slice(0, 10)) + at;

  it('may bring its history along', async () => {
    const plan_history: HabitTrackerInput['plan_history'] = {
      v: 1,
      was: [
        [2550, 1, 0, 0],
        [2554, 2, 0, 3],
      ],
      pauses: [
        [2540, 2545],
        [2552, 2554],
      ],
    };
    const [row] = await create(plan_history, '2026-12-30');
    expect(row).toMatchObject({ plan_history });
  });

  it('has no plan for a day to come, and none out of order', async () => {
    for (const [was, pauses] of [
      [[[2555, 2, 0, 0]], []],
      [
        [
          [2554, 2, 0, 0],
          [2550, 1, 0, 0],
        ],
        [],
      ],
      [
        [],
        [
          [2540, 2545],
          [2544, 2550],
        ],
      ],
      [[], [[2540, 2556]]],
      // A habit in use is never away, or no day would count again.
      [[], [[2540, 0]]],
      [
        [],
        [
          [2540, 0],
          [2550, 0],
        ],
      ],
    ] as [[number, number, number, number][], [number, number][]][]) {
      await expect(
        create({ v: 1, was, pauses }, '2026-12-30')
      ).rejects.toMatchObject({ status: 422 });
    }
  });

  it('may end its last plan yesterday wherever the person is', async () => {
    const until = (at: number) =>
      create({ v: 1, was: [[day(at), 2, 0, 0]], pauses: [] });
    expect(await until(0)).toHaveLength(1);
    await expect(until(1)).rejects.toMatchObject({ status: 422 });
  });
});
