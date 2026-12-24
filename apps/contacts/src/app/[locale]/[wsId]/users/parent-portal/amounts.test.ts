import { describe, expect, it } from 'vitest';
import {
  addAmounts,
  formatMoney,
  groupDigits,
  invoiceStatus,
  negate,
} from './amounts';

describe('groupDigits', () => {
  it('keeps every digit of the decimal text', () => {
    expect(groupDigits('1500000', 'vi')).toBe('1.500.000');
    expect(groupDigits('700000.25', 'vi')).toBe('700.000,25');
    expect(groupDigits('12345678901234567890.25', 'en')).toBe(
      '12,345,678,901,234,567,890.25'
    );
  });
});

describe('invoice money', () => {
  it('adds decimal text exactly', () => {
    expect(addAmounts('160000', negate('10000.5'), '0.5')).toBe('150000');
    expect(addAmounts('0.1', '0.2')).toBe('0.3');
    expect(addAmounts('1', '-1.5')).toBe('-0.5');
  });

  it('never rounds an amount away', () => {
    expect(formatMoney('700000.25', 'VND', 'en')).toBe('700000.25 VND');
    expect(formatMoney('150000', 'VND', 'en')).toBe('₫150,000');
  });

  it.each([
    ['100', '100', 'paid'],
    ['100', '99.99', 'partial'],
    ['100', '0', 'unpaid'],
  ])('of %s with %s paid is %s', (amount, paid, status) => {
    expect(invoiceStatus(amount, paid)).toBe(status);
  });
});
