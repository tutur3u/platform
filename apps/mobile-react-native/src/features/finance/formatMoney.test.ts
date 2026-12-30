import {
  currencyFractionDigits,
  formatExpenseTotal,
  formatMoney,
  MASKED_AMOUNT,
  moneyAccessibilityLabel,
  UNICODE_MINUS,
  UNREADABLE_AMOUNT,
} from './formatMoney';

describe('formatMoney', () => {
  test('formats common currencies with exact decimal digits and symbols', () => {
    expect(formatMoney('1234.5', 'USD')).toBe('$1,234.50');
    expect(formatMoney('1500000', 'VND')).toBe('1.500.000 \u20ab');
    expect(formatMoney('1500000.6', 'VND')).toBe('1.500.001 \u20ab');
    expect(formatMoney('9800', 'JPY')).toBe('\u00a59,800');
    expect(formatMoney('42.99', 'EUR')).toBe('\u20ac42.99');
    expect(formatMoney('19.95', 'GBP')).toBe('\u00a319.95');
    expect(formatMoney('100.125', 'KWD')).toBe('KWD 100.125');
    expect(formatMoney('500', 'SGD')).toBe('SGD 500.00');
  });

  test('handles signs, signed flag, and approximate prefix', () => {
    expect(formatMoney('-250.4', 'USD')).toBe(`${UNICODE_MINUS}$250.40`);
    expect(formatMoney('250.4', 'USD', { signed: true })).toBe('+$250.40');
    expect(formatMoney('-50000', 'VND', { signed: true })).toBe(
      `${UNICODE_MINUS}50.000 \u20ab`
    );
    expect(
      formatMoney('50000', 'VND', { signed: true, approximate: true })
    ).toBe('≈ +50.000 \u20ab');
    expect(formatMoney('-10.00', 'EUR', { approximate: true })).toBe(
      `≈ ${UNICODE_MINUS}\u20ac10.00`
    );
  });

  test('never attaches + or − to zero (including -0 and values rounding to zero)', () => {
    expect(formatMoney('0', 'USD', { signed: true })).toBe('$0.00');
    expect(formatMoney('-0', 'USD', { signed: true })).toBe('$0.00');
    expect(formatMoney(-0, 'VND', { signed: true })).toBe('0 \u20ab');
    expect(formatMoney('-0.001', 'USD', { signed: true })).toBe('$0.00');
    expect(formatMoney('-0.4', 'VND', { signed: true })).toBe('0 \u20ab');
  });

  test('preserves exact digits for very large server decimal values beyond Number.MAX_SAFE_INTEGER', () => {
    expect(formatMoney('999999999999999999999.99', 'USD')).toBe(
      '$999,999,999,999,999,999,999.99'
    );
    expect(formatMoney('123456789012345678901234', 'VND')).toBe(
      '123.456.789.012.345.678.901.234 \u20ab'
    );
    expect(formatMoney('-9007199254740993.45', 'EUR', { signed: true })).toBe(
      `${UNICODE_MINUS}\u20ac9,007,199,254,740,993.45`
    );
  });

  test('masks hidden or null amounts and exposes screen-reader label for unreadable values', () => {
    expect(formatMoney('1200', 'USD', { showAmounts: false })).toBe(
      MASKED_AMOUNT
    );
    expect(formatMoney(null, 'USD')).toBe(MASKED_AMOUNT);
    expect(formatMoney('not-a-number', 'USD')).toBe(UNREADABLE_AMOUNT);

    expect(
      moneyAccessibilityLabel(UNREADABLE_AMOUNT, {
        showAmounts: true,
        hiddenLabel: 'Hidden amount',
        unreadableLabel: 'Unavailable amount',
      })
    ).toBe('Unavailable amount');

    expect(
      moneyAccessibilityLabel(MASKED_AMOUNT, {
        showAmounts: false,
        hiddenLabel: 'Số tiền đã ẩn',
        unreadableLabel: 'Số tiền không hợp lệ',
      })
    ).toBe('Số tiền đã ẩn');
  });

  test('treats all 17 ISO zero-decimal currencies as 0-decimal and prefixes minus on positive expense magnitudes', () => {
    expect(currencyFractionDigits('KRW')).toBe(0);
    expect(currencyFractionDigits('CLP')).toBe(0);
    expect(currencyFractionDigits('ISK')).toBe(0);
    expect(currencyFractionDigits('BIF')).toBe(0);
    expect(formatMoney('50000', 'KRW')).toBe('KRW 50,000');

    expect(formatExpenseTotal('500.25', 'USD')).toBe(`${UNICODE_MINUS}$500.25`);
    expect(formatExpenseTotal('-500.25', 'USD')).toBe(
      `${UNICODE_MINUS}$500.25`
    );
    expect(formatExpenseTotal('0', 'USD')).toBe('$0.00');
  });
});
