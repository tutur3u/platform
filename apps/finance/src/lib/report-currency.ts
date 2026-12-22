import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';

type RpcResult<T> = PromiseLike<{
  data: T | null;
  error: { code?: string; message?: string } | null;
}>;

type ReportCurrencyClient = {
  schema(schema: 'private'): {
    rpc(
      fn: 'finance_report_currency',
      args: { _wallet_ids?: string[]; _ws_id: string }
    ): RpcResult<string>;
    rpc(
      fn: 'finance_transaction_rates',
      args: {
        _transaction_ids: string[];
        _wallet_ids?: string[];
        _ws_id: string;
      }
    ): RpcResult<
      { rate: number | null; report_currency: string; transaction_id: string }[]
    >;
  };
};

type ToReportAmount = (row: { amount: number | null; id: string }) => {
  report_amount?: number | null;
  report_currency?: string;
};

/** Null while the database does not have the function yet. */
function optional<T>({ data, error }: Awaited<RpcResult<T>>) {
  if (error && error.code !== 'PGRST202') throw error;
  return data;
}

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
  const result = await (sbAdmin as unknown as ReportCurrencyClient)
    .schema('private')
    .rpc('finance_report_currency', { _wallet_ids: walletIds, _ws_id: wsId });

  return optional(result) ?? undefined;
}

/**
 * What converts the amounts of these transactions into the currency of
 * `loadReportCurrency`, at the rate of each one's own day. Pass only
 * transactions the member may see.
 */
export async function loadReportAmounts(
  sbAdmin: TypedSupabaseClient,
  wsId: string,
  transactionIds: string[],
  walletIds?: string[]
): Promise<ToReportAmount> {
  if (transactionIds.length === 0) return () => ({});

  const [currency, rows] = await Promise.all([
    loadReportCurrency(sbAdmin, wsId, walletIds),
    (sbAdmin as unknown as ReportCurrencyClient)
      .schema('private')
      .rpc('finance_transaction_rates', {
        _transaction_ids: transactionIds,
        _wallet_ids: walletIds,
        _ws_id: wsId,
      })
      .then(optional),
  ]);
  // Only transactions in another currency have a row.
  const rates = new Map(rows?.map((row) => [row.transaction_id, row.rate]));

  return ({ amount, id }) => {
    if (!currency || !rows) return {};
    const rate = rates.has(id) ? rates.get(id) : 1;
    return {
      report_amount: amount == null || rate == null ? null : amount * rate,
      report_currency: currency,
    };
  };
}
