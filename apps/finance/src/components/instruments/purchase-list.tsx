'use client';

import { ChevronRight } from '@tuturuuu/icons';
import { Badge } from '@tuturuuu/ui/badge';
import { cn } from '@tuturuuu/utils/format';
import type { ReactNode } from 'react';
import type { FiguresState } from './overview-totals';
import type { Purchase, PurchaseLine } from './purchases';
import { RateTimeline } from './rate-timeline';
import type { InstrumentRateTable } from './types';
import { useInstrumentFormat } from './use-instrument-format';

interface PurchaseListProps {
  asOf: string;
  currency: string;
  figures: FiguresState;
  onOpenLot: (lotId: string) => void;
  purchases: Purchase[];
  rateTables: InstrumentRateTable[];
  selectedLotId: string | null;
}

export function PurchaseList({ purchases, ...shared }: PurchaseListProps) {
  return (
    <ul className="divide-y">
      {purchases.map((purchase) => (
        <PurchaseItem key={purchase.key} purchase={purchase} {...shared} />
      ))}
    </ul>
  );
}

/** Lines in one tier of one table share a timeline; others need their own. */
function sharesTimeline(lines: PurchaseLine[]) {
  const [first] = lines;
  return lines.every(
    ({ lot }) =>
      lot.rate_table_id === first?.lot.rate_table_id &&
      lot.tier_index === first?.lot.tier_index
  );
}

/** What one certificate cost. No price of its own means the face value. */
const priceOf = (lot: PurchaseLine['lot']) =>
  lot.price_per_certificate ?? lot.face_value;

function PurchaseItem({
  asOf,
  currency,
  figures,
  onOpenLot,
  purchase,
  rateTables,
  selectedLotId,
}: Omit<PurchaseListProps, 'purchases'> & { purchase: Purchase }) {
  const { bankName, certificates, day, money, rate, t } = useInstrumentFormat();
  const { lines, product } = purchase;
  const only = lines.length === 1 ? lines[0]! : null;
  const oneTimeline = sharesTimeline(lines);
  const prices = new Set(lines.map(({ lot }) => priceOf(lot)));
  const count = lines.reduce(
    (sum, { lot }) => sum + (lot.quantity ?? Number.NaN),
    0
  );

  const timeline = ({ lot, valuation }: PurchaseLine) => {
    const table = rateTables.find((item) => item.id === lot.rate_table_id);
    if (!table || lot.is_redacted) return null;
    return (
      <div className="mt-3">
        <RateTimeline asOf={asOf} lot={lot} table={table} />
        {valuation?.breakdown && (
          <p className="mt-1.5 text-muted-foreground text-xs">
            {t('overview.rate_now', {
              days: valuation.breakdown.daysHeld,
              rate: rate(valuation.breakdown.rate),
            })}
          </p>
        )}
      </div>
    );
  };

  const heading = (
    <span className="min-w-0 flex-1">
      <span className="block font-bold">{bankName(product)}</span>
      {product?.product_name && (
        <span className="block text-muted-foreground text-sm">
          {product.product_name}
        </span>
      )}
      <span className="block text-muted-foreground text-sm">
        {Number.isFinite(count) &&
          `${
            only
              ? certificates(count)
              : t('overview.certificates_in_lines', {
                  certificates: certificates(count),
                  lines: lines.length,
                })
          }, `}
        {t('units.bought_on', { date: day(purchase.purchaseDate) })}
      </span>
    </span>
  );

  if (only) {
    return (
      <li className="px-4 py-5 sm:px-5">
        <div className="-mx-3 -mt-2.5">
          <OpenButton
            lotId={only.lot.id}
            onOpenLot={onOpenLot}
            selected={selectedLotId === only.lot.id}
            className="items-start"
          >
            {heading}
            <LineAmounts currency={currency} figures={figures} line={only} />
          </OpenButton>
        </div>
        {timeline(only)}
      </li>
    );
  }

  return (
    <li className="px-4 py-5 sm:px-5">
      <div className="flex">{heading}</div>
      {oneTimeline && timeline(lines[0]!)}
      <ul className="-mx-3 mt-3 space-y-0.5">
        {lines.map((line) => (
          <li key={line.lot.id}>
            <OpenButton
              lotId={line.lot.id}
              onOpenLot={onOpenLot}
              selected={selectedLotId === line.lot.id}
              className="items-center"
            >
              <span className="min-w-0 flex-1 text-sm">
                <span className="block font-semibold">
                  {line.lot.quantity === null
                    ? t('holdings.confidential_badge')
                    : certificates(line.lot.quantity)}
                </span>
                {prices.size > 1 && (
                  <span className="block text-muted-foreground">
                    {t('overview.price_of_each', {
                      amount: money(priceOf(line.lot), {
                        currency: product?.currency ?? currency,
                        hidden: line.lot.is_redacted,
                      }),
                    })}
                  </span>
                )}
                {line.lot.bank_reference && (
                  <span className="wrap-break-word block text-muted-foreground">
                    {line.lot.bank_reference}
                  </span>
                )}
              </span>
              <LineAmounts currency={currency} figures={figures} line={line} />
            </OpenButton>
            {!oneTimeline && <div className="px-3 pb-3">{timeline(line)}</div>}
          </li>
        ))}
      </ul>
    </li>
  );
}

function OpenButton({
  children,
  className,
  lotId,
  onOpenLot,
  selected,
}: {
  children: ReactNode;
  className: string;
  lotId: string;
  onOpenLot: (lotId: string) => void;
  selected: boolean;
}) {
  return (
    <button
      type="button"
      aria-current={selected || undefined}
      data-lot-id={lotId}
      onClick={() => onOpenLot(lotId)}
      className={cn(
        'flex w-full gap-3 rounded-lg px-3 py-2.5 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        selected && 'bg-accent',
        className
      )}
    >
      {children}
      <ChevronRight
        aria-hidden
        className="mt-1 size-4 shrink-0 text-muted-foreground"
      />
    </button>
  );
}

function LineAmounts({
  currency,
  figures,
  line: { lot, valuation },
}: {
  currency: string;
  figures: FiguresState;
  line: PurchaseLine;
}) {
  const { money, signedMoney, t } = useInstrumentFormat();
  if (figures === 'loading') return null;
  const options = {
    currency: valuation?.currency ?? currency,
    hidden: lot.is_redacted,
  };
  const note =
    figures === 'failed'
      ? t('states.not_loaded')
      : !valuation?.breakdown && !lot.is_redacted
        ? t('states.no_rate_today')
        : null;
  return (
    <span className="shrink-0 text-right text-sm tabular-nums">
      {note ? (
        <span className="text-muted-foreground">{note}</span>
      ) : (
        <>
          <span className="block font-bold text-base">
            {money(valuation?.breakdown?.proceeds, options)}
          </span>
          {lot.is_redacted ? (
            <Badge variant="secondary">
              {t('holdings.confidential_badge')}
            </Badge>
          ) : (
            <span className="block font-medium text-success">
              {signedMoney(valuation?.breakdown?.tableReturn, options)}
            </span>
          )}
        </>
      )}
    </span>
  );
}
