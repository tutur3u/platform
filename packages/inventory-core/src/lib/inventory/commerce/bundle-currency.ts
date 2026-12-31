import 'server-only';

import type {
  InventoryBundle,
  InventoryBundlePayload,
  InventoryPublicStorefrontResponse,
} from '@tuturuuu/internal-api/inventory';
import type { createAdminClient } from '@tuturuuu/supabase/next/server';
import { readWorkspaceDefaultCurrency } from '../workspace-currency';

type AdminClient = Awaited<ReturnType<typeof createAdminClient>>;

type BundlePricing = Pick<
  InventoryBundlePayload,
  'categoryCandidateScope' | 'pricingMode'
> & {
  categoryComponents?: readonly unknown[];
  components?: readonly unknown[];
};

export const BUNDLE_CURRENCY_ERROR_CODE = 'bundle_currency_mismatch';

/**
 * The bundle takes prices from stock, which is priced in the workspace's
 * currency, but the storefront sells in another one.
 */
export class BundleCurrencyError extends Error {
  readonly code = BUNDLE_CURRENCY_ERROR_CODE;

  constructor() {
    super(
      "This bundle takes prices from stock, which are in the workspace's currency, but the storefront sells in another one. Give the bundle a fixed price, and offer choices only from the storefront's listings."
    );
    this.name = 'BundleCurrencyError';
  }
}

/**
 * Stock prices are used for the fixed components of a bundle priced by its
 * items, and for choices from all stock. Choices from published listings use
 * the listing's price, which is already in the storefront's currency.
 */
export function usesStockPrices(bundle: BundlePricing) {
  return Boolean(
    (bundle.pricingMode === 'selected_items' && bundle.components?.length) ||
    (bundle.categoryCandidateScope === 'all_stock' &&
      bundle.categoryComponents?.length)
  );
}

function isSameCurrency(left: string | null, right: string) {
  return left?.trim().toUpperCase() === right.trim().toUpperCase();
}

/**
 * Leaves out the bundles, and their listings, that have no price in the
 * storefront's currency. Checkout accepts only what this payload offers.
 */
export async function withoutOtherCurrencyBundles(
  payload: InventoryPublicStorefrontResponse,
  sbAdmin: AdminClient
): Promise<InventoryPublicStorefrontResponse> {
  const stockPriced = (payload.bundles ?? []).filter(usesStockPrices);
  if (!stockPriced.length) return payload;

  const { currency, wsId } = payload.storefront;
  if (
    isSameCurrency(currency, await readWorkspaceDefaultCurrency(wsId, sbAdmin))
  ) {
    return payload;
  }

  const hidden = new Set(stockPriced.map((bundle) => bundle.id));
  return {
    ...payload,
    bundles: payload.bundles.filter((bundle) => !hidden.has(bundle.id)),
    listings: (payload.listings ?? []).filter(
      (listing) => !listing.bundleId || !hidden.has(listing.bundleId)
    ),
  };
}

async function assertStorefrontsUseWorkspaceCurrency(
  wsId: string,
  storefrontIds: string[],
  sbAdmin: AdminClient
) {
  if (!storefrontIds.length) return;

  const [workspaceCurrency, { data, error }] = await Promise.all([
    readWorkspaceDefaultCurrency(wsId, sbAdmin),
    sbAdmin
      .schema('private')
      .from('inventory_storefronts')
      .select('currency')
      .eq('ws_id', wsId)
      .in('id', storefrontIds),
  ]);
  if (error) throw error;

  if (
    (data ?? []).some(
      ({ currency }) => !isSameCurrency(currency, workspaceCurrency)
    )
  ) {
    throw new BundleCurrencyError();
  }
}

async function readBundleComponents(bundleId: string, sbAdmin: AdminClient) {
  const inventory = sbAdmin.schema('private');
  const [components, categoryComponents] = await Promise.all([
    inventory
      .from('inventory_bundle_components')
      .select('id')
      .eq('bundle_id', bundleId)
      .limit(1),
    inventory
      .from('inventory_bundle_category_components')
      .select('id')
      .eq('bundle_id', bundleId)
      .limit(1),
  ]);
  if (components.error) throw components.error;
  if (categoryComponents.error) throw categoryComponents.error;

  return {
    categoryComponents: categoryComponents.data ?? [],
    components: components.data ?? [],
  };
}

/** Checks a bundle that is about to be saved in every shop that sells it. */
export async function assertBundleCurrency(
  wsId: string,
  bundleId: string | null,
  bundle: BundlePricing & Pick<InventoryBundlePayload, 'storefrontId'>,
  sbAdmin: AdminClient
) {
  if (!bundleId && !bundle.storefrontId) return;

  // A partial update leaves the components it does not name as they are.
  const stored =
    bundleId && !(bundle.components && bundle.categoryComponents)
      ? await readBundleComponents(bundleId, sbAdmin)
      : { categoryComponents: [], components: [] };
  if (
    !usesStockPrices({
      ...bundle,
      categoryComponents:
        bundle.categoryComponents ?? stored.categoryComponents,
      components: bundle.components ?? stored.components,
    })
  ) {
    return;
  }

  const storefrontIds = new Set<string>();
  if (bundle.storefrontId) storefrontIds.add(bundle.storefrontId);
  if (bundleId) {
    const { data, error } = await sbAdmin
      .schema('private')
      .from('inventory_storefront_listings')
      .select('storefront_id')
      .eq('ws_id', wsId)
      .eq('bundle_id', bundleId)
      .eq('status', 'published');
    if (error) throw error;
    for (const listing of data ?? []) storefrontIds.add(listing.storefront_id);
  }

  await assertStorefrontsUseWorkspaceCurrency(
    wsId,
    [...storefrontIds],
    sbAdmin
  );
}

/** Checks a stored bundle that is about to be listed in a storefront. */
export async function assertBundleListingCurrency(
  wsId: string,
  storefrontId: string,
  bundleId: string,
  sbAdmin: AdminClient
) {
  const { data, error } = await sbAdmin
    .schema('private')
    .from('inventory_bundles')
    .select('pricing_mode, category_candidate_scope')
    .eq('id', bundleId)
    .eq('ws_id', wsId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('Invalid inventory listing bundle target');

  if (
    !usesStockPrices({
      ...(await readBundleComponents(bundleId, sbAdmin)),
      categoryCandidateScope:
        data.category_candidate_scope as InventoryBundle['categoryCandidateScope'],
      pricingMode: data.pricing_mode as InventoryBundle['pricingMode'],
    })
  ) {
    return;
  }

  await assertStorefrontsUseWorkspaceCurrency(wsId, [storefrontId], sbAdmin);
}
