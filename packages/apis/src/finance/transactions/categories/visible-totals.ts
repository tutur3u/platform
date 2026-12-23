import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import type { TransactionCategoryWithStats } from '@tuturuuu/types/primitives/TransactionCategory';
import type { PermissionsResult } from '@tuturuuu/utils/workspace-helper';

type QueryError = { code?: string; message?: string };
/** The database allows a category without a type. */
type CategoryRow = Omit<TransactionCategoryWithStats, 'is_expense'> & {
  is_expense?: boolean | null;
};

type QueryResult = {
  data: CategoryRow[] | null;
  error: QueryError | null;
};

type VisibleTotalsClient = {
  schema(schema: 'private'): {
    rpc(
      fn: 'get_transaction_categories_with_amount',
      args: { _actor_id: string; _ws_id: string }
    ): PromiseLike<QueryResult>;
  };
};

/**
 * The function answers workspace members only. The route also admits guests by
 * their own permissions, and gives them the categories without totals.
 */
function isRefused(error: QueryError) {
  return error.code === '42501';
}

/** The app can be deployed before the migration that adds the function. */
function isMissingFunction(error: QueryError) {
  return error.code === 'PGRST202' || error.code === '42883';
}

/** Whether no transaction or field in the workspace is hidden from a member. */
function seesEveryTransaction({ withoutPermission }: PermissionsResult) {
  return (
    !withoutPermission('manage_finance') &&
    !withoutPermission('view_confidential_amount') &&
    !withoutPermission('view_confidential_category') &&
    // Only one of these two limits the member to that type of transaction.
    withoutPermission('view_expenses') === withoutPermission('view_incomes')
  );
}

export async function listCategoriesWithoutTotals(
  sbAdmin: TypedSupabaseClient,
  wsId: string
): Promise<QueryResult> {
  return sbAdmin
    .from('transaction_categories')
    .select('id,name,description,is_expense,icon,color')
    .eq('ws_id', wsId)
    .order('name', { ascending: true });
}

/**
 * Lists categories with the totals of the transactions this member may see.
 *
 * Without the database function, the workspace totals go only to a member who
 * sees every transaction. Anyone else, and anyone the function refuses, gets
 * the categories without totals.
 */
export async function listCategoriesWithVisibleTotals({
  actorId,
  permissions,
  sbAdmin,
  wsId,
}: {
  actorId: string;
  permissions: PermissionsResult;
  sbAdmin: TypedSupabaseClient;
  wsId: string;
}): Promise<QueryResult> {
  const visible = await (sbAdmin as unknown as VisibleTotalsClient)
    .schema('private')
    .rpc('get_transaction_categories_with_amount', {
      _actor_id: actorId,
      _ws_id: wsId,
    });

  if (!visible.error) return visible;
  if (isRefused(visible.error)) {
    return listCategoriesWithoutTotals(sbAdmin, wsId);
  }
  if (!isMissingFunction(visible.error)) return visible;

  if (seesEveryTransaction(permissions)) {
    return sbAdmin
      .rpc('get_transaction_categories_with_amount_by_workspace', {
        p_ws_id: wsId,
      })
      .order('name', { ascending: true });
  }

  return listCategoriesWithoutTotals(sbAdmin, wsId);
}
