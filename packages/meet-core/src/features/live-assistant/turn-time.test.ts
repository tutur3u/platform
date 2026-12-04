import { expect, it } from 'vitest';
import { nextTurnAt, replayedTurnTimes } from './turn-time';

it('never stamps a new turn before the latest one', () => {
  expect(nextTurnAt(0, 1000)).toBe(1000);
  expect(nextTurnAt(5000, 1000)).toBe(5001);
  expect(nextTurnAt(undefined, 1000)).toBe(1000);
});

it('shifts replayed times so the newest is not after now, keeping their gaps', () => {
  const now = Date.parse('2026-12-05T00:00:00Z');
  expect(
    replayedTurnTimes(['2026-12-05T01:00:00Z', '2026-12-05T01:00:05Z'], now)
  ).toEqual([now - 5000, now]);
  expect(replayedTurnTimes(['2026-12-04T23:00:00Z'], now)).toEqual([
    now - 3_600_000,
  ]);
  expect(replayedTurnTimes(['not a time', undefined], now)).toEqual([now, now]);
});
