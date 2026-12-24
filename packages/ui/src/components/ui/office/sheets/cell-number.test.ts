import { describe, expect, it } from 'vitest';
import { cellNumber } from './cell-number';

describe('cellNumber', () => {
  it.each([
    ['12.50', 12.5],
    ['10.00', 10],
    ['1.0', 1],
    ['-3.20', -3.2],
    ['42', 42],
    ['-0', 0],
  ])('counts %s', (source, value) => {
    expect(cellNumber(source)).toBe(value);
  });

  it.each(['12,50', '1.500.000', '007', '1e3', ' 1', '9007199254740993', ''])(
    'leaves %j as text',
    (source) => {
      expect(cellNumber(source)).toBeNull();
    }
  );
});
