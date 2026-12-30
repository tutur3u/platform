import { parseHabitCardSummary, parseHabitDetailResponse } from '../parsers';
import {
  habitCardTotal,
  type HabitClock,
  habitDetailTotal,
  habitToday,
} from '../today';

const at = (now: string, timeZone: string): HabitClock => ({
  now: new Date(now),
  timeZone,
});
const VN = 'Asia/Ho_Chi_Minh';
const LA = 'America/Los_Angeles';

const tracker = (target_period: string) => ({
  id: 'h',
  ws_id: 'w',
  target_period,
  aggregation_strategy: 'sum',
  primary_metric_key: 'value',
});

const card = (period: string, latest: [string, string] | null, total = 7) =>
  parseHabitCardSummary({
    tracker: tracker(period),
    current_member: latest && {
      current_period_total: total,
      latest_entry_date: latest[0],
      latest_occurred_at: latest[1],
    },
  });

const entry = (entry_date: string, value: number, user_id = 'me') => ({
  id: `${entry_date}-${value}-${user_id}`,
  ws_id: 'w',
  tracker_id: 'h',
  user_id,
  entry_date,
  primary_value: value,
  values: { value },
});

const detail = (
  period: string,
  entries: object[],
  metrics: [string, number][] = []
) =>
  parseHabitDetailResponse({
    tracker: tracker(period),
    entries,
    current_member: { current_period_total: 7 },
    current_period_metrics: metrics.map(([period_start, total]) => ({
      period_start,
      total,
    })),
  });

test("the day changes at the person's midnight, not at UTC's", () => {
  expect(habitToday(at('2026-06-10T16:59:59Z', VN))).toBe('2026-06-10');
  expect(habitToday(at('2026-06-10T17:00:00Z', VN))).toBe('2026-06-11');
  expect(habitToday(at('2026-06-11T06:59:59Z', LA))).toBe('2026-06-10');
  expect(habitToday(at('2026-06-11T07:00:00Z', LA))).toBe('2026-06-11');
});

test("uses the server's total while both calendars show the same day", () => {
  const drunk = card('daily', ['2026-06-10', '2026-06-10T03:00:00Z']);
  expect(habitCardTotal(drunk, at('2026-06-10T00:00:00Z', VN))).toBe(7);
  expect(habitCardTotal(drunk, at('2026-06-10T16:59:59Z', VN))).toBe(7);
});

test("does not show yesterday's total after midnight in Vietnam", () => {
  const night = at('2026-06-10T17:30:00Z', VN);
  // Logged yesterday evening: only the entries show what is from today.
  const evening = card('daily', ['2026-06-10', '2026-06-10T15:00:00Z']);
  expect(habitCardTotal(evening, night)).toBeNull();
  const both = detail('daily', [
    entry('2026-06-11', 2),
    entry('2026-06-11', 40, 'someone-else'),
    entry('2026-06-10', 5),
  ]);
  expect(habitDetailTotal(both, 'me', night)).toBe(2);
  // Long ago, or never: nothing more to read.
  const old = card('daily', ['2026-06-08', '2026-06-08T15:00:00Z']);
  expect(habitCardTotal(old, night)).toBe(0);
  expect(habitCardTotal(card('daily', null), night)).toBe(0);
});

test("still shows the evening's total west of UTC", () => {
  const evening = at('2026-06-11T02:00:00Z', LA);
  const run = card('daily', ['2026-06-10', '2026-06-10T18:00:00Z'], 0);
  expect(habitCardTotal(run, evening)).toBeNull();
  const metrics: [string, number][] = [
    ['2026-06-10', 5],
    ['2026-06-11', 0],
  ];
  expect(habitDetailTotal(detail('daily', [], metrics), 'me', evening)).toBe(5);
});

test('starts a new week on Monday at midnight', () => {
  // Monday 15 June 00:30 in Vietnam is still Sunday by UTC.
  const monday = at('2026-06-14T17:30:00Z', VN);
  const weekly = card('weekly', ['2026-06-14', '2026-06-14T09:00:00Z']);
  expect(habitCardTotal(weekly, monday)).toBeNull();
  const week = detail('weekly', [
    entry('2026-06-15', 1),
    entry('2026-06-14', 3),
  ]);
  expect(habitDetailTotal(week, 'me', monday)).toBe(1);
  // On any other night the week is the same one for both.
  expect(habitCardTotal(weekly, at('2026-06-10T17:30:00Z', VN))).toBe(7);
});
