import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import type { WorkspaceProductTier } from '@tuturuuu/types';
import { workspaceTierRank } from './feature-tier-policy';

const WORKSPACE_BATCH_SIZE = 100;
const ROW_PAGE_SIZE = 500;

async function readPages<Row>(
  read: (
    from: number,
    to: number
  ) => PromiseLike<{ data: Row[] | null; error: { code: string } | null }>
): Promise<Row[]> {
  const rows: Row[] = [];
  for (;;) {
    const { data, error } = await read(
      rows.length,
      rows.length + ROW_PAGE_SIZE - 1
    );
    if (error) throw error;
    rows.push(...(data ?? []));
    if (!data || data.length < ROW_PAGE_SIZE) return rows;
  }
}

/** The caller must authorize the workspace before supplying its ID and admin client. */
export async function readWorkspaceTier(
  admin: TypedSupabaseClient,
  workspaceId: string
): Promise<WorkspaceProductTier | null> {
  const { data, error } = await admin.rpc('_resolve_workspace_tier', {
    p_ws_id: workspaceId,
  });
  if (error) {
    console.error('Failed to resolve effective workspace tier', error.code);
    return null;
  }
  return data;
}

/**
 * Batched equivalent of public._resolve_workspace_tier. Pass only workspace
 * IDs already authorized for the current actor, with a server-side admin client.
 */
export async function getWorkspaceTierMap(
  admin: TypedSupabaseClient,
  authorizedWorkspaceIds: readonly string[]
): Promise<Map<string, WorkspaceProductTier>> {
  const workspaceIds = [
    ...new Set(authorizedWorkspaceIds.map((id) => id.trim().toLowerCase())),
  ];
  const tiers = new Map<string, WorkspaceProductTier>();
  const asOf = new Date().toISOString();

  for (
    let offset = 0;
    offset < workspaceIds.length;
    offset += WORKSPACE_BATCH_SIZE
  ) {
    const ids = workspaceIds.slice(offset, offset + WORKSPACE_BATCH_SIZE);
    try {
      const privateDb = admin.schema('private');
      const [subscriptions, grants] = await Promise.all([
        readPages((from, to) =>
          admin
            .from('workspace_subscriptions')
            .select('ws_id, product_id')
            .in('ws_id', ids)
            .eq('status', 'active')
            .not('product_id', 'is', null)
            .order('created_at', { ascending: false })
            .order('id')
            .range(from, to)
        ),
        readPages((from, to) =>
          privateDb
            .from('workspace_review_plan_grants')
            .select('ws_id, tier')
            .in('ws_id', ids)
            .lte('created_at', asOf)
            .is('revoked_at', null)
            .gt('expires_at', asOf)
            .order('id')
            .range(from, to)
        ),
      ]);

      const productIds = [
        ...new Set(subscriptions.flatMap(({ product_id }) => product_id ?? [])),
      ];
      const productTiers = new Map<string, WorkspaceProductTier>();
      for (let i = 0; i < productIds.length; i += WORKSPACE_BATCH_SIZE) {
        const { data, error } = await privateDb
          .from('workspace_subscription_products')
          .select('id, tier')
          .in('id', productIds.slice(i, i + WORKSPACE_BATCH_SIZE));
        if (error) throw error;
        for (const product of data ?? []) {
          productTiers.set(product.id, product.tier);
        }
      }

      // The SQL resolver takes the newest active subscription with a matching
      // product, then compares it with the highest active review grant.
      const subscriptionTiers = new Map<string, WorkspaceProductTier>();
      for (const { ws_id, product_id } of subscriptions) {
        const tier = product_id && productTiers.get(product_id);
        if (tier && !subscriptionTiers.has(ws_id)) {
          subscriptionTiers.set(ws_id, tier);
        }
      }

      const grantTiers = new Map<string, WorkspaceProductTier>();
      for (const { ws_id, tier } of grants) {
        if (
          workspaceTierRank(tier) > workspaceTierRank(grantTiers.get(ws_id))
        ) {
          grantTiers.set(ws_id, tier);
        }
      }

      for (const id of ids) {
        const subscriptionTier = subscriptionTiers.get(id) ?? 'FREE';
        const grantTier = grantTiers.get(id) ?? 'FREE';
        tiers.set(
          id,
          workspaceTierRank(grantTier) > workspaceTierRank(subscriptionTier)
            ? grantTier
            : subscriptionTier
        );
      }
    } catch (error) {
      console.error('Failed to batch effective workspace tiers', error);
    }
  }

  return tiers;
}
