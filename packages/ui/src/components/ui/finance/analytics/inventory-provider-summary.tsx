'use client';

import { useQuery } from '@tanstack/react-query';
import { listInventoryFinanceEntries } from '@tuturuuu/internal-api';
import { Card, CardContent, CardHeader, CardTitle } from '@tuturuuu/ui/card';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { getCurrencyLocale } from '@tuturuuu/utils/currencies';
import { useTranslations } from 'next-intl';
import {
  FINANCE_HIDDEN_AMOUNT,
  useFinanceConfidentialVisibility,
} from '../shared/use-finance-confidential-visibility';

function formatCurrency(value: number, currency: string) {
  return new Intl.NumberFormat(getCurrencyLocale(currency), {
    currency,
    maximumFractionDigits: currency === 'VND' ? 0 : 2,
    style: 'currency',
  }).format(value);
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Date-only values expand to the given UTC time of that day. Full timestamps
 * already name an exact moment, so they are kept as they are.
 */
function toRangeBoundary(value: string | null | undefined, utcTime: string) {
  if (!value) return undefined;
  return new Date(
    DATE_ONLY.test(value) ? `${value}T${utcTime}Z` : value
  ).toISOString();
}

export function InventoryProviderSummary({
  canManageFinance,
  currency,
  endDate,
  startDate,
  wsId,
}: {
  canManageFinance: boolean;
  currency: string;
  endDate?: string | null;
  startDate?: string | null;
  wsId: string;
}) {
  const t = useTranslations('inventory-finance-reconciliation');
  const { isConfidential: areNumbersHidden } =
    useFinanceConfidentialVisibility();
  const { data, isLoading } = useQuery({
    enabled: canManageFinance,
    queryKey: [
      'inventory-finance-analytics',
      wsId,
      currency,
      startDate,
      endDate,
    ],
    queryFn: () =>
      listInventoryFinanceEntries(wsId, {
        currency,
        endDate: toRangeBoundary(endDate, '23:59:59.999'),
        limit: 1,
        startDate: toRangeBoundary(startDate, '00:00:00.000'),
      }),
  });
  if (!canManageFinance) return null;
  if (isLoading) return <Skeleton className="col-span-full h-48" />;
  const summary = data?.summary;
  const amount = (
    values: Array<{ amount: number; currency: string }> | undefined
  ) => values?.find((item) => item.currency === currency)?.amount ?? 0;
  const money = (value: number) =>
    areNumbersHidden ? FINANCE_HIDDEN_AMOUNT : formatCurrency(value, currency);
  const rows = [
    { label: t('gross_provider_sales'), value: amount(summary?.grossSales) },
    { label: t('refunds'), value: amount(summary?.refunds) },
    {
      label: t('chargeback_holds'),
      value: amount(summary?.chargebackHolds),
    },
    {
      label: t('chargeback_releases'),
      value: amount(summary?.chargebackReleases),
    },
    { label: t('net_provider_sales'), value: amount(summary?.netSales) },
  ];

  return (
    <Card className="col-span-full">
      <CardHeader>
        <CardTitle>{t('analytics_title')}</CardTitle>
        <p className="text-muted-foreground text-sm">
          {t('analytics_description')}
        </p>
      </CardHeader>
      <CardContent>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {rows.map((row) => (
            <div className="rounded-xl border bg-muted/20 p-4" key={row.label}>
              <p className="text-muted-foreground text-xs">{row.label}</p>
              <p className="mt-1 font-semibold text-lg">{money(row.value)}</p>
            </div>
          ))}
        </div>
        <div className="mt-4 grid gap-3 md:grid-cols-3">
          {(summary?.providers ?? []).map((provider) => (
            <div className="rounded-xl border p-4" key={provider.provider}>
              <p className="font-medium">
                {t(`provider_${provider.provider}`)}
              </p>
              <p className="mt-2 text-muted-foreground text-sm">
                {t('net_provider_sales')}{' '}
                <span className="font-medium text-foreground">
                  {money(amount(provider.netSales))}
                </span>
              </p>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
