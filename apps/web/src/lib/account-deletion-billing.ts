import type { TypedSupabaseClient } from '@tuturuuu/supabase/next/client';

export const ACCOUNT_DELETION_BILLING_OPEN_CODE =
  'ACCOUNT_DELETION_BILLING_OPEN';

type WorkspaceSubscriptionInfo = {
  wsId: string;
  wsName: string;
  wsPersonal: boolean;
  tier: string;
  memberCount: number;
  polarSubscriptionId: string | null;
  pricingModel: string | null;
  /** Billing can't end what is open, so support has to. */
  needsSupport: boolean;
};

type CategorizedWorkspaces = {
  blocking: WorkspaceSubscriptionInfo[];
  singleMemberFree: WorkspaceSubscriptionInfo[];
  multiMember: WorkspaceSubscriptionInfo[];
};

/**
 * Sorts a person's workspaces for the deletion of their account. A workspace
 * they would leave empty blocks it while a paid plan runs. It also blocks it
 * while other billing is open, such as an unpaid plan: the plan would go on at
 * the payment provider without a workspace.
 */
export async function getUserWorkspaceSubscriptionInfo(
  sbAdmin: TypedSupabaseClient,
  userId: string
): Promise<CategorizedWorkspaces> {
  const { data, error } = await sbAdmin.rpc(
    'get_user_workspace_subscription_info',
    { _user_id: userId }
  );

  if (error) throw error;

  const result: CategorizedWorkspaces = {
    blocking: [],
    singleMemberFree: [],
    multiMember: [],
  };

  for (const row of data ?? []) {
    const isSoleMember = (row.member_count ?? 0) <= 1;
    const hasPaidSubscription =
      row.subscription_tier != null && row.subscription_tier !== 'FREE';

    const info: WorkspaceSubscriptionInfo = {
      wsId: row.ws_id,
      wsName: row.ws_name ?? 'Unnamed Workspace',
      wsPersonal: row.ws_personal ?? false,
      tier: row.subscription_tier ?? 'FREE',
      memberCount: Number(row.member_count ?? 0),
      polarSubscriptionId: row.polar_subscription_id ?? null,
      pricingModel: row.pricing_model ?? null,
      needsSupport: false,
    };

    if (isSoleMember && hasPaidSubscription) {
      // Personal workspaces are auto-cleaned, don't block deletion
      if (row.ws_personal) {
        result.singleMemberFree.push(info);
      } else {
        result.blocking.push(info);
      }
    } else if (isSoleMember) {
      result.singleMemberFree.push(info);
    } else {
      result.multiMember.push(info);
    }
  }

  const blocked = new Set(result.blocking.map((ws) => ws.wsId));
  const emptied = [
    ...new Map(
      result.singleMemberFree
        .filter((ws) => !ws.wsPersonal && !blocked.has(ws.wsId))
        .map((ws) => [ws.wsId, ws])
    ).values(),
  ];
  const open = await Promise.all(
    emptied.map(async (ws) => {
      const billing = await sbAdmin
        .schema('private')
        .rpc('workspace_has_blocking_subscription', { p_ws_id: ws.wsId });
      if (billing.error) throw billing.error;
      if (billing.data === null) throw new Error('The billing is unknown');
      return billing.data;
    })
  );
  for (const [index, ws] of emptied.entries()) {
    if (open[index]) result.blocking.push({ ...ws, needsSupport: true });
  }

  return result;
}
