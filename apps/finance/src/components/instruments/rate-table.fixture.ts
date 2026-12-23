import type { InstrumentRateTable } from './types';

/** Invented rates for tests: one period and one tier, long in force. */
export const flatRates = (productId: string): InstrumentRateTable =>
  ({
    bands: [{ band_index: 0, max_days: 1830, min_days: 1 }],
    cells: [{ annual_rate: 8, band_index: 0, tier_index: 0 }],
    effective_from: '2020-01-01',
    effective_to: null,
    id: `rates-${productId}`,
    product_id: productId,
    source_note: null,
    status: 'active',
    tiers: [{ max_amount: null, min_amount: 0, tier_index: 0 }],
    version: '1',
  }) as InstrumentRateTable;
