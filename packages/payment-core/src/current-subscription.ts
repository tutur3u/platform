import type { TypedSupabaseClient } from '@tuturuuu/supabase/next/client';
import { SEAT_ACTIVE_STATUSES } from './subscription-constants';

/**
 * The subscription that decides a workspace's plan: a running paid one before a
 * running free one, then the newest. A trial and a payment that is being
 * retried still run. Throws when it cannot be read.
 */
export async function readCurrentSubscription(
  supabase: TypedSupabaseClient,
  wsId: string
) {
  const running = await supabase
    .from('workspace_subscriptions')
    .select('*')
    .eq('ws_id', wsId)
    .in('status', SEAT_ACTIVE_STATUSES)
    .order('created_at', { ascending: false })
    .order('id');
  if (running.error) throw running.error;

  const [newest, ...older] = running.data;
  if (!newest || older.length === 0) return newest ?? null;

  const products = await supabase
    .schema('private')
    .from('workspace_subscription_products')
    .select('id, tier')
    .in('id', [
      ...new Set(running.data.flatMap(({ product_id }) => product_id ?? [])),
    ]);
  if (products.error) throw products.error;

  const paid = new Set(
    products.data.flatMap(({ id, tier }) => (tier === 'FREE' ? [] : [id]))
  );
  return (
    running.data.find(
      ({ product_id }) => product_id !== null && paid.has(product_id)
    ) ?? newest
  );
}
