import { useMemo } from 'react';

/** The customer's referral discount for each promotion. */
export function useReferralDiscountMap(
  rows: Array<{
    calculated_discount_value: number | null;
    promo_id: string | null;
  }>
) {
  return useMemo(() => {
    const map = new Map<string, number>();
    for (const row of rows || []) {
      if (row?.promo_id) {
        map.set(row.promo_id, row.calculated_discount_value ?? 0);
      }
    }
    return map;
  }, [rows]);
}
