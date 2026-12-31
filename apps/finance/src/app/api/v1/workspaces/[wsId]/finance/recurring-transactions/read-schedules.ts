import type { FinanceRouteContext } from '@tuturuuu/apis/finance/request-access';

type ReadContext = Pick<
  FinanceRouteContext,
  'normalizedWsId' | 'permissions' | 'sbAdmin' | 'user'
>;

// Keep PostgREST URLs bounded even when many schedules have distinct references.
async function readReferences(
  { sbAdmin, normalizedWsId }: Pick<ReadContext, 'normalizedWsId' | 'sbAdmin'>,
  kind: 'wallet' | 'category',
  ids: string[]
) {
  const unique = [...new Set(ids)];
  const references = new Map<
    string,
    { currency: string | null; name: string | null }
  >();
  for (let i = 0; i < unique.length; i += 100) {
    const batch = unique.slice(i, i + 100);
    const { data, error } =
      kind === 'wallet'
        ? await sbAdmin
            .schema('private')
            .from('workspace_wallets')
            .select('id, name, currency')
            .eq('ws_id', normalizedWsId)
            .in('id', batch)
        : await sbAdmin
            .from('transaction_categories')
            .select('id, name')
            .eq('ws_id', normalizedWsId)
            .in('id', batch);
    if (error) return null;
    for (const row of data ?? []) {
      references.set(row.id, {
        currency: 'currency' in row ? row.currency.toUpperCase() : null,
        name: row.name,
      });
    }
  }
  return references;
}

/**
 * The wallets a member without `manage_finance` may read, from their roles.
 * Undefined means every wallet, null means the roles could not be read.
 */
async function listedWalletIds({
  normalizedWsId,
  permissions,
  sbAdmin,
  user,
}: ReadContext): Promise<Set<string> | null | undefined> {
  if (!permissions.withoutPermission('manage_finance')) return undefined;
  const { data: memberships, error } = await sbAdmin
    .from('workspace_role_members')
    .select('role_id, workspace_roles!inner(ws_id)')
    .eq('user_id', user.id)
    .eq('workspace_roles.ws_id', normalizedWsId);
  if (error) return null;
  const roleIds = (memberships ?? []).map(({ role_id }) => role_id);
  if (roleIds.length === 0) return new Set();
  const { data: listed, error: listedError } = await sbAdmin
    .from('workspace_role_wallet_whitelist')
    .select('wallet_id')
    .in('role_id', roleIds);
  if (listedError) return null;
  return new Set((listed ?? []).map(({ wallet_id }) => wallet_id));
}

/** The same rule as for transactions: one of the two limits to that type. */
function maySeeAmount(
  amount: number,
  { withoutPermission }: ReadContext['permissions']
) {
  const expenses = !withoutPermission('view_expenses');
  const incomes = !withoutPermission('view_incomes');
  if (!expenses && !incomes) return true;
  return (expenses && amount < 0) || (incomes && amount > 0);
}

// Call only after checking view_transactions. Wallets are private, and a
// schedule's foreign keys alone do not guarantee same-workspace ownership.
// A schedule follows the rules of the transactions it stands for: a member
// sees those in the wallets, and of the type, their roles let them read.
export async function readSchedules(context: ReadContext, through?: string) {
  const query = context.sbAdmin
    .from('recurring_transactions')
    .select(
      'id, ws_id, wallet_id, name, description, amount, category_id, frequency, start_date, end_date, next_occurrence, last_occurrence, is_active, created_at, updated_at'
    )
    .eq('ws_id', context.normalizedWsId);
  if (through) query.eq('is_active', true).lte('next_occurrence', through);
  const [{ data, error }, listed] = await Promise.all([
    query.order('next_occurrence', { ascending: true }),
    listedWalletIds(context),
  ]);
  if (error || listed === null) return null;
  const rows = (data ?? []).filter(
    (row) =>
      (!listed || listed.has(row.wallet_id)) &&
      maySeeAmount(Number(row.amount), context.permissions)
  );
  const [wallets, categories] = await Promise.all([
    readReferences(
      context,
      'wallet',
      rows.map((row) => row.wallet_id)
    ),
    readReferences(
      context,
      'category',
      rows.flatMap((row) => (row.category_id ? [row.category_id] : []))
    ),
  ]);
  if (!wallets || !categories) return null;

  return rows
    .filter((row) => wallets.has(row.wallet_id))
    .map((row) => ({
      schedule: {
        ...row,
        category_id:
          row.category_id && categories.has(row.category_id)
            ? row.category_id
            : null,
        currency: wallets.get(row.wallet_id)?.currency ?? undefined,
      },
      walletName: wallets.get(row.wallet_id)?.name ?? null,
      categoryName: row.category_id
        ? (categories.get(row.category_id)?.name ?? null)
        : null,
    }));
}
