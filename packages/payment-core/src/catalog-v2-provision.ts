import type { Product } from '@tuturuuu/payment/polar';
import legacyCatalog from './approved-workspace-prices.json';
import {
  type SelectedWorkspaceCatalog,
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
  | {
      kind: 'retain';
      key: string;
      productId: string;
      priceId: string;
      vndPriceId: string;
      visibility: string;
    }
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
    let versioned: ReturnType<typeof getVersionedWorkspaceProductPrices>;
    try {
      versioned = getVersionedWorkspaceProductPrices(product);
    } catch {
      return { kind: 'hold', key: offer.key, reason: 'claim_drift' };
    }
    if (!versioned)
      return { kind: 'hold', key: offer.key, reason: 'claim_drift' };
    return {
      kind: 'retain',
      key: offer.key,
      productId: product.id,
      priceId: versioned.usd.price.id,
      vndPriceId: versioned.vnd.price.id,
      visibility: product.visibility,
    };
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

/**
 * Publishing is allowed only when every slot is a retained product whose
 * product and price ids equal the active bound catalog. Publishing before the
 * bound catalog serves would project the products as archived at that
 * provider version and strand them.
 */
export function assertPublishMatchesBoundCatalog(
  actions: readonly CatalogV2Action[],
  catalog: SelectedWorkspaceCatalog | null
) {
  if (!catalog) throw new Error('Bound catalog is not active in this checkout');
  if (actions.length !== catalog.length)
    throw new Error('Publish plan does not cover the bound catalog');
  for (const offer of catalog) {
    const action = actions.find((item) => item.key === offer.key);
    if (
      action?.kind !== 'retain' ||
      action.productId !== offer.productId ||
      action.priceId !== offer.priceId ||
      action.vndPriceId !== offer.vndPriceId
    )
      throw new Error(`Publish slot ${offer.key} does not match its binding`);
  }
}
