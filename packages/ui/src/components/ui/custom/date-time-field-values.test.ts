import { describe, expect, it } from 'vitest';
import {
  roundUpToStep,
  timeOfDay,
  timeOptionsForDay,
  withDay,
  withTime,
} from './date-time-field-values';

const local = (y: number, m: number, d: number, h = 0, min = 0, s = 0) =>
  new Date(y, m - 1, d, h, min, s);

describe('date-time-field values', () => {
  it('withTime keeps the calendar day and sets the wall-clock time', () => {
    const next = withTime(local(2026, 12, 6, 23, 59, 30), '08:15');
    expect(next).toEqual(local(2026, 12, 6, 8, 15));
  });

  it('withDay keeps the current time of day on the new day', () => {
    const next = withDay(
      local(2026, 12, 9),
      local(2026, 12, 6, 14, 30),
      undefined,
      15
    );
    expect(next).toEqual(local(2026, 12, 9, 14, 30));
  });

  it('withDay moves a time before the minimum to the next step', () => {
    const next = withDay(
      local(2026, 12, 6),
      local(2026, 12, 1, 9, 0),
      local(2026, 12, 6, 13, 52, 10),
      15
    );
    expect(next).toEqual(local(2026, 12, 6, 14, 0));
  });

  it('roundUpToStep is idempotent on a step and never moves backwards', () => {
    for (const [h, m, s] of [
      [13, 0, 0],
      [13, 1, 0],
      [13, 14, 59],
      [13, 15, 0],
      [13, 15, 30],
      [23, 50, 0],
    ] as const) {
      const value = local(2026, 12, 6, h, m, s);
      const rounded = roundUpToStep(value, 15);
      expect(rounded >= value).toBe(true);
      expect(rounded.getMinutes() % 15).toBe(0);
      expect(rounded.getTime() - value.getTime()).toBeLessThan(15 * 60_000);
      expect(roundUpToStep(rounded, 15)).toEqual(rounded);
    }
    expect(roundUpToStep(local(2026, 12, 6, 13, 15, 30), 15)).toEqual(
      local(2026, 12, 6, 13, 30)
    );
  });

  it('lists every step of a day in order', () => {
    const options = timeOptionsForDay({ locale: 'en-US', stepMinutes: 15 });
    expect(options).toHaveLength(96);
    expect(options[0]?.value).toBe('00:00');
    expect(options.at(-1)?.value).toBe('23:45');
  });

  it('drops times before the minimum on the same day only', () => {
    const minDate = local(2026, 12, 6, 13, 52);
    const today = timeOptionsForDay({
      day: local(2026, 12, 6, 14, 0),
      minDate,
      stepMinutes: 15,
    });
    expect(today.map((option) => option.value)).toEqual(
      Array.from({ length: 40 }, (_, index) => {
        const minutes = 14 * 60 + index * 15;
        return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
      })
    );
    const tomorrow = timeOptionsForDay({
      day: local(2026, 12, 7, 9, 0),
      minDate,
      stepMinutes: 15,
    });
    expect(tomorrow[0]?.value).toBe('00:00');
  });

  it('keeps an off-step chosen time listed', () => {
    const day = local(2026, 12, 6, 14, 7);
    const values = timeOptionsForDay({ day, stepMinutes: 15 }).map(
      (option) => option.value
    );
    expect(values).toContain(timeOfDay(day));
    expect(values).toEqual([...values].sort());
  });
});
