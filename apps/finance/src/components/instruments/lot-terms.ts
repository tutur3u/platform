import type { InstrumentRateTable } from './types';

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

/** What each certificate cost, or null when the total does not divide evenly. */
export function pricePerCertificate(
  pricePaid: number,
  quantity: number
): number | null {
  if (!Number.isInteger(quantity) || quantity < 1) return null;
  const each = pricePaid / quantity;
  return Number.isSafeInteger(each) && each > 0 ? each : null;
}
