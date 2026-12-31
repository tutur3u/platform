import 'server-only';

import type { InventoryStorefrontListingPayload } from '@tuturuuu/internal-api/inventory';
import { createPrivateInventoryClient } from './repository-shared';

/** Refuses a listing whose product, stock or bundle is not in the workspace. */
export async function assertListingTarget(
  wsId: string,
  payload: InventoryStorefrontListingPayload
) {
  const { inventory, sbAdmin } = await createPrivateInventoryClient();

  if ((payload.listingType ?? 'product') === 'product') {
    if (!payload.productId || !payload.unitId || !payload.warehouseId) {
      throw new Error('Invalid inventory listing product target');
    }

    const { data: product, error: productError } = await sbAdmin
      .from('workspace_products')
      .select('id')
      .eq('id', payload.productId)
      .eq('ws_id', wsId)
      .maybeSingle();
    if (productError) throw productError;

    const { data: stock, error: stockError } = await inventory
      .from('inventory_products')
      .select('product_id')
      .eq('product_id', payload.productId)
      .eq('unit_id', payload.unitId)
      .eq('warehouse_id', payload.warehouseId)
      .maybeSingle();
    if (stockError) throw stockError;
    if (!product || !stock) {
      throw new Error('Invalid inventory listing product target');
    }
    return;
  }

  const { data, error } = await inventory
    .from('inventory_bundles')
    .select('id')
    .eq('ws_id', wsId)
    .eq('id', payload.bundleId ?? '')
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('Invalid inventory listing bundle target');
}

/** Refuses a storefront that is deleted or in another workspace. */
export async function assertStorefrontTarget(
  wsId: string,
  storefrontId: string
) {
  const { inventory } = await createPrivateInventoryClient();
  const { data, error } = await inventory
    .from('inventory_storefronts')
    .select('id')
    .eq('id', storefrontId)
    .eq('ws_id', wsId)
    .is('deleted_at', null)
    .maybeSingle();

  if (error) throw error;
  if (!data) throw new Error('Invalid inventory storefront target');
}
