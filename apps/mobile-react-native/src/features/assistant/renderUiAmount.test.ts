import {
  parseRenderUiAmount,
  parseRenderUiNumber,
} from './assistantRenderUiParser';

describe('parseRenderUiAmount', () => {
  test('never turns a grouped amount into a thousandth of itself', () => {
    expect(parseRenderUiAmount('100,000', 'en')).not.toBe(100);
    expect(parseRenderUiAmount('100.000', 'vi')).not.toBe(100);
    expect(parseRenderUiAmount('100.000', 'en')).toBeNull();
    expect(parseRenderUiAmount('100,000', 'vi')).toBeNull();
  });

  test('reads a comma and a point as decimal sign in both languages', () => {
    expect(parseRenderUiAmount('100,50', 'en')).toBe(100.5);
    expect(parseRenderUiAmount('100.50', 'vi')).toBe(100.5);
    expect(parseRenderUiAmount('1.250,50', 'en')).toBe(1250.5);
    expect(parseRenderUiAmount('1,250.50', 'vi')).toBe(1250.5);
    expect(parseRenderUiAmount(12.5, 'vi')).toBe(12.5);
  });

  test('refuses text that is not a plain number', () => {
    expect(parseRenderUiAmount('12abc', 'en')).toBeNull();
    expect(parseRenderUiAmount('', 'en')).toBeNull();
  });

  test('parseRenderUiNumber only accepts plain server decimals', () => {
    expect(parseRenderUiNumber('100.50')).toBe(100.5);
    expect(parseRenderUiNumber('1.250')).toBe(1.25);
    expect(parseRenderUiNumber('100,50')).toBeNull();
    expect(parseRenderUiNumber('1,250.50')).toBeNull();
  });
});
