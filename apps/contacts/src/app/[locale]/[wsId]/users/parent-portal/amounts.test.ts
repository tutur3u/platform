import { describe, expect, it } from 'vitest';
import { groupDigits } from './amounts';

describe('groupDigits', () => {
  it('keeps every digit of the decimal text', () => {
    expect(groupDigits('1500000', 'vi')).toBe('1.500.000');
    expect(groupDigits('700000.25', 'vi')).toBe('700.000,25');
    expect(groupDigits('12345678901234567890.25', 'en')).toBe(
      '12,345,678,901,234,567,890.25'
    );
  });
});
