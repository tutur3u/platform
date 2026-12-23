import { describe, expect, it } from 'vitest';
import { splitCouponPayment } from './coupon-split';

describe('one coupon payment for several lots', () => {
  it.each([
    [9_000_000, [2, 1], [6_000_000, 3_000_000]],
    [10_000_001, [2, 1], [6_666_666, 3_333_335]],
    [10, [3], [10]],
    [7, [1, 1, 5], [1, 1, 5]],
  ])('%i over %j is %j', (total, quantities, parts) => {
    expect(splitCouponPayment(total, quantities)).toEqual(parts);
    expect(parts.reduce((sum, part) => sum + part, 0)).toBe(total);
  });

  it.each([
    [2, [2, 1]],
    [0, [1]],
    [10.5, [1]],
    [10, []],
    [10, [0, 1]],
    [10, [1.5]],
    [Number.MAX_SAFE_INTEGER + 1, [1]],
  ])('%d over %j cannot be divided', (total, quantities) => {
    expect(splitCouponPayment(total, quantities)).toBeNull();
  });
});
