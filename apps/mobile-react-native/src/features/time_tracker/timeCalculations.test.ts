import { formatClockElapsed, formatTimerDuration } from './timeCalculations';

const MIN = 60_000;
const HOUR = 60 * MIN;

describe('timeCalculations formatters', () => {
  it('formats durations cleanly and handles invalid or negative durations', () => {
    expect(formatTimerDuration(-1, 'Invalid duration')).toBe(
      'Invalid duration'
    );
    expect(formatTimerDuration(Number.NaN, 'Invalid duration')).toBe(
      'Invalid duration'
    );
    expect(formatTimerDuration(45_000, 'Invalid')).toBe('45s');
    expect(formatTimerDuration(5 * MIN + 12_000, 'Invalid')).toBe('5m 12s');
    expect(formatTimerDuration(2 * HOUR + 15 * MIN, 'Invalid')).toBe('2h 15m');
    expect(formatClockElapsed(2 * HOUR + 5 * MIN + 9_000)).toBe('02:05:09');
    expect(formatClockElapsed(-100)).toBe('00:00:00');
  });
});
