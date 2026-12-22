'use client';
import { useReportTranslation } from './overview/report-translation';
import { useQuery } from '@tanstack/react-query';
import {
  getFinanceOverviewMetrics,
  listFinanceIncomeExpenseSummary,
  listTransactions,
} from '@tuturuuu/internal-api/finance';
import type { Transaction } from '@tuturuuu/types/primitives/Transaction';
import { useState } from 'react';
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from '../select';
import { Capital, Recent, Spending, Transfers } from './overview/report-panels';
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
  useFinanceIncludeConfidential,
} from './shared/use-finance-confidential-visibility';

interface Props {
  wsId: string;
  currency: string;
  actorId: string;
  canRead: boolean;
  canEdit: boolean;
  canManage: boolean;
  canViewInvoices: boolean;
  canViewDescription: boolean;
  canConfidential: boolean;
  confidential: boolean;
  confidentialOverride?: boolean;
  preset: Preset;
  range: Period;
}

async function loadReport(
  { wsId, range }: Props,
  confidential: boolean,
  reportCurrency: string,
  includeOneOff: boolean
) {
  const query = { includeConfidential: confidential, ...range };
  const metrics = await getFinanceOverviewMetrics(wsId, {
    ...query,
    view: 'date',
    reportCurrency,
    includeOneOff,
  });
  if (metrics.report)
    return {
      metrics,
      current: metrics.report.current,
      prior: metrics.report.prior,
    };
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
    currency: defaultCurrency,
    range,
    preset,
    canRead,
    canManage,
    canViewInvoices,
    canViewDescription,
    canConfidential,
    confidential: initialConfidential,
    confidentialOverride,
    actorId,
  } = props;
  const [currency, setCurrency] = useState(defaultCurrency);
  const [include, setInclude] = useState(false);
  const financeHref = useFinanceHref();
  const base = '/' + wsId + financeHref('');
  const t = useReportTranslation();
  const locale = useLocale();
  const { isConfidential: hidden } = useFinanceConfidentialVisibility();
  const { includeConfidential: includeConfidentialPref } =
    useFinanceIncludeConfidential();
  const confidential =
    canConfidential &&
    (confidentialOverride !== undefined
      ? confidentialOverride
      : initialConfidential && includeConfidentialPref);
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
    queryKey: [...key, range, include],
    queryFn: () => loadReport(props, confidential, currency, include),
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
  const result = report.data;
  const scoped = result?.metrics.report;
  const recent = useQuery({
    queryKey: [...key, 'recent'],
    enabled: !!result && !scoped && canRead && !hidden,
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
  const details = scoped
    ? { report: scoped, wsId, canEdit: props.canEdit, hidden, money }
    : null;
  const currencies = Array.from(
    new Set([defaultCurrency, ...(scoped?.currencies ?? [])])
  );
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <ReportControls range={range} preset={preset} label={label(range)} />
      <BudgetAlerts wsId={wsId} currency={defaultCurrency} />
      {scoped && currencies.length > 1 && (
        <div className="flex items-center gap-2 self-end text-sm">
          <span>{t('currency')}</span>
          <Select value={currency} onValueChange={setCurrency}>
            <SelectTrigger className="w-auto" aria-label={t('currency')}>
              <SelectValue placeholder={t('choose-currency')} />
            </SelectTrigger>
            <SelectContent>
              {currencies.map((code) => (
                <SelectItem key={code} value={code}>
                  {code}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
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
            netLabel={
              scoped
                ? t(scoped.included ? 'net-all' : 'net-everyday')
                : t('net')
            }
          />
          <Counts
            transactions={scoped?.count}
            metrics={result.metrics}
            base={base}
            canRead={canRead}
            canViewInvoices={canViewInvoices}
            canManage={canManage}
            currency={currency}
            hidden={hidden}
            money={money}
          />

          <div
            className={
              scoped
                ? 'grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1.7fr)_minmax(21rem,1fr)]'
                : 'grid min-w-0 gap-4'
            }
          >
            <div className="contents xl:grid xl:min-w-0 xl:content-start xl:gap-4">
              {hidden ||
              result.current.total_income ||
              result.current.total_expense ? (
                <CashFlow
                  key={range.startDate + range.endDate}
                  rows={result.current.data}
                  money={money}
                  hidden={hidden}
                />
              ) : (
                <FinancePanel>
                  {scoped?.oneOff.count && !scoped.included
                    ? t('only-capital')
                    : t('empty')}
                </FinancePanel>
              )}
              {details && (
                <div className="order-3 min-w-0 xl:order-none">
                  <Spending {...details} />
                </div>
              )}
            </div>
            {details ? (
              <div className="contents xl:grid xl:min-w-0 xl:content-start xl:gap-4">
                <Capital
                  key={[
                    range.startDate,
                    range.endDate,
                    currency,
                    confidential,
                    actorId,
                  ].join(':')}
                  details={details}
                  canManage={canManage}
                  canRead={canRead}
                  confidential={confidential}
                  range={range}
                  toggle={() => setInclude((v) => !v)}
                  actorId={actorId}
                />
                <div className="order-4 grid min-w-0 gap-4 xl:order-none">
                  <Transfers {...details} />
                  {canRead && !hidden && scoped?.recent.length ? (
                    <Recent {...details} />
                  ) : null}
                </div>
              </div>
            ) : (
              canRead && (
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
                    <Button
                      variant="outline"
                      onClick={() => void recent.refetch()}
                    >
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
                            : row.wallet_currency &&
                                /^[A-Z]{3}$/.test(row.wallet_currency)
                              ? new Intl.NumberFormat(locale, {
                                  style: 'currency',
                                  currency: row.wallet_currency,
                                }).format(row.amount)
                              : money(row.amount)}
                        </strong>
                      </Link>
                    ))
                  )}
                </FinancePanel>
              )
            )}
          </div>
        </>
      )}
    </div>
  );
}
