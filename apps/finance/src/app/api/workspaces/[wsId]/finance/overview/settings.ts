import { visibleReportWallet } from '@tuturuuu/apis/finance/report-access';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { NextResponse } from 'next/server';
import { z } from 'zod';

const ids = z.object({
  categoryId: z.guid().optional(),
  transactionId: z.guid().optional(),
});
const headers = { 'Cache-Control': 'private, no-store' };
const disabled = () => NextResponse.json({ available: false }, { headers });

export async function reportSettings(
  client: TypedSupabaseClient,
  reader: TypedSupabaseClient,
  wsId: string,
  actorId: string,
  query: URLSearchParams,
  permissions: Parameters<typeof visibleReportWallet>[4]
) {
  const parsed = ids.safeParse(Object.fromEntries(query));
  if (!parsed.success)
    return NextResponse.json(
      { message: 'Invalid report settings request' },
      { status: 400 }
    );
  const { categoryId, transactionId } = parsed.data;
  const canManage = !permissions.withoutPermission('manage_finance');
  if (transactionId && permissions.withoutPermission('update_transactions'))
    return disabled();
  // Select the column even on an empty workspace to negotiate schema support.
  let categories = client
    .from('transaction_categories')
    .select('exclude_from_everyday')
    .eq('ws_id', wsId);
  if (categoryId) categories = categories.eq('id', categoryId);
  const category = await categories.limit(1).maybeSingle();
  if (category.error) {
    if (
      ['42703', 'PGRST204'].includes(category.error.code) &&
      category.error.message?.includes('exclude_from_everyday')
    )
      return disabled();
    throw new Error('Category reporting settings unavailable');
  }
  if (categoryId && !category.data) return disabled();
  const defaultValue = categoryId
    ? z.object({ exclude_from_everyday: z.boolean() }).parse(category.data)
        .exclude_from_everyday
    : false;
  if (!transactionId)
    return NextResponse.json(
      { available: true, defaultValue, override: null, canManage },
      { headers }
    );
  const visibleWallet = await visibleReportWallet(
    reader,
    wsId,
    actorId,
    transactionId,
    permissions
  );
  if (!visibleWallet) return disabled();
  const row = await client
    .from('wallet_transactions')
    .select('wallet_id,exclude_from_everyday_override')
    .eq('id', transactionId)
    .eq('wallet_id', visibleWallet)
    .maybeSingle();
  if (row.error) throw new Error('Transaction reporting settings unavailable');
  if (!row.data) return disabled();
  const tx = z
    .object({
      wallet_id: z.guid(),
      exclude_from_everyday_override: z.boolean().nullable(),
    })
    .parse(row.data);
  if (tx.wallet_id !== visibleWallet) return disabled();
  const wallet = await client
    .schema('private')
    .from('workspace_wallets')
    .select('id')
    .eq('ws_id', wsId)
    .eq('id', tx.wallet_id)
    .maybeSingle();
  if (wallet.error) throw new Error('Wallet reporting settings unavailable');
  if (!wallet.data) return disabled();
  const link = await client
    .from('workspace_wallet_transfers')
    .select('from_transaction_id')
    .or(
      `from_transaction_id.eq.${transactionId},to_transaction_id.eq.${transactionId}`
    )
    .limit(1)
    .maybeSingle();
  if (link.error || link.data !== null) return disabled();
  return NextResponse.json(
    {
      available: true,
      defaultValue,
      override: tx.exclude_from_everyday_override,
      canManage,
    },
    { headers }
  );
}
