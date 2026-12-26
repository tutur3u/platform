import { parseAnnualInterestRate } from './walletValidation';

describe('parseAnnualInterestRate', () => {
  test('reads three decimals with a comma or a point, never as thousands', () => {
    expect(parseAnnualInterestRate('5,125')).toBe(5.125);
    expect(parseAnnualInterestRate('5.125')).toBe(5.125);
    expect(parseAnnualInterestRate('7,125')).toBe(7.125);
    expect(parseAnnualInterestRate('7.125')).toBe(7.125);
    expect(parseAnnualInterestRate(',5')).toBe(0.5);
  });

  test('refuses what is not one number up to 100', () => {
    for (const raw of [
      '',
      '0',
      '100,5',
      '1,2,3',
      '1,250.50',
      '1.250,50',
      '4 8',
      '-1',
      '5%',
    ]) {
      expect(parseAnnualInterestRate(raw)).toBeNull();
    }
  });
});
