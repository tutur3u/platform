import { reportSettings } from './settings';
import { loadOverviewReport, reportParams } from './report';
import { getFinanceRouteContext } from '@tuturuuu/apis/finance/request-access';
import { resolveFinanceRouteAuthContext } from '@tuturuuu/finance-core/route-auth';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { MAX_COLOR_LENGTH } from '@tuturuuu/utils/constants';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { readFinanceInvoicesEnabled } from '@/lib/invoice-route-access';
import {
  MAX_FINANCE_DAILY_DATE_RANGE_DAYS,
  MAX_FINANCE_EXTENDED_DATE_RANGE_DAYS,
  validateFinanceDateRange,
} from '../date-range';
import {
  buildReconciliationSummary,
  type SummaryRow,
} from '../inventory-reconciliation/lib';
import { privateFinanceDataClient } from '../inventory-reconciliation/private-client';

const querySchema = z.object({
  view: z.enum(['date', 'month', 'year']).optional().default('date'),
  startDate: z.string().max(MAX_COLOR_LENGTH).optional().nullable(),
  endDate: z.string().max(MAX_COLOR_LENGTH).optional().nullable(),
  includeConfidential: z
    .enum(['true', 'false'])
    .optional()
    .default('true')
    .transform((value) => value === 'true'),
});

type FinanceOverviewMetricsRpcRow = {
  wallet_count?: number | string | null;
  category_count?: number | string | null;
  transaction_count?: number | string | null;
  invoice_count?: number | string | null;
  total_income?: number | string | null;
  total_expense?: number | string | null;
  net_total?: number | string | null;
  recent_transaction_count?: number | string | null;
  recent_income_count?: number | string | null;
  recent_expense_count?: number | string | null;
  recent_total_income?: number | string | null;
  recent_total_expense?: number | string | null;
  recent_net_total?: number | string | null;
  latest_transaction_at?: string | null;
};

type FinanceOverviewMetricsPrivateClient = {
  schema(schema: 'private'): {
    rpc(
      fn: 'get_finance_overview_metrics',
      args: {
        _actor_id: string;
        _end_date?: string;
        _start_date?: string;
        _view: 'date' | 'month' | 'year';
        _ws_id: string;
        include_confidential: boolean;
      }
    ): Promise<{
      data: FinanceOverviewMetricsRpcRow[] | null;
      error: { message?: string } | null;
    }>;
  };
};

interface Params {
  params: Promise<{ wsId: string }>;
}

const toNumber = (value: number | string | null | undefined) =>
  Number(value ?? 0);

export async function GET(request: Request, { params }: Params) {
  try {
    const { wsId } = await params;
    const { searchParams } = new URL(request.url);
    const parsed = querySchema.safeParse({
      endDate: searchParams.get('endDate'),
      includeConfidential: searchParams.get('includeConfidential') ?? undefined,
      startDate: searchParams.get('startDate'),
      view: searchParams.get('view') ?? undefined,
    });

    if (!parsed.success) {
      return NextResponse.json(
        { message: 'Invalid query parameters' },
        { status: 400 }
      );
    }

    const wantsReport = [
      'reportCurrency',
      'includeOneOff',
      'beforeAt',
      'beforeId',
    ].some((name) => searchParams.has(name));
    const options = wantsReport
      ? reportParams.safeParse(Object.fromEntries(searchParams))
      : null;
    if (
      options &&
      (!options.success ||
        parsed.data.view !== 'date' ||
        searchParams.size !== new Set(searchParams.keys()).size)
    )
      return NextResponse.json(
        { message: 'Invalid report parameters' },
        { status: 400 }
      );
    const dateRangeValidation = validateFinanceDateRange({
      endDate: parsed.data.endDate,
      maxDays:
        parsed.data.view === 'date'
          ? MAX_FINANCE_DAILY_DATE_RANGE_DAYS
          : MAX_FINANCE_EXTENDED_DATE_RANGE_DAYS,
      startDate: parsed.data.startDate,
    });

    if (!dateRangeValidation.ok) {
      return NextResponse.json(
        { message: dateRangeValidation.message },
        { status: 400 }
      );
    }

    const access = await getFinanceRouteContext(
      request,
      wsId,
      await resolveFinanceRouteAuthContext(request)
    );

    if (access.response) {
      return access.response;
    }

    const { normalizedWsId, permissions, sbAdmin, user } = access.context;

    if (searchParams.get('reportSettings') === 'true') {
      if (
        permissions.withoutPermission('view_transactions') ||
        (permissions.withoutPermission('create_transactions') &&
          permissions.withoutPermission('update_transactions'))
      ) {
        return NextResponse.json(
          { available: false },
          { headers: { 'Cache-Control': 'private, no-store' } }
        );
      }
      return await reportSettings(
        sbAdmin,
        access.context.supabase,
        normalizedWsId,
        user.id,
        searchParams,
        permissions
      );
    }
    if (permissions.withoutPermission('view_finance_stats')) {
      return NextResponse.json(
        { message: 'Insufficient permissions' },
        { status: 403 }
      );
    }

    const report = options?.success
      ? await loadOverviewReport(
          sbAdmin,
          normalizedWsId,
          user.id,
          parsed.data.includeConfidential,
          options.data
        )
      : undefined;
    if (report && permissions.withoutPermission('view_transactions')) {
      report.recent = [];
      report.capital = [];
    }
    const { data, error } = await (
      sbAdmin as unknown as FinanceOverviewMetricsPrivateClient &
        TypedSupabaseClient
    )
      .schema('private')
      .rpc('get_finance_overview_metrics', {
        _actor_id: user.id,
        _end_date: parsed.data.endDate || undefined,
        _start_date: parsed.data.startDate || undefined,
        _view: parsed.data.view,
        _ws_id: normalizedWsId,
        include_confidential: parsed.data.includeConfidential,
      });

    if (error) throw error;

    const metrics = data?.[0] ?? {};
    let inventoryReconciliation = buildReconciliationSummary([]);
    if (!permissions.withoutPermission('manage_finance')) {
      const { data: summaryRows, error: summaryError } =
        await privateFinanceDataClient(sbAdmin).rpc<SummaryRow>(
          'get_inventory_finance_reconciliation_summary',
          {
            p_end_date: parsed.data.endDate || null,
            p_start_date: parsed.data.startDate || null,
            p_wallet_id: null,
            p_ws_id: normalizedWsId,
          }
        );
      if (summaryError) throw summaryError;
      inventoryReconciliation = buildReconciliationSummary(summaryRows ?? []);
    }

    return NextResponse.json(
      {
        report,
        categoryCount: toNumber(metrics.category_count),
        invoiceCount:
          !permissions.withoutPermission('view_invoices') &&
          (await readFinanceInvoicesEnabled(sbAdmin, normalizedWsId))
            ? toNumber(metrics.invoice_count)
            : 0,
        inventoryPending: inventoryReconciliation.pending,
        inventoryReconciliation,
        latestTransactionAt: metrics.latest_transaction_at ?? null,
        netTotal: report?.current.net_total ?? toNumber(metrics.net_total),
        recentExpenseCount: toNumber(metrics.recent_expense_count),
        recentIncomeCount: toNumber(metrics.recent_income_count),
        recentNetTotal: toNumber(metrics.recent_net_total),
        recentTotalExpense: toNumber(metrics.recent_total_expense),
        recentTotalIncome: toNumber(metrics.recent_total_income),
        recentTransactionCount: toNumber(metrics.recent_transaction_count),
        totalExpense:
          report?.current.total_expense ?? toNumber(metrics.total_expense),
        totalIncome:
          report?.current.total_income ?? toNumber(metrics.total_income),
        transactionCount: report?.count ?? toNumber(metrics.transaction_count),
        walletCount: toNumber(metrics.wallet_count),
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (error) {
    console.error('Error fetching finance overview metrics:', error);
    return NextResponse.json(
      { message: 'Failed to fetch finance overview metrics' },
      { status: 500 }
    );
  }
}
