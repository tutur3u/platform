import type { FinanceRouteContext } from '@tuturuuu/apis/finance/request-access';

type ReadContext = Pick<FinanceRouteContext, 'normalizedWsId' | 'sbAdmin'>;

// Keep PostgREST URLs bounded even when many schedules have distinct references.
async function referenceNames(
  { sbAdmin, normalizedWsId }: ReadContext,
  kind: 'wallet' | 'category',
  ids: string[]
) {
  const unique = [...new Set(ids)];
  const names = new Map<string, string | null>();
  for (let i = 0; i < unique.length; i += 100) {
    const batch = unique.slice(i, i + 100);
    const { data, error } =
      kind === 'wallet'
        ? await sbAdmin
            .schema('private')
            .from('workspace_wallets')
            .select('id, name')
            .eq('ws_id', normalizedWsId)
            .in('id', batch)
        : await sbAdmin
            .from('transaction_categories')
            .select('id, name')
            .eq('ws_id', normalizedWsId)
            .in('id', batch);
    if (error) return null;
    for (const row of data ?? []) names.set(row.id, row.name);
  }
  return names;
}

// Call only after checking view_transactions. Wallets are private, and a
// schedule's foreign keys alone do not guarantee same-workspace ownership.
export async function readSchedules(context: ReadContext, through?: string) {
  const query = context.sbAdmin
    .from('recurring_transactions')
    .select(
      'id, ws_id, wallet_id, name, description, amount, category_id, frequency, start_date, end_date, next_occurrence, last_occurrence, is_active, created_at, updated_at'
    )
    .eq('ws_id', context.normalizedWsId);
  if (through) query.eq('is_active', true).lte('next_occurrence', through);
  const { data, error } = await query.order('next_occurrence', {
    ascending: true,
  });
  if (error) return null;
  const rows = data ?? [];
  const [wallets, categories] = await Promise.all([
    referenceNames(
      context,
      'wallet',
      rows.map((row) => row.wallet_id)
    ),
    referenceNames(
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
      },
      walletName: wallets.get(row.wallet_id) ?? null,
      categoryName: row.category_id
        ? (categories.get(row.category_id) ?? null)
        : null,
    }));
}
