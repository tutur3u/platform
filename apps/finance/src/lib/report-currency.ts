import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';

type ReportCurrencyClient = {
  schema(schema: 'private'): {
    rpc(
      fn: 'finance_report_currency',
      args: { _wallet_ids?: string[]; _ws_id: string }
    ): PromiseLike<{
      data: string | null;
      error: { code?: string; message?: string } | null;
    }>;
  };
};

/**
 * The currency of the totals over these wallets, or over the whole workspace.
 * Undefined while the database does not have this function: the totals are
 * still useful without it.
 */
export async function loadReportCurrency(
  sbAdmin: TypedSupabaseClient,
  wsId: string,
  walletIds?: string[]
): Promise<string | undefined> {
  const { data, error } = await (sbAdmin as unknown as ReportCurrencyClient)
    .schema('private')
    .rpc('finance_report_currency', { _wallet_ids: walletIds, _ws_id: wsId });

  if (error && error.code !== 'PGRST202') throw error;
  return data ?? undefined;
}
