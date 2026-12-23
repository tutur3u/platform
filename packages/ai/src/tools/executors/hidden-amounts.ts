import type { PermissionId } from '@tuturuuu/types';
import {
  type HiddenBalanceContext,
  hideWalletBalances,
  type WithHiddenBalance,
} from '@tuturuuu/utils/finance/hidden-balances';
import type { MiraToolContext } from '../mira-tool-types';
import { getWorkspaceContextWorkspaceId } from '../workspace-context';

const VISIBILITY_PERMISSIONS = [
  'view_confidential_amount',
  'view_confidential_description',
  'view_confidential_category',
] as const satisfies PermissionId[];

type VisibilityPermission = (typeof VISIBILITY_PERMISSIONS)[number];

/**
 * The tools read with full database access, so they decide themselves what this
 * member may see. A permission that cannot be checked counts as missing.
 */
export async function loadConfidentialAccess(ctx: MiraToolContext) {
  const wsId = getWorkspaceContextWorkspaceId(ctx);
  const granted = new Set<VisibilityPermission>();

  await Promise.all(
    VISIBILITY_PERMISSIONS.map(async (permission) => {
      if (await ctx.authorizeWorkspaceTools?.(wsId, [permission])) {
        granted.add(permission);
      }
    })
  );

  return {
    withoutPermission: (permission: VisibilityPermission) =>
      !granted.has(permission),
  };
}

export type ConfidentialAccess = Awaited<
  ReturnType<typeof loadConfidentialAccess>
>;

/** Wallets as the assistant may read them out. */
export async function hideToolWalletBalances<
  T extends { balance?: unknown; id?: unknown },
>(ctx: MiraToolContext, wallets: T[]): Promise<Array<WithHiddenBalance<T>>> {
  const context: HiddenBalanceContext = {
    permissions: await loadConfidentialAccess(ctx),
    sbAdmin: ctx.supabase,
  };
  return hideWalletBalances(context, wallets);
}

export const TOOL_TRANSACTION_SELECT =
  'id, amount, description, taken_at, wallet_id, category_id, is_amount_confidential, is_description_confidential, is_category_confidential';

type ToolTransaction = {
  amount: number | null;
  category_id: string | null;
  description: string | null;
  is_amount_confidential: boolean;
  is_category_confidential: boolean;
  is_description_confidential: boolean;
};

/** Takes out what the member may not see and names it in `hidden_fields`. */
export function hideConfidentialFields<T extends ToolTransaction>(
  {
    is_amount_confidential,
    is_category_confidential,
    is_description_confidential,
    ...transaction
  }: T,
  { withoutPermission }: ConfidentialAccess
) {
  const hidden_fields = [
    is_amount_confidential &&
      withoutPermission('view_confidential_amount') &&
      ('amount' as const),
    is_description_confidential &&
      withoutPermission('view_confidential_description') &&
      ('description' as const),
    is_category_confidential &&
      withoutPermission('view_confidential_category') &&
      ('category_id' as const),
  ].filter((field) => field !== false);

  if (hidden_fields.length === 0) return transaction;

  return {
    ...transaction,
    ...Object.fromEntries(hidden_fields.map((field) => [field, null])),
    hidden_fields,
  };
}
