'use client';

import { TrendingDown, TrendingUp } from '@tuturuuu/icons';
import { FinancePanel } from '@tuturuuu/ui/finance/shared/finance-page';
import { cn } from '@tuturuuu/utils/format';
import { lastDayBefore, type PurchaseChange } from './purchases';
import { useInstrumentFormat } from './use-instrument-format';

const SHOWN_CHANGES = 5;

/** The changes after the one on the main card. */
export function ComingUp({
  changes,
  currency,
}: {
  changes: PurchaseChange[];
  currency: string;
}) {
  const { bankName, day, money, rate, t } = useInstrumentFormat();
  return (
    <FinancePanel title={t('holdings.coming_up')}>
      <p className="-mt-2 text-muted-foreground text-sm">
        {t('holdings.coming_up_sub')}
      </p>
      {changes.length === 0 ? (
        <p className="text-sm">{t('overview.no_more_changes')}</p>
      ) : (
        <ul className="divide-y">
          {changes.slice(0, SHOWN_CHANGES).map((change) => {
            const rises = change.kind === 'rise';
            const Icon = rises ? TrendingUp : TrendingDown;
            const options = {
              currency: change.purchase.product?.currency ?? currency,
            };
            const only = change.lines.length === 1 ? change.lines[0] : null;
            return (
              <li
                key={`${change.purchase.key}:${change.date}:${change.rateAfter}`}
                className="flex gap-3 py-3 first:pt-0 last:pb-0"
              >
                <span
                  aria-hidden
                  className={cn(
                    'mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full',
                    rises
                      ? 'bg-success/10 text-success'
                      : 'bg-warning/10 text-warning'
                  )}
                >
                  <Icon className="size-4" />
                </span>
                <div className="min-w-0 flex-1 text-sm">
                  <p className="font-semibold">
                    {t(rises ? 'overview.change_up' : 'overview.change_down', {
                      date: day(change.date),
                      rate: rate(change.rateAfter),
                    })}
                  </p>
                  {!rises && (
                    <p>
                      {t('holdings.last_day_chip', {
                        date: day(lastDayBefore(change.date)),
                        rate: rate(change.rateBefore),
                      })}
                    </p>
                  )}
                  {only && (
                    <p>
                      {t('overview.earned_change', {
                        after: money(only.change.tableReturnAfter, options),
                        before: money(only.change.tableReturnBefore, options),
                      })}
                    </p>
                  )}
                  <p className="text-muted-foreground">
                    {bankName(change.purchase.product)},{' '}
                    {t('units.bought_on', {
                      date: day(change.purchase.purchaseDate),
                    })}
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </FinancePanel>
  );
}
