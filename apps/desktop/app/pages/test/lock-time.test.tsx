import { expect, test } from 'bun:test';
import { typedTime } from '../src/ui/app/settings/lock-time';

test('a typed time is a whole number of minutes up to a day', () => {
  for (const [typed, unit, time] of [
    ['90', 'minutes', 90],
    ['1.1', 'hours', 66],
    ['2.5', 'hours', 150],
    ['24', 'hours', 1440],
    ['1440', 'minutes', 1440],
  ] as const)
    expect(typedTime(typed, unit)).toBe(time);
  for (const [typed, unit] of [
    ['', 'hours'],
    ['0', 'minutes'],
    ['-5', 'minutes'],
    ['24.1', 'hours'],
    ['1441', 'minutes'],
    ['1.5', 'minutes'],
    ['soon', 'hours'],
  ] as const)
    expect(typedTime(typed, unit)).toBeNull();
});
