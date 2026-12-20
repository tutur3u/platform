'use client';
import { useReportTranslation } from './overview/report-translation';
import { useQuery } from '@tanstack/react-query';
import {
  getFinanceOverviewMetrics,
  listFinanceIncomeExpenseSummary,
  listTransactions,
} from '@tuturuuu/internal-api/finance';
import type { Transaction } from '@tuturuuu/types/primitives/Transaction';
import Link from 'next/link';
import { useLocale } from 'next-intl';
import { Button } from '../button';
import { Skeleton } from '../skeleton';
import { useFinanceHref } from './finance-route-context';
import { BudgetAlerts } from './budgets/budget-alerts';
import { CashFlow } from './overview/cash-flow';
import { ReportControls } from './overview/controls';
import { days, type Period, type Preset, previous } from './overview/period';
import { Counts, Summary } from './overview/summary';
import { FinancePanel } from './shared/finance-page';
import {
  FINANCE_HIDDEN_AMOUNT,
  useFinanceConfidentialVisibility,
} from './shared/use-finance-confidential-visibility';

interface Props {
  wsId: string;
  currency: string;
  actorId: string;
  canRead: boolean;
  canManage: boolean;
  canViewInvoices: boolean;
  canViewDescription: boolean;
  canConfidential: boolean;
  confidential: boolean;
  preset: Preset;
  range: Period;
}

async function loadReport({ wsId, range, confidential }: Props) {
  const query = { includeConfidential: confidential, ...range };
  const metrics = await getFinanceOverviewMetrics(wsId, {
    ...query,
    view: 'date',
  });
  // Only the daily series has the transfer-leg exclusion. Never substitute
  // legacy overview totals or rolling 30-day activity for the comparison.
  const daily = (dates: Period) =>
    listFinanceIncomeExpenseSummary(wsId, {
      ...dates,
      includeConfidential: confidential,
      interval: 'daily',
    });
  const [current, prior] = await Promise.all([
    daily(range),
    daily(previous(range)),
  ]);
  if (current.data.length !== days(range) || prior.data.length !== days(range))
    throw new Error('Incomplete finance series');
  return { metrics, current, prior };
}

export function FinanceOverviewMetrics(props: Props) {
  const {
    wsId,
    currency,
    range,
    preset,
    canRead,
    canManage,
    canViewInvoices,
    canViewDescription,
    canConfidential,
    confidential,
    actorId,
  } = props;
  const financeHref = useFinanceHref();
  const base = '/' + wsId + financeHref('');
  const t = useReportTranslation();
  const locale = useLocale();
  const { isConfidential: hidden, toggleConfidential } =
    useFinanceConfidentialVisibility();
  const formatter = new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
  });
  const money = (v: number) =>
    hidden ? FINANCE_HIDDEN_AMOUNT : formatter.format(v);
  const dates = new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
  const label = (p: Period) =>
    dates.formatRange(new Date(p.startDate), new Date(p.endDate));
  const key = [
    'finance-overview',
    wsId,
    actorId,
    canRead,
    canManage,
    canViewInvoices,
    canViewDescription,
    canConfidential,
    confidential,
    currency,
  ];
  const report = useQuery({
    queryKey: [...key, range],
    queryFn: () => loadReport(props),
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
  const result = report.data;
  const recent = useQuery({
    queryKey: [...key, 'recent'],
    enabled: canRead && !hidden,
    queryFn: async () =>
      (await listTransactions(wsId, {
        page: 1,
        itemsPerPage: 10,
      })) as Transaction[],
    retry: false,
  });
  const recentRows = recent.data
    ?.filter((row) => confidential || !row.is_amount_confidential)
    .slice(0, 5);
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <ReportControls
        range={range}
        preset={preset}
        label={label(range)}
        canConfidential={canConfidential}
        confidential={confidential}
        hidden={hidden}
        toggleHidden={toggleConfidential}
      />
      <BudgetAlerts wsId={wsId} currency={currency} />
      {report.isPending ? (
        <div role="status" aria-label={t('loading')}>
          <Skeleton className="h-40" />
          <Skeleton className="mt-4 h-72" />
        </div>
      ) : report.isError || !result ? (
        <FinancePanel>
          <p role="alert">{t('error')}</p>
          <Button variant="outline" onClick={() => void report.refetch()}>
            {t('retry')}
          </Button>
        </FinancePanel>
      ) : (
        <>
          <Summary
            current={result.current}
            prior={result.prior}
            comparison={label(previous(range))}
            money={money}
            hidden={hidden}
            netLabel={t('net')}
          />
          <Counts
            metrics={result.metrics}
            base={base}
            canRead={canRead}
            canViewInvoices={canViewInvoices}
            canManage={canManage}
            currency={currency}
            hidden={hidden}
            money={money}
          />
          {hidden ||
          result.current.total_income ||
          result.current.total_expense ? (
            <CashFlow
              rows={result.current.data}
              hidden={hidden}
              money={money}
            />
          ) : (
            <FinancePanel>{t('empty')}</FinancePanel>
          )}
          {canRead && (
            <FinancePanel
              title={t('recent')}
              actions={
                <Link
                  className="text-dynamic-purple text-sm"
                  href={base + '/transactions'}
                >
                  {t('all')}
                </Link>
              }
            >
              {hidden ? (
                t('masked')
              ) : recent.isError ? (
                <Button variant="outline" onClick={() => void recent.refetch()}>
                  {t('retry')}
                </Button>
              ) : recent.isPending ? (
                <Skeleton className="h-16" />
              ) : !recentRows?.length ? (
                <p className="text-muted-foreground text-sm">
                  {t('no-recent')}
                </p>
              ) : (
                recentRows.map((row) => (
                  <Link
                    key={row.id}
                    className="flex items-center justify-between gap-4 border-b py-2 last:border-0 hover:underline"
                    href={base + '/transactions/' + row.id}
                  >
                    <span className="truncate">
                      {row.is_description_confidential &&
                      !(canViewDescription && confidential)
                        ? t('transaction')
                        : row.description || t('transaction')}
                    </span>
                    <strong className="shrink-0 tabular-nums">
                      {row.amount == null
                        ? FINANCE_HIDDEN_AMOUNT
                        : money(row.amount)}
                    </strong>
                  </Link>
                ))
              )}
            </FinancePanel>
          )}
        </>
      )}
    </div>
  );
}
