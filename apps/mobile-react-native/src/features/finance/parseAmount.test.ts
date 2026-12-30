import { normalizeLocalizedAmount, parseLocalizedAmount } from './parseAmount';

describe('parseLocalizedAmount', () => {
  it('accepts English grouping, decimals, and simple arithmetic expressions', () => {
    expect(normalizeLocalizedAmount('1,250.50', 'en')).toBe('1250.50');
    expect(parseLocalizedAmount('1,250.50', 'USD', 'en')).toBe(1250.5);
    expect(parseLocalizedAmount('10+5', 'USD', 'en')).toBe(15);
    expect(parseLocalizedAmount('1,000+500-250', 'USD', 'en')).toBe(1250);
    expect(parseLocalizedAmount('12.5*2', 'USD', 'en')).toBe(25);
  });

  it('accepts Vietnamese grouping, comma decimals, and expressions', () => {
    expect(normalizeLocalizedAmount('1.000.000', 'vi')).toBe('1000000');
    expect(parseLocalizedAmount('1.000.000', 'VND', 'vi')).toBe(1_000_000);
    expect(parseLocalizedAmount('1.000,50', 'USD', 'vi')).toBe(1000.5);
    expect(parseLocalizedAmount('50.000+25.000', 'VND', 'vi')).toBe(75_000);
  });

  it('rejects decimals for zero-decimal currencies and enforces three-decimal precision', () => {
    expect(parseLocalizedAmount('100.55', 'VND', 'en')).toBeNull();
    expect(parseLocalizedAmount('100,55', 'VND', 'vi')).toBeNull();
    expect(parseLocalizedAmount('100.5', 'KRW', 'en')).toBeNull();
    expect(parseLocalizedAmount('100', 'KRW', 'en')).toBe(100);
    expect(parseLocalizedAmount('10.125', 'KWD', 'en')).toBe(10.125);
    expect(parseLocalizedAmount('10.1255', 'KWD', 'en')).toBeNull();
  });

  it('rejects empty, zero, negative, divide-by-zero, and non-numeric inputs', () => {
    expect(parseLocalizedAmount('', 'USD', 'en')).toBeNull();
    expect(parseLocalizedAmount('0', 'USD', 'en')).toBeNull();
    expect(parseLocalizedAmount('-10', 'USD', 'en')).toBeNull();
    expect(parseLocalizedAmount('10/0', 'USD', 'en')).toBeNull();
    expect(parseLocalizedAmount('abc', 'USD', 'en')).toBeNull();
  });

  it('reads typed and pasted EN/VI amounts across VND and USD and refuses ambiguous values', () => {
    for (const locale of ['en', 'vi'] as const) {
      expect(parseLocalizedAmount('50.000', 'VND', locale)).toBe(50000);
      expect(parseLocalizedAmount('50,000', 'VND', locale)).toBe(50000);
      expect(parseLocalizedAmount('100.50', 'USD', locale)).toBe(100.5);
      expect(parseLocalizedAmount('100,50', 'USD', locale)).toBe(100.5);
      expect(parseLocalizedAmount('1.250,50', 'USD', locale)).toBe(1250.5);
      expect(parseLocalizedAmount('1,250.50', 'USD', locale)).toBe(1250.5);
    }
    expect(parseLocalizedAmount('1.250', 'USD', 'en')).toBeNull();
    expect(parseLocalizedAmount('1,000', 'USD', 'vi')).toBeNull();
    expect(parseLocalizedAmount('0.1+0.2', 'USD', 'en')).toBe(0.3);
  });
});
