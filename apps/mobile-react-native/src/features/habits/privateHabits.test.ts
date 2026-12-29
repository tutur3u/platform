import {
  changePrivateHabits,
  clockText,
  localDay,
  readPrivateHabits,
  type HabitAction,
  type PrivateHabits,
} from './privateHabits';

const start = new Date(2026, 11, 31, 23, 59, 30).getTime();
const end = start + 91000;
const empty = readPrivateHabits(null);

function change(state: PrivateHabits, action: HabitAction, now = start) {
  const next = changePrivateHabits(state, action, now);
  if (!next) throw new Error('Expected valid change');
  return next;
}

it('credits a restored timer once to the local finish day and undoes it', () => {
  const running = change(empty, { type: 'start' });
  const restored = readPrivateHabits(JSON.stringify(running));
  expect(changePrivateHabits(restored, { type: 'start' }, end)).toBeNull();
  const saved = change(restored, { type: 'finish' }, end);
  expect(saved.days['2027-01-01']?.focus).toBe(91);
  expect(clockText(91)).toBe('00:01:31');
  expect(saved.days['2026-12-31']).toBeUndefined();
  expect(changePrivateHabits(saved, { type: 'finish' }, end)).toBeNull();
  const undone = change(
    saved,
    {
      type: 'undo',
      day: localDay(end),
      metric: 'focus',
    },
    end
  );
  expect(undone.days[localDay(end)]?.focus).toBe(0);
  expect(undone.startedAt).toBeNull();
});

it('keeps corrections and one undo per metric independent across days', () => {
  const day = localDay(start);
  const logged = change(empty, { type: 'water', ml: 250 });
  const running = change(logged, { type: 'start' }, end);
  const edited = change(
    running,
    {
      type: 'correct',
      day,
      metric: 'water',
      value: 150,
    },
    end
  );
  const current = change(edited, { type: 'water', ml: 500 }, end);
  const undo = { type: 'undo', day, metric: 'water' } as const;
  const result = change(current, undo, end);
  expect(result.days[day]?.water).toBe(250);
  expect(result.days[localDay(end)]?.water).toBe(500);
  expect(result.startedAt).toBe(end);
  expect(changePrivateHabits(result, undo, end)).toBeNull();
  expect(changePrivateHabits(result, { type: 'finish' }, start)).toBeNull();
  expect(change(result, { type: 'discard' }, end).days).toEqual(result.days);
});

it('rejects malformed totals and bounds the device history', () => {
  expect(() => readPrivateHabits('{"days":[],"startedAt":null}')).toThrow();
  expect(
    changePrivateHabits(
      empty,
      {
        type: 'correct',
        day: localDay(start),
        metric: 'water',
        value: -1,
      },
      start
    )
  ).toBeNull();
  const logged = change(empty, { type: 'water', ml: 250 });
  const later = new Date(2027, 0, 7).getTime();
  expect(
    Object.keys(change(logged, { type: 'water', ml: 150 }, later).days)
  ).toEqual(['2027-01-07']);
});
