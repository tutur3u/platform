import { describe, expect, it } from 'vitest';
import { parseMoneyLoverAmount, parseMoneyLoverDate } from './parse';

describe('parseMoneyLoverAmount', () => {
  it.each([
    ['-50000', -50_000],
    [' 1250.5 ', 1250.5],
    ['+12', 12],
    ['-0', 0],
    ['9007199254740991', Number.MAX_SAFE_INTEGER],
  ])('reads %j exactly', (input, expected) => {
    expect(Object.is(parseMoneyLoverAmount(input), expected)).toBe(true);
  });

  it.each([
    '-50,000',
    '1.234.567',
    '50000đ',
    '1e3',
    'Infinity',
    '',
    '--1',
    '9007199254740993',
    '1'.repeat(400),
  ])('rejects %j instead of truncating it', (input) => {
    expect(parseMoneyLoverAmount(input)).toBeNull();
  });
});

describe('parseMoneyLoverDate', () => {
  it.each([
    ['30/11/2026', '2026-11-30'],
    ['1/3/2026', '2026-03-01'],
    ['29/02/2024', '2024-02-29'],
    [' 31/12/2026 ', '2026-12-31'],
  ])('converts %j to %j', (input, expected) => {
    expect(parseMoneyLoverDate(input)).toBe(expected);
  });

  it.each([
    '29/02/2025',
    '31/04/2026',
    '00/01/2026',
    '12/13/2026',
    '2026-11-30',
    '30/11/26',
    '',
  ])('rejects %j', (input) => {
    expect(parseMoneyLoverDate(input)).toBeNull();
  });
});
