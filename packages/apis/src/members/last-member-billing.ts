import type { TypedSupabaseClient } from '@tuturuuu/supabase/next/client';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { errorCodes } from '@tuturuuu/utils/log-sanitizer';
import { getPayBillingUrl } from '@tuturuuu/utils/pay-app-url';
import { NextResponse } from 'next/server';
import {
  isFreeProduct,
  readWorkspaceDeletionEligibility,
  revokeWorkspaceSubscriptionsForDeletion,
} from '../workspaces/deletion-billing';

/** Paid billing that the acting person can end in Billing. */
export const WORKSPACE_PLAN_ACTIVE = 'WORKSPACE_PLAN_ACTIVE';
/** Paid billing that only support can settle for the acting person. */
export const WORKSPACE_BILLING_OPEN = 'WORKSPACE_BILLING_OPEN';

const ENDABLE_STATUSES = new Set(['active', 'trialing', 'past_due']);

/**
 * Whether the acting person can end the workspace's paid billing in Billing:
 * they may open it, and what blocks still runs. An unpaid plan has nothing left
 * to end there. A failed lookup counts as no, which leads to support.
 */
async function canEndInBilling(
  sbAdmin: TypedSupabaseClient,
  wsId: string,
  actorId: string
) {
  try {
    const [permission, subscriptions] = await Promise.all([
      sbAdmin.rpc('has_workspace_permission', {
        p_permission: 'manage_subscription',
        p_user_id: actorId,
        p_ws_id: wsId,
      }),
      sbAdmin
        .from('workspace_subscriptions')
        .select('product_id, status')
        .eq('ws_id', wsId)
        .neq('status', 'canceled'),
    ]);
    if (permission.error) throw permission.error;
    if (subscriptions.error) throw subscriptions.error;
    if (permission.data !== true) return false;
    const running: { product_id: string | null; status: string | null }[] =
      subscriptions.data;

    const products = await sbAdmin
      .schema('private')
      .from('workspace_subscription_products')
      .select('id, pricing_model, price')
      .in(
        'id',
        running.flatMap((row) => row.product_id ?? [])
      );
    if (products.error) throw products.error;
    const catalog: {
      id: string;
      price: number | null;
      pricing_model: string | null;
    }[] = products.data;
    const byId = new Map(catalog.map((row) => [row.id, row]));
    const paid = running.filter(
      (row) => !isFreeProduct(byId.get(row.product_id ?? ''))
    );
    // Without a paid plan, a paid domain blocks; it ends in Billing too.
    return (
      paid.length === 0 ||
      paid.some((row) => row.status && ENDABLE_STATUSES.has(row.status))
    );
  } catch (error) {
    console.error('Failed to read who can end workspace billing', {
      ...errorCodes(error),
      wsId,
    });
    return false;
  }
}

/**
 * Refuses to remove the last member of a workspace that still has paid
 * billing. A workspace without members is deleted, and deletion never ends a
 * paid period: the plan is ended in Billing first, the rule owners follow too.
 * The protection against deletion does not matter here: a protected workspace
 * without members would keep its paid plan with nobody able to end it.
 * Returns `null` when the removal may continue. Throws when the members or the
 * billing cannot be read, so nothing changes then.
 */
export async function lastMemberBillingRefusal({
  actorId,
  sbAdmin,
  userId,
  wsId,
}: {
  actorId: string;
  sbAdmin: TypedSupabaseClient;
  userId: string;
  wsId: string;
}): Promise<NextResponse | null> {
  if (wsId === ROOT_WORKSPACE_ID) return null;

  const [workspace, members] = await Promise.all([
    sbAdmin
      .from('workspaces')
      .select('creator_id, personal')
      .eq('id', wsId)
      .maybeSingle(),
    sbAdmin
      .from('workspace_members')
      .select('user_id')
      .eq('ws_id', wsId)
      .limit(2),
  ]);
  if (workspace.error) throw workspace.error;
  if (members.error) throw members.error;
  // Personal workspaces are kept without members.
  if (!workspace.data || workspace.data.personal) return null;
  if (members.data.length !== 1 || members.data[0]?.user_id !== userId)
    return null;
  // A creator is never removed. The guarded function gives that answer, so
  // nobody ends a plan in order to leave and is refused afterwards.
  if (workspace.data.creator_id?.toLowerCase() === userId.toLowerCase())
    return null;

  const paid = await sbAdmin
    .schema('private')
    .rpc('workspace_has_blocking_subscription', { p_ws_id: wsId });
  if (paid.error) throw paid.error;
  if (paid.data === null)
    throw new Error('Workspace billing could not be verified');
  if (!paid.data) return null;

  return NextResponse.json(
    (await canEndInBilling(sbAdmin, wsId, actorId))
      ? {
          billingUrl: getPayBillingUrl(wsId),
          code: WORKSPACE_PLAN_ACTIVE,
          message:
            'This workspace still has a paid plan or a paid domain. End it in Billing before the last member leaves.',
        }
      : {
          code: WORKSPACE_BILLING_OPEN,
          message:
            'This workspace still has open billing, so the last member cannot leave yet. Contact support@tuturuuu.com.',
        },
    { status: 409 }
  );
}

/**
 * Whether a workspace without members may be deleted now. Its billing is read
 * again and every remaining free subscription is ended first. A protected
 * workspace, paid billing, or billing that cannot be read or ended keeps it.
 */
export async function releaseOrphanedWorkspaceBilling({
  actorId,
  sbAdmin,
  wsId,
}: {
  actorId: string;
  sbAdmin: TypedSupabaseClient;
  wsId: string;
}): Promise<boolean> {
  const eligibility = await readWorkspaceDeletionEligibility(sbAdmin, wsId);
  const outcome =
    eligibility === 'ready'
      ? await revokeWorkspaceSubscriptionsForDeletion({
          actorId,
          admin: sbAdmin,
          workspaceId: wsId,
        })
      : eligibility;
  if (outcome === 'revoked') return true;

  // Nobody can open this workspace any more, so an operator has to finish it.
  // Protection alone is a deliberate setting.
  const log = eligibility === 'protected' ? console.warn : console.error;
  log('Workspace without members kept', { outcome, wsId });
  return false;
}
