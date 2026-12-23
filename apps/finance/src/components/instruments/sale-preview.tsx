'use client';

import { LoadingRegion, SkeletonText } from '@tuturuuu/ui/skeleton';
import { useTranslations } from 'next-intl';
import { instrumentsUrl } from './api';
import type { LotValuationItem, ValuationResponse } from './types';

type SaleFigures = NonNullable<LotValuationItem['breakdown']>;

/** What selling these certificates on this day pays, as the server prices it. */
export async function fetchSalePreview(
  wsId: string,
  lotId: string,
  on: string,
  quantity: number | null
): Promise<SaleFigures | null> {
  const query = new URLSearchParams({
    changes: '0',
    lotId,
    on,
    quantity: String(quantity),
  });
  const res = await fetch(instrumentsUrl(wsId, `value?${query.toString()}`));
  if (!res.ok) throw new Error('Sale preview failed');
  const body = (await res.json()) as ValuationResponse;
  const priced = body.lots.find((item) => item.lotId === lotId);
  return priced?.quantity === quantity ? priced.breakdown : null;
}

export function SalePreview({
  failed,
  money,
  sale,
}: {
  failed: boolean;
  money: (amount: number) => string;
  sale: SaleFigures | null;
}) {
  const t = useTranslations('finance-instruments');
  if (!sale) {
    return failed ? (
      <p className="text-muted-foreground text-sm" role="status">
        {t('dialogs.preview_failed')}
      </p>
    ) : (
      <div className="rounded-lg border p-3">
        <LoadingRegion srLabel={t('dialogs.preview_loading')}>
          <SkeletonText lines={4} />
        </LoadingRegion>
      </div>
    );
  }
  const rows = [
    [t('stats.principal'), money(sale.principal)],
    [t('table.table_return'), money(sale.tableReturn)],
    [t('kpi.coupons_paid'), money(0 - sale.couponsNetted)],
  ];
  return (
    <dl className="space-y-1 rounded-lg border p-3 text-sm" role="status">
      {rows.map(([label, amount]) => (
        <div key={label} className="flex justify-between gap-3">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="font-mono tabular-nums">{amount}</dd>
        </div>
      ))}
      <div className="flex justify-between gap-3 border-t pt-1 font-medium">
        <dt>{t('dialogs.expected_proceeds')}</dt>
        <dd className="font-mono tabular-nums">{money(sale.proceeds)}</dd>
      </div>
    </dl>
  );
}
