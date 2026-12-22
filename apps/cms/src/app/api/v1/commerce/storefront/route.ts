import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { resolveListingPrice } from '@tuturuuu/utils/listing-price';
import { NextResponse } from 'next/server';
import { findActiveStorefront } from '@/lib/active-storefront';
import {
  getCmsWorkspaceAccess,
  hasCmsCommerceStorefrontPublishPermission,
  hasCmsCommerceStorefrontReadPermission,
} from '@/lib/external-projects/access';
import { canPublishInCurrency } from '@/lib/storefront-currency';
import type { StorefrontPublishErrorCode } from '@/lib/storefront-publish-error';

export interface CmsStorefrontListing {
  id: string;
  price: number;
  productId: string | null;
  status: string;
  title: string;
}

export interface CmsStorefrontOverview {
  listings: CmsStorefrontListing[];
  storefront: {
    currency: string;
    id: string;
    name: string;
    slug: string;
    status: string;
    visibility: string;
  } | null;
}

/**
 * The currency Inventory prices are entered in. Inventory shows USD until the
 * workspace sets one. Returns null when the setting cannot be read, so a failed
 * read is never taken for USD.
 */
async function readInventoryCurrency(admin: TypedSupabaseClient, wsId: string) {
  const { data, error } = await admin
    .from('workspace_configs')
    .select('value')
    .eq('ws_id', wsId)
    .eq('id', 'DEFAULT_CURRENCY')
    .maybeSingle();
  if (error) return null;
  return data?.value?.trim().toUpperCase() || 'USD';
}

function refusePublish(
  code: StorefrontPublishErrorCode,
  error: string,
  status: number
) {
  return NextResponse.json({ code, error }, { status });
}

/**
 * CMS-owned storefront endpoint — a deep integration with apps/storefront.
 *
 * GET returns the workspace storefront + its product listings. POST publishes a
 * product (from inventory) as a storefront listing — i.e. the CMS authors what
 * the storefront renders. The listing goes live at once, so POST refuses any
 * product without one clear price above zero in the storefront currency. Prices
 * are never exchanged, and a few currencies are not supported yet. Reads/writes
 * go through the admin client, authorized by the CMS workspace-access layer
 * (satellite session), mirroring the other commerce endpoints.
 */
export async function GET(request: Request) {
  const wsId = new URL(request.url).searchParams.get('wsId');
  if (!wsId) {
    return NextResponse.json({ error: 'wsId is required' }, { status: 400 });
  }

  const access = await getCmsWorkspaceAccess(wsId);
  if (
    !access.canAccessWorkspace ||
    !hasCmsCommerceStorefrontReadPermission(access.workspacePermissions)
  ) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  try {
    const admin = (await createAdminClient()) as TypedSupabaseClient;
    const storefront = await findActiveStorefront(
      admin,
      access.normalizedWorkspaceId
    );

    const listings = storefront
      ? ((
          await admin
            .schema('private')
            .from('inventory_storefront_listings')
            .select('id, title, price, status, product_id')
            .eq('storefront_id', storefront.id)
            .order('sort_order', { ascending: true })
        ).data ?? [])
      : [];

    const overview: CmsStorefrontOverview = {
      listings: listings.map((listing) => ({
        id: listing.id,
        price: listing.price ?? 0,
        productId: listing.product_id,
        status: listing.status,
        title: listing.title,
      })),
      storefront: storefront
        ? {
            currency: storefront.currency,
            id: storefront.id,
            name: storefront.name,
            slug: storefront.slug,
            status: storefront.status,
            visibility: storefront.visibility,
          }
        : null,
    };

    return NextResponse.json(overview);
  } catch {
    return NextResponse.json(
      { error: 'Failed to load storefront' },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  let body: { productId?: string; wsId?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid body' }, { status: 400 });
  }

  const { productId, wsId } = body;
  if (!wsId || !productId) {
    return NextResponse.json(
      { error: 'wsId and productId are required' },
      { status: 400 }
    );
  }

  const access = await getCmsWorkspaceAccess(wsId);
  if (
    !access.canAccessWorkspace ||
    !hasCmsCommerceStorefrontPublishPermission(access.workspacePermissions)
  ) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  try {
    const admin = (await createAdminClient()) as TypedSupabaseClient;
    const workspaceId = access.normalizedWorkspaceId;

    const storefront = await findActiveStorefront(admin, workspaceId);
    if (!storefront) {
      return refusePublish(
        'no_storefront',
        'This workspace has no active storefront. Nothing was published.',
        409
      );
    }

    if (!canPublishInCurrency(storefront.currency)) {
      return refusePublish(
        'currency_unsupported',
        'CMS cannot publish prices in this currency yet. Nothing was published.',
        409
      );
    }

    const inventoryCurrency = await readInventoryCurrency(admin, workspaceId);
    if (!inventoryCurrency) {
      return refusePublish(
        'price_unavailable',
        'The currency of the product price could not be read. Nothing was published.',
        503
      );
    }
    if (inventoryCurrency !== storefront.currency.trim().toUpperCase()) {
      return refusePublish(
        'currency_mismatch',
        'The storefront and the workspace use different currencies. Nothing was published.',
        409
      );
    }

    const { data: product } = await admin
      .from('workspace_products')
      .select('id, name')
      .eq('ws_id', workspaceId)
      .eq('id', productId)
      .maybeSingle();
    if (!product) {
      return NextResponse.json({ error: 'Product not found' }, { status: 404 });
    }

    const { data: stockRows, error: stockError } = await admin
      .schema('private')
      .from('inventory_products')
      .select('amount, created_at, price, unit_id, warehouse_id')
      .eq('product_id', productId);
    if (stockError) {
      return refusePublish(
        'price_unavailable',
        'The product price could not be read. Nothing was published.',
        503
      );
    }

    const listingPrice = resolveListingPrice(
      stockRows ?? [],
      storefront.currency
    );
    if (!listingPrice.ok) {
      return listingPrice.reason === 'conflict'
        ? refusePublish(
            'price_conflict',
            'This product has different prices in Inventory. Nothing was published.',
            409
          )
        : refusePublish(
            'price_missing',
            'This product has no price above zero. Nothing was published.',
            409
          );
    }

    const { error: insertError } = await admin
      .schema('private')
      .from('inventory_storefront_listings')
      .insert({
        listing_type: 'product',
        price: listingPrice.price,
        product_id: productId,
        status: 'published',
        storefront_id: storefront.id,
        title: product.name ?? 'Untitled product',
        unit_id: listingPrice.stock.unit_id,
        warehouse_id: listingPrice.stock.warehouse_id,
        ws_id: workspaceId,
      });

    if (insertError) {
      throw new Error(insertError.message);
    }

    return NextResponse.json({ ok: true }, { status: 201 });
  } catch {
    return NextResponse.json(
      { error: 'Failed to publish listing' },
      { status: 500 }
    );
  }
}
