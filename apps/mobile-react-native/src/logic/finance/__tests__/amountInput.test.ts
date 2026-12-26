import {
  normalizeAmountInput,
  parseAmountInputToMinor,
  toAmountInputText,
} from '../amountExpression';

const en = (raw: string, currency: string) =>
  parseAmountInputToMinor(raw, currency, '.', ',');
const vi = (raw: string, currency: string) =>
  parseAmountInputToMinor(raw, currency, ',', '.');

describe('typed amounts', () => {
  test('a comma and a point both work as the decimal sign in both languages', () => {
    for (const parse of [en, vi]) {
      expect(parse('100,50', 'USD')).toBe(10050n);
      expect(parse('100.50', 'USD')).toBe(10050n);
      expect(parse('0.125', 'KWD')).toBe(125n);
      expect(parse('0,125', 'KWD')).toBe(125n);
      expect(parse('5000.50', 'USD')).toBe(500050n);
    }
  });

  test('grouping counts only with three digits in every group', () => {
    expect(en('1,250.50', 'USD')).toBe(125050n);
    expect(vi('1.250,50', 'USD')).toBe(125050n);
    expect(en('1.250,50', 'USD')).toBe(125050n);
    expect(vi('1,250.50', 'USD')).toBe(125050n);
    expect(en('1.000.000', 'VND')).toBe(1000000n);
    expect(vi('1,000,000', 'VND')).toBe(1000000n);
    expect(en('1,0000', 'USD')).toBeNull();
    expect(vi('1.00.000', 'VND')).toBeNull();
  });

  test('an amount that could mean a thousandth of it is refused, not guessed', () => {
    expect(vi('1,000', 'USD')).toBeNull();
    expect(en('1.250', 'USD')).toBeNull();
    expect(en('1.250+1', 'USD')).toBeNull();
    expect(en('1.250', 'KWD')).toBe(1250n);
    expect(en('100*1.125', 'USD')).toBeNull();
    expect(en('100*1.15', 'USD')).toBe(11500n);
  });

  test('currencies without decimals group with both signs, typed or pasted', () => {
    for (const parse of [en, vi]) {
      expect(parse('50.000', 'VND')).toBe(50000n);
      expect(parse('50,000', 'VND')).toBe(50000n);
      expect(parse(' 50.000 ', 'VND')).toBe(50000n);
      expect(parse('1\u00a0250\u00a0000', 'VND')).toBe(1250000n);
      expect(parse('50.000+1', 'VND')).toBe(50001n);
      expect(parse('50.00', 'VND')).toBe(50n);
    }
    expect(en('100*1.125', 'VND')).toBeNull();
    expect(en('50.000*2', 'VND')).toBeNull();
  });

  test('currencies without cents refuse them in both languages', () => {
    expect(en('500,5', 'VND')).toBeNull();
    expect(vi('500.5', 'VND')).toBeNull();
  });

  test('a stored amount shown in a field is read back unchanged', () => {
    for (const [stored, currency, minor] of [
      ['1.250', 'KWD', 1250n],
      ['5000.50', 'USD', 500050n],
      ['-12.5', 'EUR', -1250n],
      ['50.000', 'VND', 50n],
      ['1.125', 'KWD', 1125n],
    ] as const) {
      expect(vi(toAmountInputText(stored, ','), currency)).toBe(minor);
      expect(en(toAmountInputText(stored, '.'), currency)).toBe(minor);
    }
  });

  test('every number of a calculation is read the same way', () => {
    expect(normalizeAmountInput('1.250,5 + 10,5', ',', '.')).toBe(
      '1250.5+10.5'
    );
  });
});
