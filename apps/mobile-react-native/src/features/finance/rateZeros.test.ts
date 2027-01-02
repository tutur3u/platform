import { toAmountInputText } from '../../logic/finance/amountExpression';
import { parseFinanceRate } from './financeHelpers';
import { parsePromotionValue } from './promotionLogic';

const written: [string, string][] = [
  ['0', '0'],
  ['0.00', '0'],
  ['7', '7'],
  ['10', '10'],
  ['10.', '10'],
  ['10.00', '10'],
  ['100', '100'],
  ['007.50', '7.5'],
  ['.50', '0.5'],
  ['0.050', '0.05'],
  ['1.0010', '1.001'],
  [`0.${'0'.repeat(500)}100`, `0.${'0'.repeat(500)}1`],
];

test.each(written)('a rate of %s has no zeros at its end', (raw, canonical) => {
  expect(parseFinanceRate(raw, 'en')?.canonical).toBe(canonical);
});

test.each(written)('a discount of %s has none either', (raw, canonical) => {
  expect(parsePromotionValue(raw, true, 'USD', 'en')).toBe(canonical);
});

test('three decimals are written with fewer or more', () => {
  expect(toAmountInputText('1.250', '.')).toBe('1.25');
  expect(toAmountInputText('10.000', ',')).toBe('10');
  expect(toAmountInputText('-1.200', ',')).toBe('-1,2');
  expect(toAmountInputText('1.125', '.')).toBe('1.1250');
  expect(toAmountInputText('100', '.')).toBe('100');
});
