import type { MiraToolContext } from '../mira-tools';
import { getWorkspaceContextWorkspaceId } from '../workspace-context';
import { hideToolWalletBalances } from './hidden-amounts';

type ReportCurrencyClient = {
  schema(schema: 'private'): {
    rpc(
      fn: 'finance_report_currency',
      args: { _ws_id: string }
    ): PromiseLike<{ data: string | null; error: unknown }>;
  };
};

export async function executeGetSpendingSummary(
  args: Record<string, unknown>,
  ctx: MiraToolContext
) {
  const days = (args.days as number) || 30;
  const since = new Date();
  since.setDate(since.getDate() - days);

  const { data: wallets } = await ctx.supabase
    .schema('private')
    .from('workspace_wallets')
    .select('id, name, currency, balance')
    .eq('ws_id', getWorkspaceContextWorkspaceId(ctx));

  if (!wallets?.length)
    return { wallets: [], totalIncome: 0, totalExpenses: 0, net: 0 };

  type Wallet = { id: string; name: string; currency: string; balance: number };
  // The same totals as the Finance pages: only what this member may see, without
  // transfers, and with every amount converted into one currency.
  const wsId = getWorkspaceContextWorkspaceId(ctx);
  const [stats, reportCurrency, shownWallets] = await Promise.all([
    ctx.supabase.rpc('get_transaction_stats', {
      p_start_date: since.toISOString(),
      p_user_id: ctx.userId,
      p_ws_id: wsId,
    }),
    loadReportCurrency(ctx, wsId),
    // Nothing about the wallets without knowing which balances are hidden.
    hideToolWalletBalances(ctx, wallets as Wallet[]).catch(() => null),
  ]);
  if (!shownWallets)
    return { error: 'Could not check which wallet balances are hidden' };
  if (stats.error) return { error: stats.error.message };

  const totals = stats.data?.[0];
  const currencies = new Set((wallets as Wallet[]).map((w) => w.currency));
  if (!reportCurrency && currencies.size > 1) {
    return {
      error:
        'The totals cannot be named in one currency right now. Use the balances of list_wallets instead.',
    };
  }

  return {
    period: `Last ${days} days`,
    currency: reportCurrency ?? [...currencies][0],
    totalIncome: Number(totals?.total_income ?? 0),
    totalExpenses: Math.abs(Number(totals?.total_expense ?? 0)),
    net: Number(totals?.net_total ?? 0),
    isEstimate: totals?.has_redacted_amounts ?? false,
    wallets: shownWallets.map((w) => ({
      id: w.id,
      name: w.name,
      currency: w.currency,
      balance: w.balance ?? null,
      ...(w.is_balance_hidden ? { is_balance_hidden: true } : {}),
    })),
  };
}

/** Undefined when the database cannot name it. */
async function loadReportCurrency(ctx: MiraToolContext, wsId: string) {
  const client = (ctx.adminSupabase ??
    ctx.supabase) as unknown as ReportCurrencyClient;
  const { data, error } = await client
    .schema('private')
    .rpc('finance_report_currency', { _ws_id: wsId });
  return error ? undefined : (data ?? undefined);
}
