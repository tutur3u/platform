import 'server-only';

import type {
  InventoryStorefrontListingPayload,
  InventoryStorefrontListingVariantPayload,
} from '@tuturuuu/internal-api/inventory';
import {
  assertPriceUnit,
  getNewPrices,
  onlyIfPriceUnchanged,
  type StoredPrice,
} from './listing-price-unit';
import { scheduleInventoryPolarProductArchive } from './polar-product-sync';
import {
  createPrivateInventoryClient,
  type SupabaseErrorLike,
} from './repository-shared';

export type ListingOptionMap = Map<
  string,
  { groupId: string; values: Map<string, string> }
>;

/** Returns the price of the variant's stock, which must be in the workspace. */
async function readVariantStockPrice(
  wsId: string,
  variant: InventoryStorefrontListingVariantPayload
) {
  const { inventory, sbAdmin } = await createPrivateInventoryClient();
  const { data: product, error: productError } = await sbAdmin
    .from('workspace_products')
    .select('id')
    .eq('id', variant.productId)
    .eq('ws_id', wsId)
    .maybeSingle();
  if (productError) throw productError;

  const { data: stock, error: stockError } = await inventory
    .from('inventory_products')
    .select('price')
    .eq('product_id', variant.productId)
    .eq('unit_id', variant.unitId)
    .eq('warehouse_id', variant.warehouseId)
    .maybeSingle();
  if (stockError) throw stockError;
  if (!product || !stock) {
    throw new Error('Invalid inventory variant stock target');
  }
  return stock.price;
}

export type StoredVariant = StoredPrice & {
  id: string;
  polarProductId: string | null;
};

/**
 * Reads the stored variants and refuses the whole save if the stock or a new
 * price of one variant isn't valid. Runs before anything is written.
 */
export async function prepareListingVariants(
  wsId: string,
  storefrontId: string,
  listingId: string | null,
  variants: InventoryStorefrontListingPayload['variants']
): Promise<StoredVariant[]> {
  if (!variants) return [];

  let stored: StoredVariant[] = [];
  if (listingId) {
    const { inventory } = await createPrivateInventoryClient();
    const { data, error } = await inventory
      .from('inventory_storefront_listing_variants')
      .select(
        'id, polar_product_id, price, compare_at_price, product_id, unit_id, warehouse_id'
      )
      .eq('listing_id', listingId);
    if (error) throw error;
    stored = (data ?? []).map((row) => ({
      compareAtPrice: row.compare_at_price,
      id: row.id,
      polarProductId: row.polar_product_id,
      price: row.price,
      productId: row.product_id,
      unitId: row.unit_id,
      warehouseId: row.warehouse_id,
    }));
  }

  for (const variant of variants) {
    const stockPrice = await readVariantStockPrice(wsId, variant);
    const before = stored.find((row) => row.id === variant.id);
    await assertPriceUnit(
      wsId,
      storefrontId,
      getNewPrices(variant, before),
      stockPrice
    );
  }
  return stored;
}

type Inventory = Awaited<
  ReturnType<typeof createPrivateInventoryClient>
>['inventory'];

type SavedVariant = {
  id: string;
  imageUrl: string | null;
  polarProductId: string | null;
  price: number;
  status: NonNullable<InventoryStorefrontListingVariantPayload['status']>;
  title: string | null;
};

/** Replaces the option values of a variant. */
async function linkVariantOptions(
  inventory: Inventory,
  listingId: string,
  variantId: string,
  labels: Record<string, string>,
  optionMap: ListingOptionMap
) {
  const { error: deleteError } = await inventory
    .from('inventory_listing_variant_option_values')
    .delete()
    .eq('variant_id', variantId);
  if (deleteError) throw deleteError;

  const rows: Array<{
    group_id: string;
    listing_id: string;
    value_id: string;
    variant_id: string;
  }> = [];
  for (const [groupName, label] of Object.entries(labels)) {
    const group = optionMap.get(groupName);
    const valueId = group?.values.get(label);
    if (group && valueId) {
      rows.push({
        group_id: group.groupId,
        listing_id: listingId,
        value_id: valueId,
        variant_id: variantId,
      });
    }
  }
  if (!rows.length) return;
  const { error } = await inventory
    .from('inventory_listing_variant_option_values')
    .insert(rows as never);
  if (error) throw error;
}

/**
 * Saves the listing's variants (by id, preserving the Polar mapping of kept
 * rows), each with its option values, and deletes removed ones, archiving their
 * Polar product.
 *
 * A variant that somebody else has changed since it was checked keeps its data
 * and option values, and sets `changed`. The caller must then keep all options,
 * because deleting one takes it away from such a variant.
 */
export async function saveListingVariants(
  inventory: Inventory,
  wsId: string,
  listingId: string,
  listingPrice: number,
  variants: NonNullable<InventoryStorefrontListingPayload['variants']>,
  optionMap: ListingOptionMap,
  stored: StoredVariant[]
): Promise<{ changed: boolean; saved: SavedVariant[] }> {
  const storedById = new Map(stored.map((variant) => [variant.id, variant]));
  const keptIds = new Set<string>();
  const saved: SavedVariant[] = [];
  let changed = false;

  for (const [index, variant] of variants.entries()) {
    const status = variant.status ?? 'active';
    const row = {
      compare_at_price: variant.compareAtPrice ?? null,
      image_url: variant.imageUrl ?? null,
      listing_id: listingId,
      price: variant.price ?? null,
      product_id: variant.productId,
      sku: variant.sku ?? null,
      sort_order: variant.sortOrder ?? index,
      status,
      title: variant.title ?? null,
      unit_id: variant.unitId,
      warehouse_id: variant.warehouseId,
      ws_id: wsId,
    };

    const before = variant.id ? storedById.get(variant.id) : undefined;
    let variantId = before?.id ?? '';
    if (before) {
      keptIds.add(before.id);
      const { data: updated, error: updateError } = await onlyIfPriceUnchanged(
        inventory
          .from('inventory_storefront_listing_variants')
          .update(row as never)
          .eq('id', before.id)
          .eq('listing_id', listingId),
        before
      )
        .select('id')
        .maybeSingle();
      if (updateError) throw updateError;
      if (!updated) {
        changed = true;
        continue;
      }
    } else {
      const { data: inserted, error: insertError } = (await inventory
        .from('inventory_storefront_listing_variants')
        .insert(row as never)
        .select('id')
        .single()) as {
        data: { id: string } | null;
        error: SupabaseErrorLike;
      };
      if (insertError) throw insertError;
      if (!inserted) throw new Error('Failed to create listing variant');
      variantId = inserted.id;
      keptIds.add(variantId);
    }

    await linkVariantOptions(
      inventory,
      listingId,
      variantId,
      variant.optionValueLabels ?? {},
      optionMap
    );
    saved.push({
      id: variantId,
      imageUrl: variant.imageUrl ?? null,
      polarProductId: before?.polarProductId ?? null,
      price: variant.price ?? listingPrice,
      status,
      title: variant.title ?? null,
    });
  }

  // Delete variants no longer present and archive their Polar products.
  for (const existing of stored) {
    if (keptIds.has(existing.id)) continue;
    const { data: deleted, error: deleteError } = await onlyIfPriceUnchanged(
      inventory
        .from('inventory_storefront_listing_variants')
        .delete()
        .eq('id', existing.id)
        .eq('listing_id', listingId),
      existing
    )
      .select('id')
      .maybeSingle();
    if (deleteError) throw deleteError;
    if (!deleted) {
      changed = true;
      continue;
    }
    if (existing.polarProductId) {
      scheduleInventoryPolarProductArchive({
        polarProductId: existing.polarProductId,
        storefrontId: null,
        wsId,
      });
    }
  }

  // A variant added by somebody else keeps its option values, too.
  const { data: rows, error: rowsError } = await inventory
    .from('inventory_storefront_listing_variants')
    .select('id')
    .eq('listing_id', listingId);
  if (rowsError) throw rowsError;
  if ((rows ?? []).some((row) => !keptIds.has(row.id))) changed = true;

  return { changed, saved };
}
