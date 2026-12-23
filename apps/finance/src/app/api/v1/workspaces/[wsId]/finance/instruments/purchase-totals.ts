import {
  addDays,
  type LotContext,
  type RateChange,
  type SaleBreakdown,
  saleBreakdown,
} from '@tuturuuu/finance-core/instruments';
import type { DbLotRow } from './portfolio-math';

export interface PricedLot {
  breakdown: SaleBreakdown | null;
  ctx: LotContext | null;
  rateChanges: RateChange[] | null;
}

/** Why a purchase has no totals. */
export type NoTotals = 'hidden' | 'mixed_currencies' | 'unpriceable';

export interface PurchaseTotals {
  /** The purchase, or the lot when it was entered by itself. */
  purchaseId: string;
  lotIds: string[];
  currency: string | null;
  totals: {
    /** For the certificates still held. */
    paid: number;
    couponsPaid: number;
    /** What the bank would pay today. */
    saleValue: number;
    /** With the coupons already paid. */
    earned: number;
  } | null;
  noTotals: NoTotals | null;
  /** The first day on which a line gets another rate. */
  nextRateChange: {
    date: string;
    dayBefore: string;
    kind: 'drop' | 'rise';
    /** For the whole purchase, if sold on `dayBefore` and on `date`. */
    earnedDayBefore: number;
    earnedOnDate: number;
  } | null;
}

/** An exact sum, or null when it is too large to be one. */
function exactSum(amounts: number[]): number | null {
  const sum = amounts.reduce((total, amount) => total + BigInt(amount), 0n);
  const plain = Number(sum);
  return Number.isSafeInteger(plain) ? plain : null;
}

/** What all lines earn when sold on `date`, or null when one has no rate. */
function earnedOn(lines: LotContext[], date: string): number | null {
  try {
    return exactSum(
      lines.map(
        ({ lot, table }) => saleBreakdown(lot, table, [], date).tableReturn
      )
    );
  } catch {
    return null;
  }
}

function nextRateChange(
  lines: Array<{ ctx: LotContext; rateChanges: RateChange[] | null }>
): PurchaseTotals['nextRateChange'] {
  const first = lines.flatMap(({ rateChanges }) => rateChanges?.[0] ?? []);
  const date = first
    .map((change) => change.date)
    .sort((a, b) => a.localeCompare(b))[0];
  if (!date) return null;
  const dayBefore = addDays(date, -1);
  const contexts = lines.map(({ ctx }) => ctx);
  const earnedDayBefore = earnedOn(contexts, dayBefore);
  const earnedOnDate = earnedOn(contexts, date);
  if (earnedDayBefore === null || earnedOnDate === null) return null;
  return {
    date,
    dayBefore,
    earnedDayBefore,
    earnedOnDate,
    // Lines can change on one day in both directions; a drop needs attention.
    kind: first.some((c) => c.date === date && c.kind === 'drop')
      ? 'drop'
      : 'rise',
  };
}

/**
 * The totals of lots bought together. A line that is hidden or has no price
 * leaves the whole purchase without totals, so a part never looks like all of it.
 */
export function purchaseTotals(
  lots: DbLotRow[],
  priced: Map<string, PricedLot>,
  currencyOf: (lotId: string) => string | null
): PurchaseTotals[] {
  const purchases = new Map<string, DbLotRow[]>();
  for (const lot of lots) {
    const key = lot.purchase_id ?? lot.id;
    purchases.set(key, [...(purchases.get(key) ?? []), lot]);
  }
  return [...purchases].map(([purchaseId, members]) => {
    const lotIds = members.map((lot) => lot.id);
    const hidden = members.some(
      (lot) => lot.is_redacted || lot.purchase_has_hidden_lines
    );
    const currencies = new Set(lotIds.map(currencyOf));
    const currency = currencies.size === 1 ? ([...currencies][0] ?? null) : null;
    const without = (noTotals: NoTotals): PurchaseTotals => ({
      currency: hidden ? null : currency,
      lotIds,
      nextRateChange: null,
      noTotals,
      purchaseId,
      totals: null,
    });
    if (hidden) return without('hidden');
    if (currencies.size > 1) return without('mixed_currencies');

    const lines: Array<{
      breakdown: SaleBreakdown;
      ctx: LotContext;
      rateChanges: RateChange[] | null;
    }> = [];
    for (const id of lotIds) {
      const line = priced.get(id);
      if (!line?.breakdown || !line.ctx) return without('unpriceable');
      lines.push({
        breakdown: line.breakdown,
        ctx: line.ctx,
        rateChanges: line.rateChanges,
      });
    }
    const sum = (amount: (line: SaleBreakdown) => number) =>
      exactSum(lines.map(({ breakdown }) => amount(breakdown)));
    const paid = sum((line) => line.principal);
    const couponsPaid = sum((line) => line.couponsNetted);
    const saleValue = sum((line) => line.proceeds);
    const earned = sum((line) => line.tableReturn);
    if (
      paid === null ||
      couponsPaid === null ||
      saleValue === null ||
      earned === null
    ) {
      return without('unpriceable');
    }
    return {
      currency,
      lotIds,
      nextRateChange: nextRateChange(lines),
      noTotals: null,
      purchaseId,
      totals: { couponsPaid, earned, paid, saleValue },
    };
  });
}
