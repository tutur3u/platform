import { parseHabitCardSummary } from '../parsers';
import { type HabitClock, habitToday, habitTotal } from '../today';

const at = (now: string, timeZone: string): HabitClock => ({
  now: new Date(now),
  timeZone,
});
const VN = 'Asia/Ho_Chi_Minh';
const LA = 'America/Los_Angeles';

test("the day changes at the person's midnight, not at UTC's", () => {
  expect(habitToday(at('2026-06-10T16:59:59Z', VN))).toBe('2026-06-10');
  expect(habitToday(at('2026-06-10T17:00:00Z', VN))).toBe('2026-06-11');
  expect(habitToday(at('2026-06-11T06:59:59Z', LA))).toBe('2026-06-10');
  expect(habitToday(at('2026-06-11T07:00:00Z', LA))).toBe('2026-06-11');
});

test('a person who never logged anything has a total of zero', () => {
  const tracker = { id: 'h', ws_id: 'w' };
  const total = (current_member: object | null) =>
    habitTotal(parseHabitCardSummary({ tracker, current_member }));
  expect(total(null)).toBe(0);
  expect(total({ current_period_total: 7 })).toBe(7);
});
