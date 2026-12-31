import 'server-only';

import type { TypedSupabaseClient } from '@tuturuuu/supabase/next/client';
import { readWorkspaceDefaultCurrency } from '../workspace-currency';

/** Stock is priced in the workspace's currency, the storefront in another. */
export class StockCurrencyError extends Error {
  readonly code = 'stock_currency_mismatch';

  constructor() {
    super(
      "Stock prices are in the workspace's currency, but this storefront sells in another one. Create the listings one by one with a price in the storefront's currency."
    );
    this.name = 'StockCurrencyError';
  }
}

/** Whether a stock price is also a price in the storefront's currency. */
export async function canListAtStockPrice(
  wsId: string,
  storefrontCurrency: string,
  sbAdmin: TypedSupabaseClient
) {
  const workspaceCurrency = await readWorkspaceDefaultCurrency(wsId, sbAdmin);
  return storefrontCurrency.trim().toUpperCase() === workspaceCurrency;
}
