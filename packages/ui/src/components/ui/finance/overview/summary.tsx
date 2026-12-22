'use client';

import { useReportTranslation } from './report-translation';
import { ArrowDownLeft, ArrowUpRight, Send, TrendingUp } from '@tuturuuu/icons';
import type { FinanceOverviewMetrics } from '@tuturuuu/internal-api/finance';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { Badge } from '../../badge';
import { FINANCE_HIDDEN_AMOUNT } from '../shared/use-finance-confidential-visibility';

export type Totals = {
  total_income: number;
  total_expense: number;
  net_total: number;
};
export function Summary({
  current,
  prior,
  comparison,
  money,
  hidden,
  netLabel,
}: {
  current: Totals;
  prior: Totals;
  comparison: string;
  money: (v: number) => string;
  hidden: boolean;
  netLabel: string;
}) {
  const t = useReportTranslation();
  const items = [
    ['net_total', netLabel, TrendingUp],
    ['total_income', t('income'), ArrowDownLeft],
    ['total_expense', t('expense'), ArrowUpRight],
  ] as const;
  return (
    <section
      aria-label={t('flow')}
      className="relative isolate grid min-w-0 grid-cols-2 gap-4 overflow-hidden rounded-2xl bg-linear-to-r from-dynamic-purple/15 via-dynamic-pink/10 to-dynamic-orange/15 p-5 tabular-nums sm:p-7 lg:grid-cols-[1.25fr_1fr_1fr] xl:pr-36"
    >
      <div
        aria-hidden
        className="absolute right-8 bottom-0 -z-10 hidden h-24 w-32 rounded-t-full bg-dynamic-yellow/15 xl:block"
      >
        <Send
          className="absolute right-4 -top-6 size-16 rotate-12 text-dynamic-purple"
          strokeWidth={1.25}
        />
      </div>
      {items.map(([key, title, Icon], i) => {
        const diff = current[key] - prior[key];
        const better = key === 'total_expense' ? diff < 0 : diff > 0;
        return (
          <div
            key={key}
            className={
              i === 0 ? 'col-span-2 lg:col-span-1' : 'lg:border-l lg:pl-5'
            }
          >
            <div className="flex items-center gap-2 font-bold text-sm">
              <Icon className="size-4" />
              {title}
            </div>
            <p
              className={
                i === 0
                  ? 'my-2 wrap-anywhere font-extrabold text-3xl tracking-tight sm:text-4xl'
                  : 'my-2 wrap-anywhere font-bold text-lg tracking-tight sm:text-2xl'
              }
            >
              {!hidden && i === 0 && current[key] > 0 ? '+' : ''}
              {money(current[key])}
            </p>
            {!hidden && (
              <p className="flex flex-wrap gap-1 text-xs">
                <strong
                  className={
                    diff === 0
                      ? ''
                      : better
                        ? 'text-dynamic-teal'
                        : 'text-dynamic-red'
                  }
                >
                  {diff > 0 ? '+' : ''}
                  {money(diff)}
                </strong>{' '}
                {t('vs', { range: comparison })}
              </p>
            )}
          </div>
        );
      })}
    </section>
  );
}

export function Counts({
  metrics,
  base,
  canRead,
  canViewInvoices,
  canManage,
  hidden,
  money,
  currency,
  transactions,
  oneOffsIncluded = false,
}: {
  metrics: FinanceOverviewMetrics;
  base: string;
  canRead: boolean;
  canViewInvoices: boolean;
  canManage: boolean;
  hidden: boolean;
  money: (v: number) => string;
  currency: string;
  transactions?: number;
  oneOffsIncluded?: boolean;
}) {
  const t = useTranslations('workspace-finance-tabs');
  const r = useReportTranslation();
  const sales = useTranslations('inventory-finance-reconciliation');
  const locale = useLocale();
  const inventory = metrics.inventoryReconciliation;
  const value = (items: { currency: string; amount: number }[]) =>
    items.find((x) => x.currency === currency)?.amount ?? 0;
  const pending = metrics.inventoryPending.find((x) => x.currency === currency);
  const counts = [
    ['wallets', metrics.walletCount, canRead],
    ['categories', metrics.categoryCount, canManage],
    ['transactions', transactions, canRead],
    ['invoices', metrics.invoiceCount, canViewInvoices],
  ] as const;
  const activity = [
    [sales('gross_provider_sales'), value(inventory.grossSales)],
    [
      sales('refunds_chargebacks'),
      value(inventory.refunds) + value(inventory.chargebackHolds),
    ],
    [sales('net_provider_sales'), value(inventory.netSales)],
  ] as const;
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 px-1 text-muted-foreground text-sm tabular-nums">
      {oneOffsIncluded && (
        <Badge variant="secondary">{r('one-offs-included')}</Badge>
      )}
      {counts.map(([key, count, allowed]) =>
        count && allowed ? (
          <Link key={key} className="hover:underline" href={`${base}/${key}`}>
            <strong className="text-foreground">
              {hidden ? FINANCE_HIDDEN_AMOUNT : count.toLocaleString(locale)}
            </strong>{' '}
            {t(key)}
          </Link>
        ) : null
      )}
      {canManage &&
      canRead &&
      (pending?.count || activity.some(([, amount]) => amount !== 0)) ? (
        <Link
          href={base + '/transactions?reconciliation=needs-wallet'}
          className="flex flex-wrap gap-3 hover:underline"
        >
          {pending?.count ? (
            <span>
              {sales('pending_metric')} ·{' '}
              {hidden
                ? FINANCE_HIDDEN_AMOUNT
                : sales('pending_metric_value', {
                    count: pending.count,
                    amount: money(pending.amount),
                  })}
            </span>
          ) : null}
          {activity.map(([title, amount]) =>
            amount !== 0 ? (
              <span key={title}>
                {title} · {money(amount)}
              </span>
            ) : null
          )}
        </Link>
      ) : null}
    </div>
  );
}
