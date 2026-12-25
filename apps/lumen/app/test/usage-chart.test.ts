import { Database } from 'bun:sqlite';
import { describe, expect, test } from 'bun:test';
import { usageHours } from '../src/insights/hours';
import { usageRows } from '../src/ui/components/usage-rows';
import { axisTop, usageColumns } from '../src/ui/lib/usage-columns';

const at = (...parts: [number, number, number, number?]) => new Date(...parts as [number, number, number]).getTime();
const period = (start: string, end: string) => ({ start, end, first: Date.parse(`${start}T00:00:00`), last: Date.parse(`${end}T23:59:59.999`) });
const row = (name: string, cost: number | null = 1) => ({ name, requests: 2, tokens: 10, cost });

describe('the columns of the chart', () => {
  const now = at(2026, 11, 24, 12);

  test('days without use are there, and the ones before the first use are not', () => {
    const columns = usageColumns([row('2026-12-10'), row('2026-12-12')], period('2026-12-01', '2026-12-24'), 'day', 'en', now);
    expect(columns.map((column) => column.name)).toEqual(Array.from({ length: 15 }, (_, day) => `2026-12-${day + 10}`));
    expect(columns.map((column) => column.requests).slice(0, 4)).toEqual([2, 0, 2, 0]);
    expect(columns[0]!.label).toContain('10');
    expect(columns[0]!.label).not.toContain('2026-12');
  });

  test('a few days still leave a week of room, and nothing to come is a figure', () => {
    const columns = usageColumns([row('2026-12-24')], period('2026-12-22', '2026-12-24'), 'day', 'vi', now);
    expect(columns).toHaveLength(7);
    expect(columns.map((column) => column.later)).toEqual([false, false, false, true, true, true, true]);
  });

  test('a week that the chosen days cut covers only the days in it', () => {
    const chosen = period('2026-12-09', '2026-12-24');
    const columns = usageColumns([], chosen, 'week', 'en', now);
    expect(columns[0]!.from).toBe(chosen.first);
    expect(columns.at(-1)!.to).toBe(chosen.last);
  });

  test('one day is shown by its hours', () => {
    const columns = usageColumns([row('2026-12-24T09')], period('2026-12-24', '2026-12-24'), 'hour', 'en', now);
    expect(columns).toHaveLength(24);
    expect(columns[9]).toMatchObject({ requests: 2, from: at(2026, 11, 24, 9), to: at(2026, 11, 24, 10) - 1, label: '9:00–10:00' });
    expect(columns.filter((column) => column.later)).toHaveLength(11);
  });

  test('an unknown price stays unknown', () => {
    expect(usageColumns([row('2026-12-24', null)], period('2026-12-24', '2026-12-24'), 'day', 'en', now)[0]!.cost).toBeNull();
  });

  test('the axis ends on a round figure that is never below the highest column', () => {
    for (const most of [0.004, 0.37, 1, 2.46, 9.9, 41, 990, 12_345]) for (const whole of [true, false]) expect(axisTop(most, whole)).toBeGreaterThanOrEqual(most);
    expect([axisTop(0, true), axisTop(0, false), axisTop(1, true), axisTop(2.46, false)]).toEqual([2, 1, 2, 4]);
  });
});

test('hours are those of the person, in places with half and quarter hours too', () => {
  const db = new Database(':memory:');
  db.run('CREATE TABLE ai_usage (ts INTEGER, total_tokens INTEGER, cost_nanos INTEGER)');
  const start = Date.UTC(2026, 11, 24, 0);
  for (const [minutes, cost] of [[10, 1_000_000_000], [20, null], [50, 2_000_000_000]] as const) db.run('INSERT INTO ai_usage VALUES (?, 5, ?)', [start + minutes * 60_000, cost]);
  // Kathmandu is 5:45 ahead: 5:55, 6:05 and 6:35.
  expect(usageHours(db, start, start + 3_600_000, 'Asia/Kathmandu')).toEqual([
    { name: '2026-12-24T05', requests: 1, unpriced: 0, totalTokens: 5, costUsd: 1 }, { name: '2026-12-24T06', requests: 2, unpriced: 1, totalTokens: 10, costUsd: 2 },
  ]);
  expect(usageHours(db, start, start + 3_600_000, 'UTC').map((hour) => hour.requests)).toEqual([3]);
  db.close();
});

test('a week says what is missing from its cost, whatever day it was on', () => {
  const day = (name: string, costUsd: number | null, more: object = {}) => ({ name, requests: 1, unpriced: costUsd === null ? 1 : 0, totalTokens: 5, costUsd, atLeast: null, ...more });
  const week = (...days: ReturnType<typeof day>[]) => usageRows(days, 'week').map(({ cost, low }) => [cost, low]);
  const [monday, tuesday, sunday] = ['2026-12-21', '2026-12-22', '2026-12-27'] as const;
  expect(week(day(monday, 0), day(tuesday, 0))).toEqual([[0, false]]);
  expect(week(day(monday, 0), day(tuesday, null))).toEqual([[null, true]]);
  // One day that is not known alone doesn't hide what another one cost.
  expect(week(day(monday, 0, { requests: 2, unpriced: 1 }), day(sunday, 2))).toEqual([[2, true]]);
  expect(week(day(monday, 1), day(sunday, 2, { atLeast: 1 }))).toEqual([[3, true]]);
  expect(week(day(monday, 1), day(sunday, 2))).toEqual([[3, false]]);
  expect(usageRows([day(monday, 0), day(tuesday, null)], 'day').map(({ cost }) => cost)).toEqual([0, null]);
});
