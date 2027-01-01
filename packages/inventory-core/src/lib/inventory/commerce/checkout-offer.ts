import type { InventoryPublicStorefrontResponse } from '@tuturuuu/internal-api/inventory';

/** A checkout line names something this storefront does not offer. */
export class CheckoutItemUnavailableError extends Error {
  readonly code = 'checkout_item_unavailable';

  constructor() {
    super(
      'An item in this order is not available in this shop. Reload the page and check your cart.'
    );
    this.name = 'CheckoutItemUnavailableError';
  }
}

/** Refuses a line before anything is reserved or sent to a payment provider. */
export function assertCheckoutItemsOffered(
  lines: readonly { bundleId?: string; listingId?: string }[],
  payload: InventoryPublicStorefrontResponse
) {
  const bundleIds = new Set((payload.bundles ?? []).map(({ id }) => id));
  const listingIds = new Set((payload.listings ?? []).map(({ id }) => id));

  for (const line of lines) {
    const offered = line.listingId
      ? listingIds.has(line.listingId)
      : Boolean(line.bundleId && bundleIds.has(line.bundleId));
    if (!offered) throw new CheckoutItemUnavailableError();
  }
}
