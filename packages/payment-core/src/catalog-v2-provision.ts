import type { Product } from '@tuturuuu/payment/polar';
import legacyCatalog from './approved-workspace-prices.json';
import {
  getVersionedWorkspaceProductPrices,
  WORKSPACE_CATALOG_VERSION,
  workspaceCatalogOffers,
} from './workspace-catalog';

type Offer = ReturnType<typeof workspaceCatalogOffers>[number];

const TIER_NAMES = {
  plus: 'Plus',
  pro: 'Pro',
  max: 'Max',
  ultra: 'Ultra',
} as const;

/** Create payload for one versioned catalog product (seat-based USD + VND). */
export function catalogV2CreatePayload(offer: Offer, organizationId: string) {
  const price = (priceCurrency: 'usd' | 'vnd', pricePerSeat: number) => ({
    amountType: 'seat_based' as const,
    priceCurrency,
    taxBehavior: 'exclusive' as const,
    seatTiers: {
      seatTierType: 'volume' as const,
      tiers: [{ minSeats: 1, maxSeats: null, pricePerSeat }],
    },
  });
  return {
    organizationId,
    name: `Tuturuuu ${TIER_NAMES[offer.tier]} (${offer.term === 'month' ? 'Monthly' : 'Annual'})`,
    recurringInterval: offer.term,
    recurringIntervalCount: 1,
    // Private until the bound catalog is live; publishing is a separate step.
    visibility: 'private' as const,
    metadata: {
      catalog_version: WORKSPACE_CATALOG_VERSION,
      catalog_key: offer.key,
      product_tier: offer.tier.toUpperCase(),
    },
    prices: [price('usd', offer.unitAmount), price('vnd', offer.vndUnitAmount)],
  };
}

export type CatalogV2Action =
  | {
      kind: 'create';
      key: string;
      payload: ReturnType<typeof catalogV2CreatePayload>;
    }
  | { kind: 'retain'; key: string; productId: string }
  | { kind: 'hold'; key: string; reason: string };

/**
 * Plans creation of the versioned catalog products from a read-only snapshot
 * of every product in the organization. Never plans an edit, archive or
 * delete, and holds when an existing product claims a slot ambiguously.
 */
export function planCatalogV2Provision(
  products: readonly Product[],
  organizationId: string
): CatalogV2Action[] {
  if (!organizationId.trim()) throw new Error('Organization id is required');
  if (products.some((product) => product.organizationId !== organizationId))
    throw new Error('Snapshot contains products from another organization');
  const legacyIds = new Set(Object.values(legacyCatalog.productIds));
  return workspaceCatalogOffers().map((offer): CatalogV2Action => {
    const claims = products.filter(
      (product) =>
        product.metadata.catalog_version === WORKSPACE_CATALOG_VERSION &&
        product.metadata.catalog_key === offer.key
    );
    if (claims.length === 0)
      return {
        kind: 'create',
        key: offer.key,
        payload: catalogV2CreatePayload(offer, organizationId),
      };
    const product = claims[0]!;
    if (claims.length > 1)
      return { kind: 'hold', key: offer.key, reason: 'ambiguous_claim' };
    if (legacyIds.has(product.id) || product.isArchived)
      return { kind: 'hold', key: offer.key, reason: 'invalid_claim' };
    try {
      getVersionedWorkspaceProductPrices(product);
    } catch {
      return { kind: 'hold', key: offer.key, reason: 'claim_drift' };
    }
    return { kind: 'retain', key: offer.key, productId: product.id };
  });
}

/** Binding read back from one created or retained product. */
export function catalogV2Binding(product: Product) {
  const versioned = getVersionedWorkspaceProductPrices(product);
  if (!versioned) throw new Error('Product is not a versioned catalog product');
  return {
    key: versioned.offer.key,
    productId: product.id,
    priceId: versioned.usd.price.id,
    vndPriceId: versioned.vnd.price.id,
    vndUnitAmount: versioned.offer.vndUnitAmount,
    currency: 'usd',
    unitAmount: versioned.offer.unitAmount,
    pricingModel: 'seat_based',
    taxBehavior: 'exclusive',
    minSeats: 1,
    maxSeats: null,
  };
}
