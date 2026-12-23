'use client';

import { ArrowRight, Clock, TrendingDown } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Card } from '@tuturuuu/ui/card';
import { cn } from '@tuturuuu/utils/format';
import { FactRow } from './fact-row';
import { lastDayBefore, needsYear, type PurchaseChange } from './purchases';
import { useInstrumentFormat } from './use-instrument-format';

const SHOWN_LINES = 3;

/** The one change to know about now, in the words a bank customer uses. */
export function NextChangeCard({
  asOf,
  best,
  change,
  className,
  currency,
  onOpenLot,
}: {
  asOf: string;
  /** A later and higher rate of the same certificates, when there is one. */
  best: PurchaseChange | null;
  change: PurchaseChange;
  className?: string;
  currency: string;
  onOpenLot: (lotId: string) => void;
}) {
  const { bankName, certificates, day, money, rate, t } = useInstrumentFormat();
  const isDrop = change.kind === 'drop';
  const lastDay = lastDayBefore(change.date);
  const weekday = (date: string) =>
    day(date, needsYear(date, asOf) ? 'weekdayYear' : 'weekday');
  const { lines, purchase } = change;
  const options = { currency: purchase.product?.currency ?? currency };

  return (
    <Card className={cn('overflow-hidden', className)}>
      <div
        className={cn(
          'flex h-full flex-col gap-3 p-5 lg:p-6',
          isDrop ? 'bg-warning/10' : 'bg-info/10'
        )}
      >
        <div
          className={cn(
            'flex items-center gap-2 font-semibold text-sm',
            isDrop ? 'text-warning' : 'text-info'
          )}
        >
          {isDrop ? (
            <TrendingDown className="size-4" />
          ) : (
            <Clock className="size-4" />
          )}
          {t(isDrop ? 'next.drop_label' : 'next.label')}
        </div>
        <div className="space-y-1">
          <h2 className="text-balance font-extrabold text-xl tracking-tight">
            {isDrop
              ? t('holdings.last_day_chip', {
                  date: weekday(lastDay),
                  rate: rate(change.rateBefore),
                })
              : t('holdings.rate_rises_chip', {
                  date: weekday(change.date),
                  rate: rate(change.rateAfter),
                })}
          </h2>
          <p className="text-pretty text-sm">
            {t(isDrop ? 'next.drop_detail' : 'next.rise_detail', {
              after: rate(change.rateAfter),
              before: rate(change.rateBefore),
            })}
          </p>
        </div>
        <div
          className={cn(
            'space-y-3 border-t pt-3',
            isDrop ? 'border-warning/20' : 'border-info/20'
          )}
        >
          {lines.slice(0, SHOWN_LINES).map(({ change: figures, lot }) => (
            <div key={lot.id} className="space-y-1.5">
              {lines.length > 1 && (
                <h3 className="font-semibold text-sm">
                  {certificates(lot.quantity ?? 0)}
                  {lot.bank_reference ? `, ${lot.bank_reference}` : ''}
                </h3>
              )}
              <dl className="space-y-1.5">
                <FactRow
                  label={t('next.earned_on', { date: day(lastDay, 'short') })}
                  strong={isDrop}
                >
                  {money(figures.tableReturnBefore, options)}
                </FactRow>
                <FactRow
                  label={t('next.earned_on', {
                    date: day(change.date, 'short'),
                  })}
                  strong={!isDrop}
                >
                  {money(figures.tableReturnAfter, options)}
                </FactRow>
              </dl>
            </div>
          ))}
          {lines.length > SHOWN_LINES && (
            <p className="text-muted-foreground text-sm">
              {t('next.more_lines', { count: lines.length - SHOWN_LINES })}
            </p>
          )}
          {best && (
            <p className="font-medium text-sm">
              {t('next.highest_rate', {
                date: day(best.date),
                rate: rate(best.rateAfter),
              })}
            </p>
          )}
        </div>
        <Button
          variant="link"
          className="-ml-3 h-auto self-start whitespace-normal text-left"
          onClick={() => onOpenLot(lines[0]!.lot.id)}
        >
          {bankName(purchase.product)},{' '}
          {t('units.bought_on', { date: day(purchase.purchaseDate) })}
          <ArrowRight />
        </Button>
        <p className="text-muted-foreground text-xs">
          {t('overview.bank_decides')}
        </p>
      </div>
    </Card>
  );
}
