/**
 * How one coupon payment divides over the lots it was for, by certificates held.
 * Every certificate gets the same whole amount, and what is left over goes to the
 * last lot, so the parts always add up to the payment. Null when the payment is
 * too small to give every certificate something.
 */
export function splitCouponPayment(
  total: number,
  quantities: number[]
): number[] | null {
  const held = quantities.reduce((sum, quantity) => sum + quantity, 0);
  if (
    !Number.isSafeInteger(total) ||
    !Number.isSafeInteger(held) ||
    quantities.some((q) => !Number.isInteger(q) || q < 1) ||
    held < 1 ||
    total < held
  ) {
    return null;
  }
  const each = Math.floor(total / held);
  const parts = quantities.map((quantity) => quantity * each);
  parts[parts.length - 1]! += total - held * each;
  return parts;
}
