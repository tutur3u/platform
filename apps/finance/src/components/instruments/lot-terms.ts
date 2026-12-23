import type { InstrumentRateTable, RateTableTier } from './types';

/** The product's table in force on a purchase date, as the server picks it. */
export function rateTableOn(
  tables: InstrumentRateTable[],
  productId: string | undefined,
  date: string
): InstrumentRateTable | null {
  return (
    tables
      .filter(
        (table) =>
          table.product_id === productId &&
          (table.status === 'active' || table.status === 'superseded') &&
          table.effective_from <= date &&
          (!table.effective_to || table.effective_to >= date)
      )
      .sort((a, b) => Number(b.version) - Number(a.version))[0] ?? null
  );
}

/** The tier the amount paid falls in. An upper bound belongs to its own tier. */
export function suggestedTier(
  tiers: RateTableTier[],
  amount: number
): RateTableTier | null {
  return (
    tiers.find(
      (tier) =>
        amount >= tier.min_amount &&
        (tier.max_amount === null || amount <= tier.max_amount)
    ) ?? null
  );
}

/** What each certificate cost, or null when the total does not divide evenly. */
export function pricePerCertificate(
  pricePaid: number,
  quantity: number
): number | null {
  if (!Number.isInteger(quantity) || quantity < 1) return null;
  const each = pricePaid / quantity;
  return Number.isSafeInteger(each) && each > 0 ? each : null;
}

/** Tiers are shown from T1, and stored from 0. */
export const tierName = (index: number) => `T${index + 1}`;
