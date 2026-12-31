import type { Polar } from '@tuturuuu/payment/polar';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/next/client';
import { errorCodes } from '@tuturuuu/utils/log-sanitizer';

/** Statuses in which a subscription counts seats (`workspace_has_available_seats`). */
const SEAT_STATUSES = ['active', 'trialing', 'past_due'] as const;

/**
 * Frees the seats of a removed member in every running seat-based subscription
 * of the workspace, so a second subscription cannot hide a paid seat. The
 * member is already gone, so a failure is logged and not thrown.
 */
export async function revokeSeatFromMember(
  polar: () => Pick<Polar, 'customers' | 'customerSeats'>,
  supabase: TypedSupabaseClient,
  wsId: string,
  userId: string
): Promise<void> {
  try {
    const subscriptions = await supabase
      .from('workspace_subscriptions')
      .select('polar_subscription_id, product_id')
      .eq('ws_id', wsId)
      .in('status', SEAT_STATUSES);
    if (subscriptions.error) throw subscriptions.error;
    const running: {
      polar_subscription_id: string | null;
      product_id: string | null;
    }[] = subscriptions.data;

    const productIds = [
      ...new Set(running.flatMap((row) => row.product_id ?? [])),
    ];
    if (productIds.length === 0) return;

    const products = await supabase
      .schema('private')
      .from('workspace_subscription_products')
      .select('id, pricing_model')
      .in('id', productIds);
    if (products.error) throw products.error;
    const catalog: { id: string; pricing_model: string | null }[] =
      products.data;

    const seatProducts = new Set(
      catalog.flatMap((row) =>
        row.pricing_model === 'seat_based' ? [row.id] : []
      )
    );
    const subscriptionIds = new Set(
      running.flatMap((row) =>
        row.product_id && seatProducts.has(row.product_id)
          ? [row.polar_subscription_id]
          : []
      )
    );
    if (subscriptionIds.size === 0) return;

    const client = polar();
    const customer = await client.customers.getExternal({ externalId: userId });
    for (const subscriptionId of subscriptionIds) {
      if (!subscriptionId) continue;
      try {
        const { seats } = await client.customerSeats.listSeats({
          subscriptionId,
        });
        // Seats carry the provider's customer id, not the app's user id.
        const seat = seats.find((entry) => entry.customerId === customer.id);
        if (seat) await client.customerSeats.revokeSeat({ seatId: seat.id });
      } catch (error) {
        console.error('Failed to free a member seat', {
          ...errorCodes(error),
          wsId,
        });
      }
    }
  } catch (error) {
    console.error('Failed to look up member seats', {
      ...errorCodes(error),
      wsId,
    });
  }
}
