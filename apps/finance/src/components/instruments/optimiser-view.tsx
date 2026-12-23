'use client';

import { useQueries } from '@tanstack/react-query';
import { todayIn } from '@tuturuuu/finance-core/instruments';
import { SlidersHorizontal } from '@tuturuuu/icons';
import { Alert, AlertDescription } from '@tuturuuu/ui/alert';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { FinancePanel } from '@tuturuuu/ui/finance/shared/finance-page';
import { LoadingRegion, Skeleton } from '@tuturuuu/ui/skeleton';
import {
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { readAmount } from './amount-text';
import { instrumentsUrl } from './api';
import { FactRow } from './fact-row';
import { type PlanChoices, PlanChoicesForm } from './plan-choices-form';
import type {
  InstrumentLotRow,
  InstrumentProduct,
  LotValuationItem,
  OptimiserResponse,
  ValuationResponse,
} from './types';
import { useInstrumentFormat } from './use-instrument-format';

interface OptimiserViewProps {
  /** What stands below the choices, beside the plan. */
  aside?: ReactNode;
  currency: string;
  lots: InstrumentLotRow[];
  products?: InstrumentProduct[];
  wsId: string;
}

const firstChoices = (): PlanChoices => ({
  alternativeRate: '5.0',
  cashAmount: '',
  cashDate: '',
  horizon: `${Number(todayIn().slice(0, 4)) + 1}-12-31`,
  rateOffset: '0',
  reinvest: false,
  rollDay: '184',
  rolloverLotId: '',
});

function planRequest(choices: PlanChoices, locale: string) {
  const { amount } = readAmount(choices.cashAmount, locale);
  return {
    alternative_rate: Number(choices.alternativeRate),
    horizon: choices.horizon,
    reinvest: choices.reinvest,
    ...(choices.reinvest && {
      rate_offset: Number(choices.rateOffset) || 0,
      roll_day: Math.round(Number(choices.rollDay) || 184),
    }),
    ...(amount !== null &&
      choices.cashDate && {
        cash_need: { amount, date: choices.cashDate },
      }),
    ...(choices.rolloverLotId && { rollover_lot_id: choices.rolloverLotId }),
  };
}

/** The best day to sell each certificate, and the choices behind it. */
export function OptimiserView({
  aside,
  currency,
  lots,
  products = [],
  wsId,
}: OptimiserViewProps) {
  const { day, locale, money, rate, t } = useInstrumentFormat();
  const [choices, setChoices] = useState(firstChoices);
  const [isEditing, setIsEditing] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<OptimiserResponse | null>(null);
  const held = lots.filter((l) => l.status === 'holding' && !l.is_redacted);

  const calculate = useCallback(
    async (next: PlanChoices) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(instrumentsUrl(wsId, 'optimise'), {
          body: JSON.stringify(planRequest(next, locale)),
          headers: { 'content-type': 'application/json' },
          method: 'POST',
        });
        const data = await res.json();
        if (!res.ok) {
          setError(data?.message ?? t('errors.action_failed'));
          return;
        }
        setResult(data as OptimiserResponse);
        setIsEditing(false);
      } catch {
        setError(t('errors.action_failed'));
      } finally {
        setLoading(false);
      }
    },
    [wsId, t, locale]
  );

  // The plan is worked out once on opening, then only when asked.
  const started = useRef(false);
  const hasHeld = held.length > 0;
  useEffect(() => {
    if (started.current || !hasHeld) return;
    started.current = true;
    void calculate(firstChoices());
  }, [calculate, hasHeld]);

  const planCurrency = result?.currency ?? currency;
  const cashAmount = readAmount(choices.cashAmount, locale).amount;
  const percent = (value: number) => rate(Math.round(value * 100));

  return (
    <div className="grid items-start gap-5 lg:grid-cols-5">
      <div className="min-w-0 space-y-5 lg:col-span-3">
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        {!result && loading && (
          <FinancePanel>
            <LoadingRegion srLabel={t('plan.loading')}>
              <Skeleton className="h-64 w-full" />
            </LoadingRegion>
          </FinancePanel>
        )}
        {result && (
          <PlanResult
            currency={currency}
            lots={lots}
            products={products}
            result={result}
            wsId={wsId}
          />
        )}
      </div>
      <div className="min-w-0 space-y-5 lg:col-span-2">
        <FinancePanel
          title={t('plan.choices_heading')}
          actions={
            !isEditing && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setIsEditing(true)}
              >
                <SlidersHorizontal />
                {t('plan.change')}
              </Button>
            )
          }
        >
          {isEditing ? (
            <PlanChoicesForm
              choices={choices}
              currency={planCurrency}
              isBusy={loading}
              lots={held}
              onChange={setChoices}
              onSubmit={() => void calculate(choices)}
              products={products}
            />
          ) : (
            <dl className="space-y-2">
              <FactRow label={t('plan.compare_on')}>
                {day(result?.horizon ?? choices.horizon)}
              </FactRow>
              <FactRow label={t('plan.elsewhere')}>
                {t('plan.per_year', {
                  rate: percent(
                    result?.alternativeRate ?? Number(choices.alternativeRate)
                  ),
                })}
              </FactRow>
              <FactRow label={t('plan.buy_again')}>
                {t(choices.reinvest ? 'plan.yes' : 'plan.no')}
              </FactRow>
              <FactRow label={t('plan.cash_needed')}>
                {cashAmount !== null && choices.cashDate
                  ? t('plan.cash_on', {
                      amount: money(cashAmount, {
                        currency: planCurrency,
                      }),
                      date: day(choices.cashDate),
                    })
                  : t('plan.not_set')}
              </FactRow>
            </dl>
          )}
        </FinancePanel>
        {aside}
      </div>
    </div>
  );
}

/** The figures of a sale on each planned day, priced like any other sale. */
function usePlannedSales(wsId: string, result: OptimiserResponse) {
  const dates = [
    ...new Set(
      result.lots.flatMap((lot) =>
        lot.bestSale ? [lot.bestSale.saleDate] : []
      )
    ),
  ];
  const answers = useQueries({
    queries: dates.map((on) => ({
      gcTime: 0,
      queryFn: async () => {
        const params = new URLSearchParams({ changes: '0', on });
        const res = await fetch(
          instrumentsUrl(wsId, `value?${params.toString()}`)
        );
        if (!res.ok) throw new Error('Planned sale failed');
        return (await res.json()) as ValuationResponse;
      },
      queryKey: ['instrument-planned-sale', wsId, on],
      refetchOnWindowFocus: false,
      retry: false,
    })),
  });
  return (
    lotId: string,
    saleDate: string
  ): LotValuationItem['breakdown'] | null =>
    answers[dates.indexOf(saleDate)]?.data?.lots.find(
      (item) => item.lotId === lotId
    )?.breakdown ?? null;
}

function PlanResult({
  currency,
  lots,
  products,
  result,
  wsId,
}: Required<Omit<OptimiserViewProps, 'aside'>> & {
  result: OptimiserResponse;
}) {
  const { bankName, certificates, day, money, rate, signedMoney, t } =
    useInstrumentFormat();
  const plannedSale = usePlannedSales(wsId, result);
  const totalOptions = { currency: result.currency ?? currency };
  const { cashNeed, rollover, totals } = result;
  const rows = [...result.lots].sort((a, b) =>
    (a.bestSale?.saleDate ?? '9').localeCompare(b.bestSale?.saleDate ?? '9')
  );
  const describe = (lotId: string) => {
    const lot = lots.find((item) => item.id === lotId);
    return {
      bank: lot
        ? `${bankName(products.find((p) => p.id === lot.product_id))}, ${t(
            'units.bought_on',
            { date: day(lot.purchase_date) }
          )}`
        : null,
      count: lot?.quantity ?? null,
    };
  };
  const rolloverOptions = {
    currency:
      result.lots.find((l) => l.lotId === rollover?.lotId)?.currency ??
      totalOptions.currency,
  };

  return (
    <>
      {result.hasHiddenConfidentialLots && (
        <Alert>
          <AlertDescription>
            {t('optimiser.incomplete_confidential')}
          </AlertDescription>
        </Alert>
      )}
      {result.hasMixedCurrencies && (
        <Alert>
          <AlertDescription>
            {t('stats.mixed_currencies_hint')}
          </AlertDescription>
        </Alert>
      )}

      <FinancePanel title={t('plan.dates_heading')}>
        <p className="text-muted-foreground text-sm">
          {t('plan.dates_sub', { date: day(result.horizon) })}
        </p>
        {totals && (
          <dl className="grid gap-4 sm:grid-cols-2">
            {[
              [
                t('plan.on_these_dates'),
                money(totals.bestTerminalValue, totalOptions),
              ],
              [
                t('plan.all_today'),
                money(totals.sellTodayTerminalValue, totalOptions),
              ],
            ].map(([label, value]) => (
              <div key={label} className="min-w-0">
                <dt className="font-semibold text-muted-foreground text-xs">
                  {label}
                </dt>
                <dd className="wrap-break-word font-extrabold text-xl tabular-nums tracking-tight">
                  {value}
                </dd>
              </div>
            ))}
          </dl>
        )}
        <ol className="divide-y border-t">
          {rows.map((row) => {
            const { bank, count } = describe(row.lotId);
            const options = {
              currency: row.currency ?? totalOptions.currency,
              hidden: row.isRedacted,
            };
            const sale = row.bestSale
              ? plannedSale(row.lotId, row.bestSale.saleDate)
              : null;
            const again = row.isRedacted ? null : row.bestWithReinvest;
            return (
              <li key={row.lotId} className="space-y-1 py-3 text-sm last:pb-0">
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <p className="font-bold">
                      {row.isRedacted
                        ? t('holdings.confidential_badge')
                        : row.bestSale
                          ? day(row.bestSale.saleDate, 'weekdayYear')
                          : t('plan.no_date')}
                    </p>
                    {count !== null && <p>{certificates(count)}</p>}
                  </div>
                  {sale && (
                    <div className="shrink-0 text-right tabular-nums">
                      <p className="font-bold">
                        {money(sale.proceeds, options)}
                      </p>
                      <p className="text-muted-foreground">
                        {t('plan.at_rate', { rate: rate(sale.rate) })}
                      </p>
                    </div>
                  )}
                </div>
                {bank && <p className="text-muted-foreground">{bank}</p>}
                {again && (
                  <p className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      {t('plan.if_bought_again', {
                        date: day(again.saleDate),
                      })}
                    </span>
                    <Badge variant="secondary">
                      {signedMoney(again.valueDelta, options)}
                    </Badge>
                  </p>
                )}
              </li>
            );
          })}
        </ol>
        <p className="text-muted-foreground text-xs">
          {t('plan.interest_note')} {t('overview.bank_decides')}
        </p>
      </FinancePanel>

      {cashNeed && (
        <FinancePanel title={t('optimiser.cash_need_heading')}>
          <p className="text-sm">
            {t('optimiser.shortfall', {
              amount: money(cashNeed.shortfall, {
                ...totalOptions,
                hidden: cashNeed.incompleteDueToConfidentialLots,
              }),
            })}
          </p>
          {cashNeed.options.length > 0 && (
            <ul className="divide-y border-t">
              {cashNeed.options.map((option) => {
                const { bank } = describe(option.lotId);
                return (
                  <li
                    key={option.lotId}
                    className="flex items-start justify-between gap-4 py-3 text-sm last:pb-0"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold">
                        {t('plan.sell_count', {
                          certificates: certificates(option.quantity),
                        })}
                      </p>
                      {bank && <p className="text-muted-foreground">{bank}</p>}
                    </div>
                    <p className="shrink-0 font-bold tabular-nums">
                      {money(option.proceeds, totalOptions)}
                    </p>
                  </li>
                );
              })}
            </ul>
          )}
        </FinancePanel>
      )}

      {result.rolloverError && (
        <Alert>
          <AlertDescription>
            {t('optimiser.rollover_unavailable')}
          </AlertDescription>
        </Alert>
      )}
      {rollover && (
        <FinancePanel title={t('optimiser.rollover_heading')}>
          <dl className="space-y-2">
            <FactRow
              label={t('plan.keep_until', {
                date: day(rollover.keep.saleDate),
              })}
            >
              {money(rollover.keep.value, rolloverOptions)}
            </FactRow>
            <FactRow
              label={t('plan.replace_until', {
                date: day(rollover.roll.saleDate),
              })}
            >
              {money(rollover.roll.value, rolloverOptions)}
            </FactRow>
            <FactRow label={t('plan.replace_gain')} strong>
              {signedMoney(rollover.gain, rolloverOptions)}
            </FactRow>
          </dl>
          <p className="text-muted-foreground text-sm">
            {t('optimiser.rollover_topup', {
              amount: money(rollover.topUp, rolloverOptions),
            })}{' '}
            {t('optimiser.rollover_face_value')}
          </p>
        </FinancePanel>
      )}
    </>
  );
}
