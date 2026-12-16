import {
  activeWorkspaceCatalog,
  PUBLIC_WORKSPACE_PRODUCT_IDS,
  publicPlanAvailability,
  publicVersionedWorkspacePrices,
  publicWorkspacePrices,
  publicWorkspaceReferenceRates,
} from '@tuturuuu/payment-core/public-prices';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { connection, NextResponse } from 'next/server';

export async function GET() {
  await connection();
  try {
    const catalog = activeWorkspaceCatalog();
    // Reference rates are optional display data; prices publish without them.
    const referenceRates = catalog ? publicWorkspaceReferenceRates() : null;
    const supabase = await createAdminClient();
    const { data, error } = await supabase
      .schema('private')
      .from('workspace_subscription_products')
      .select(
        'id,tier,archived,pricing_model,price_per_seat,recurring_interval'
      )
      .in(
        'id',
        catalog?.map(({ productId }) => productId) ??
          PUBLIC_WORKSPACE_PRODUCT_IDS
      );
    if (error || !data) throw new Error('Catalog read unavailable');
    const currencyPrices = catalog
      ? await supabase
          .schema('private')
          .from('workspace_subscription_product_prices')
          .select('product_id,price_id,currency,amount_per_seat')
          .eq('is_current', true)
          .in(
            'product_id',
            catalog.map(({ productId }) => productId)
          )
      : null;
    if (currencyPrices?.error)
      throw new Error('Currency catalog read unavailable');
    return NextResponse.json(
      {
        ...(catalog
          ? {
              ...publicVersionedWorkspacePrices(
                data,
                catalog,
                currencyPrices?.data ?? []
              ),
              referenceRates,
            }
          : publicWorkspacePrices(data)),
        ...publicPlanAvailability(catalog),
      },
      {
        headers: {
          'Cache-Control': 'public, max-age=0, s-maxage=30',
          'Access-Control-Allow-Origin': '*',
        },
      }
    );
  } catch {
    return NextResponse.json(
      { error: 'Pricing is temporarily unavailable' },
      {
        status: 503,
        headers: {
          'Cache-Control': 'no-store',
          'Access-Control-Allow-Origin': '*',
        },
      }
    );
  }
}
