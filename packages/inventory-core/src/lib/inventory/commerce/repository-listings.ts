import 'server-only';

import type {
  InventoryListingStatus,
  InventoryOptionTemplate,
  InventoryStorefrontListing,
  InventoryStorefrontListingPayload,
  InventoryStorefrontStatus,
} from '@tuturuuu/internal-api/inventory';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { assertBundleListingCurrency } from './bundle-currency';
import {
  assertListingPriceUnit,
  ListingChangedError,
  onlyIfPriceUnchanged,
} from './listing-price-unit';
import {
  scheduleInventoryPolarProductArchive,
  scheduleListingPolarSync,
  scheduleVariantPolarSync,
} from './polar-product-sync';
import {
  assertListingTarget,
  assertStorefrontTarget,
} from './repository-listing-targets';
import {
  type ListingOptionMap,
  prepareListingVariants,
  saveListingVariants,
  type StoredVariant,
} from './repository-listing-variants';
import { getOptionTemplate } from './repository-option-templates';
import {
  createPrivateInventoryClient,
  hasPayloadKey,
  type ListRpcRow,
  mapRpcList,
  revalidateStorefrontById,
  type SupabaseErrorLike,
} from './repository-shared';

export async function listStorefrontListings(
  wsId: string,
  storefrontId: string,
  query: {
    status?: InventoryStorefrontStatus | InventoryListingStatus | 'all';
  } = {}
) {
  const { inventory } = await createPrivateInventoryClient();
  const status = query.status && query.status !== 'all' ? query.status : null;
  const { data, error } = (await inventory.rpc(
    'list_inventory_storefront_listings' as never,
    {
      p_status: status,
      p_storefront_id: storefrontId,
      p_ws_id: wsId,
    } as never
  )) as {
    data: ListRpcRow<'listing', InventoryStorefrontListing>[] | null;
    error: SupabaseErrorLike;
  };

  if (error) throw error;
  return mapRpcList(data, 'listing');
}

async function getListingTargetPayload(
  wsId: string,
  storefrontId: string,
  listingId: string,
  payload: Partial<InventoryStorefrontListingPayload>
) {
  const { inventory } = await createPrivateInventoryClient();
  const { data, error } = await inventory
    .from('inventory_storefront_listings')
    .select(
      'listing_type, product_id, unit_id, warehouse_id, bundle_id, title, price, compare_at_price, status'
    )
    .eq('id', listingId)
    .eq('storefront_id', storefrontId)
    .eq('ws_id', wsId)
    .maybeSingle();

  if (error) throw error;
  if (!data) return null;

  const listingType =
    payload.listingType ??
    (data.listing_type === 'bundle' ? 'bundle' : 'product');
  const stored = {
    compareAtPrice:
      data.compare_at_price === null ? null : Number(data.compare_at_price),
    price: Number(data.price),
    productId: data.product_id,
    unitId: data.unit_id,
    warehouseId: data.warehouse_id,
  };
  const target = {
    bundleId: payload.bundleId ?? data.bundle_id,
    compareAtPrice: hasPayloadKey(payload, 'compareAtPrice')
      ? payload.compareAtPrice
      : stored.compareAtPrice,
    listingType,
    price: payload.price ?? stored.price,
    productId: payload.productId ?? data.product_id,
    status: payload.status ?? (data.status as InventoryListingStatus),
    title: payload.title ?? data.title,
    unitId: payload.unitId ?? data.unit_id,
    warehouseId: payload.warehouseId ?? data.warehouse_id,
  } satisfies InventoryStorefrontListingPayload;
  return { stored, target };
}

async function findListingById(
  wsId: string,
  storefrontId: string,
  listingId: string
) {
  const result = await listStorefrontListings(wsId, storefrontId, {
    status: 'all',
  });
  return result.data.find((listing) => listing.id === listingId) ?? null;
}

/** Resolves the listing's option groups (name -> {groupId, label -> valueId}). */
async function loadListingOptionMap(
  inventory: Awaited<
    ReturnType<typeof createPrivateInventoryClient>
  >['inventory'],
  listingId: string
): Promise<ListingOptionMap> {
  const map: ListingOptionMap = new Map();
  const { data: groups, error } = (await inventory
    .from('inventory_listing_option_groups')
    .select('id, name')
    .eq('listing_id', listingId)) as {
    data: Array<{ id: string; name: string }> | null;
    error: SupabaseErrorLike;
  };
  if (error) throw error;
  if (!groups || groups.length === 0) return map;

  const { data: values, error: valuesError } = (await inventory
    .from('inventory_listing_option_values')
    .select('id, label, group_id')
    .eq('listing_id', listingId)) as {
    data: Array<{ group_id: string; id: string; label: string }> | null;
    error: SupabaseErrorLike;
  };
  if (valuesError) throw valuesError;

  for (const group of groups) {
    map.set(group.name, { groupId: group.id, values: new Map() });
  }
  for (const value of values ?? []) {
    for (const entry of map.values()) {
      if (entry.groupId === value.group_id) {
        entry.values.set(value.label, value.id);
      }
    }
  }
  return map;
}

/**
 * Saves the listing's option groups and values. Existing ones keep their ID, so
 * no variant loses its options; `removeOtherOptions` deletes the rest later.
 */
async function saveListingOptions(
  inventory: Awaited<
    ReturnType<typeof createPrivateInventoryClient>
  >['inventory'],
  wsId: string,
  listingId: string,
  options: NonNullable<InventoryStorefrontListingPayload['options']>
): Promise<ListingOptionMap> {
  const map: ListingOptionMap = new Map();
  for (const [groupIndex, group] of options.entries()) {
    const { data: groupRow, error: groupError } = (await inventory
      .from('inventory_listing_option_groups')
      .upsert(
        {
          listing_id: listingId,
          name: group.name,
          sort_order: group.sortOrder ?? groupIndex,
          ws_id: wsId,
        } as never,
        { onConflict: 'listing_id,name' }
      )
      .select('id')
      .single()) as {
      data: { id: string } | null;
      error: SupabaseErrorLike;
    };
    if (groupError) throw groupError;
    if (!groupRow) throw new Error('Failed to create listing option group');

    const valueMap = new Map<string, string>();
    for (const [valueIndex, value] of group.values.entries()) {
      const { data: valueRow, error: valueError } = (await inventory
        .from('inventory_listing_option_values')
        .upsert(
          {
            group_id: groupRow.id,
            label: value.label,
            listing_id: listingId,
            sort_order: value.sortOrder ?? valueIndex,
            ws_id: wsId,
          } as never,
          { onConflict: 'group_id,label' }
        )
        .select('id')
        .single()) as {
        data: { id: string } | null;
        error: SupabaseErrorLike;
      };
      if (valueError) throw valueError;
      if (valueRow) valueMap.set(value.label, valueRow.id);
    }
    map.set(group.name, { groupId: groupRow.id, values: valueMap });
  }
  return map;
}

/** Deletes the groups and values that are not in the option map. */
async function removeOtherOptions(
  inventory: Awaited<
    ReturnType<typeof createPrivateInventoryClient>
  >['inventory'],
  listingId: string,
  optionMap: ListingOptionMap
) {
  const kept = {
    inventory_listing_option_groups: [...optionMap.values()].map(
      (group) => group.groupId
    ),
    inventory_listing_option_values: [...optionMap.values()].flatMap(
      (group) => [...group.values.values()]
    ),
  };
  for (const table of [
    'inventory_listing_option_values',
    'inventory_listing_option_groups',
  ] as const) {
    const { data, error } = await inventory
      .from(table)
      .select('id')
      .eq('listing_id', listingId);
    if (error) throw error;
    const others = (data ?? [])
      .map((row) => row.id)
      .filter((id) => !kept[table].includes(id));
    if (!others.length) continue;
    const { error: deleteError } = await inventory
      .from(table)
      .delete()
      .eq('listing_id', listingId)
      .in('id', others);
    if (deleteError) throw deleteError;
  }
}

/** Maps an option template's groups into the listing-option payload shape. */
function templateToOptions(
  template: InventoryOptionTemplate
): NonNullable<InventoryStorefrontListingPayload['options']> {
  return template.groups.map((group) => ({
    name: group.name,
    sortOrder: group.sortOrder,
    values: group.values.map((value) => ({
      label: value.label,
      sortOrder: value.sortOrder,
    })),
  }));
}

/**
 * Applies the option/variant portion of a listing payload. Only runs when the
 * payload touches options/variants, so a normal listing edit leaves them alone.
 * Schedules a per-variant Polar sync for every active variant. Returns true if
 * somebody else has changed the variants since they were checked.
 */
async function applyListingOptionsAndVariants(
  wsId: string,
  storefrontId: string,
  listingId: string,
  listingTitle: string,
  listingDescription: string | null,
  listingPrice: number,
  payload: Partial<InventoryStorefrontListingPayload>,
  storedVariants: StoredVariant[]
): Promise<boolean> {
  const touchesOptions =
    payload.options !== undefined || Boolean(payload.applyOptionTemplateId);
  const touchesVariants = payload.variants !== undefined;
  if (!touchesOptions && !touchesVariants) return false;

  const { inventory } = await createPrivateInventoryClient();

  let optionMap: ListingOptionMap;
  if (touchesOptions) {
    let options = payload.options;
    if (!options && payload.applyOptionTemplateId) {
      const template = await getOptionTemplate(
        wsId,
        payload.applyOptionTemplateId
      );
      options = template ? templateToOptions(template) : [];
    }
    optionMap = await saveListingOptions(
      inventory,
      wsId,
      listingId,
      options ?? []
    );
  } else {
    optionMap = await loadListingOptionMap(inventory, listingId);
  }

  const { changed, saved } = touchesVariants
    ? await saveListingVariants(
        inventory,
        wsId,
        listingId,
        listingPrice,
        payload.variants ?? [],
        optionMap,
        storedVariants
      )
    : { changed: false, saved: [] };

  // A variant changed by somebody else may still use an option missing here.
  if (touchesOptions && !changed) {
    await removeOtherOptions(inventory, listingId, optionMap);
  }

  for (const variant of saved) {
    scheduleVariantPolarSync({
      description: listingDescription,
      imageUrl: variant.imageUrl,
      listingTitle,
      polarProductId: variant.polarProductId,
      priceCents: variant.price,
      status: variant.status,
      storefrontId,
      variantId: variant.id,
      variantLabel: variant.title,
      wsId,
    });
  }
  return changed;
}

export async function createStorefrontListing(
  wsId: string,
  storefrontId: string,
  payload: InventoryStorefrontListingPayload
) {
  await assertStorefrontTarget(wsId, storefrontId);
  await assertListingTarget(wsId, payload);
  await assertListingPriceUnit(wsId, storefrontId, payload);
  const storedVariants = await prepareListingVariants(
    wsId,
    storefrontId,
    null,
    payload.variants
  );
  if (payload.listingType === 'bundle' && payload.bundleId) {
    await assertBundleListingCurrency(
      wsId,
      storefrontId,
      payload.bundleId,
      await createAdminClient()
    );
  }

  const { inventory } = await createPrivateInventoryClient();
  const listingType = payload.listingType ?? 'product';
  const { data, error } = await inventory
    .from('inventory_storefront_listings')
    .insert({
      bundle_id: listingType === 'bundle' ? (payload.bundleId ?? null) : null,
      compare_at_price: payload.compareAtPrice ?? null,
      description: payload.description ?? null,
      image_url: payload.imageUrl ?? null,
      listing_type: listingType,
      max_per_order: payload.maxPerOrder ?? 99,
      price: payload.price,
      product_id:
        listingType === 'product' ? (payload.productId ?? null) : null,
      sort_order: payload.sortOrder ?? 0,
      status: payload.status ?? 'draft',
      storefront_id: storefrontId,
      title: payload.title,
      unit_id: listingType === 'product' ? (payload.unitId ?? null) : null,
      warehouse_id:
        listingType === 'product' ? (payload.warehouseId ?? null) : null,
      ws_id: wsId,
    })
    .select('id')
    .single();

  if (error) throw error;
  if (!data) throw new Error('Failed to create inventory storefront listing');

  // A new listing has no stored variants or options, so its result can't
  // replace anything that somebody else has changed.
  await applyListingOptionsAndVariants(
    wsId,
    storefrontId,
    String(data.id),
    payload.title,
    payload.description ?? null,
    payload.price,
    payload,
    storedVariants
  );

  const listing = await findListingById(wsId, storefrontId, String(data.id));
  if (!listing) throw new Error('Failed to load inventory storefront listing');
  // A listing with active variants is bought per-variant; each variant is its
  // own Polar product, so don't also advertise the listing-level product.
  if ((listing.variants ?? []).some((variant) => variant.status === 'active')) {
    scheduleInventoryPolarProductArchive({
      polarProductId: listing.polarProductId ?? null,
      storefrontId,
      wsId,
    });
  } else {
    scheduleListingPolarSync(listing);
  }
  await revalidateStorefrontById(wsId, storefrontId);
  return listing;
}

export async function updateStorefrontListing(
  wsId: string,
  storefrontId: string,
  listingId: string,
  payload: Partial<InventoryStorefrontListingPayload>
) {
  await assertStorefrontTarget(wsId, storefrontId);
  const current = await getListingTargetPayload(
    wsId,
    storefrontId,
    listingId,
    payload
  );
  if (!current) return null;
  const { stored, target: targetPayload } = current;

  await assertListingTarget(wsId, targetPayload);
  await assertListingPriceUnit(wsId, storefrontId, targetPayload, stored);
  const storedVariants = await prepareListingVariants(
    wsId,
    storefrontId,
    listingId,
    payload.variants
  );
  // Pausing or archiving must always work; only a published listing is sold.
  if (
    targetPayload.listingType === 'bundle' &&
    targetPayload.bundleId &&
    targetPayload.status === 'published'
  ) {
    await assertBundleListingCurrency(
      wsId,
      storefrontId,
      targetPayload.bundleId,
      await createAdminClient()
    );
  }

  const listingType = targetPayload.listingType ?? 'product';
  const update: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };
  if (payload.title !== undefined) update.title = payload.title;
  if (payload.price !== undefined) update.price = payload.price;
  if (payload.status !== undefined) update.status = payload.status;
  if (payload.sortOrder !== undefined) update.sort_order = payload.sortOrder;
  if (payload.maxPerOrder !== undefined) {
    update.max_per_order = payload.maxPerOrder;
  }
  if (hasPayloadKey(payload, 'description')) {
    update.description = payload.description ?? null;
  }
  if (hasPayloadKey(payload, 'imageUrl')) {
    update.image_url = payload.imageUrl ?? null;
  }
  if (hasPayloadKey(payload, 'compareAtPrice')) {
    update.compare_at_price = payload.compareAtPrice ?? null;
  }
  if (
    payload.listingType !== undefined ||
    hasPayloadKey(payload, 'productId') ||
    hasPayloadKey(payload, 'unitId') ||
    hasPayloadKey(payload, 'warehouseId') ||
    hasPayloadKey(payload, 'bundleId')
  ) {
    update.listing_type = listingType;
    update.bundle_id =
      listingType === 'bundle' ? (targetPayload.bundleId ?? null) : null;
    update.product_id =
      listingType === 'product' ? (targetPayload.productId ?? null) : null;
    update.unit_id =
      listingType === 'product' ? (targetPayload.unitId ?? null) : null;
    update.warehouse_id =
      listingType === 'product' ? (targetPayload.warehouseId ?? null) : null;
  }

  const { inventory } = await createPrivateInventoryClient();
  const write = inventory
    .from('inventory_storefront_listings')
    .update(update as never)
    .eq('id', listingId)
    .eq('storefront_id', storefrontId)
    .eq('ws_id', wsId);
  // A price is only valid together with the stock it was checked against.
  // Other edits, such as pausing, never wait for it.
  const changesPrice =
    'price' in update || 'compare_at_price' in update || 'product_id' in update;
  const { data, error } = await (
    changesPrice ? onlyIfPriceUnchanged(write, stored) : write
  )
    .select('id')
    .maybeSingle();

  if (error) throw error;
  if (!data) {
    if (changesPrice) throw new ListingChangedError();
    return null;
  }

  const changed = await applyListingOptionsAndVariants(
    wsId,
    storefrontId,
    listingId,
    targetPayload.title,
    payload.description ?? null,
    targetPayload.price,
    payload,
    storedVariants
  );

  const listing = await findListingById(wsId, storefrontId, listingId);
  if (listing) {
    if (
      (listing.variants ?? []).some((variant) => variant.status === 'active')
    ) {
      scheduleInventoryPolarProductArchive({
        polarProductId: listing.polarProductId ?? null,
        storefrontId,
        wsId,
      });
    } else {
      scheduleListingPolarSync(listing);
    }
    await revalidateStorefrontById(wsId, storefrontId);
  }
  if (changed) throw new ListingChangedError();
  return listing;
}

export async function deleteStorefrontListing(
  wsId: string,
  storefrontId: string,
  listingId: string
) {
  const { inventory } = await createPrivateInventoryClient();
  const { data, error } = await inventory
    .from('inventory_storefront_listings')
    .delete()
    .eq('id', listingId)
    .eq('storefront_id', storefrontId)
    .eq('ws_id', wsId)
    .select('id, polar_product_id')
    .maybeSingle();

  if (error) throw error;
  if (data) {
    // A deleted listing must not remain buyable on Polar — archive its product.
    scheduleInventoryPolarProductArchive({
      polarProductId:
        (data as { polar_product_id?: string | null }).polar_product_id ?? null,
      storefrontId,
      wsId,
    });
    await revalidateStorefrontById(wsId, storefrontId);
  }
  return Boolean(data);
}
