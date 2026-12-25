import { CircleHelp, TriangleAlert } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Progress } from '@tuturuuu/ui/progress';
import { cn } from '@tuturuuu/utils/format';
import { useEffect, useRef, useState } from 'react';
import { budgetAmount } from '../../insights/budget';
import type { Insights } from '../../insights/types';
import { knownCost } from '../../usage/charges';
import { useI18n } from '../i18n';
import type { Period } from '../lib/usage-period';
import { spentText } from '../model-catalog-api';
import { ScopeRow } from './ai-scope';
import { BudgetForm, budgetMoney, dollars, limitMoney } from './budget-settings';
import { useDates } from './date-text';
import { Fact } from './icon-fact';
import { usePeriodText } from './period-picker';

/** What the chosen days cost, how the month stands against its limit, and what needs a look. */
export function UsageSummary({ data, period, editing, openRequests, openLogs }: {
  data: Insights; period: Period; editing: boolean; openRequests: () => void; openLogs: () => void;
}) {
  const { t, language } = useI18n();
  const periodText = usePeriodText();
  const [edit, setEdit] = useState(editing);
  const button = useRef<HTMLButtonElement>(null);
  const back = useRef(false);
  useEffect(() => { if (!edit && back.current) button.current?.focus(); back.current = edit; }, [edit]);
  const { budget, usage: { total }, diagnostics } = data;
  const count = new Intl.NumberFormat(language);
  const money = (cost: number) => {
    const amount = budgetAmount(cost, budget);
    return amount === null ? dollars(cost, language) : budgetMoney(amount, budget.currency, language);
  };
  const known = knownCost(total).cost;
  const cost = known === null && total.requests ? t('usage.unknownCost') : spentText(t, money(known ?? 0), total);
  const spent = budget.unpriced && !budget.spent ? t('usage.unknownCost') : spentText(t, money(budget.spent), budget);
  const limit = budget.monthly === null ? null : limitMoney(budget.monthly, budget.currency, language);
  // The month is written once, as the person's own. The limit counts it in UTC, so its first hours can differ: Details says
  // so, and here both stand only where it matters, near the limit or while the two are not in the same month.
  const same = new Date(period.first).getMonth() === new Date().getUTCMonth();
  const once = period.id === 'month' && (cost === spent || (same && !budget.alert && known !== null));
  const shown = once ? known ?? 0 : budget.spent;
  const actual = once ? cost : spent;
  const month = limit === null ? t('insights.spent', { actual }) : t('insights.spentOf', { actual, limit });
  const used = budgetAmount(shown, budget);
  const counted = budgetAmount(budget.spent + budget.uncounted, budget);
  const reached = budget.monthly !== null && counted !== null && counted >= budget.monthly;
  const tokens = total.totalTokens ?? (total.inputTokens === null && total.outputTokens === null ? null : (total.inputTokens ?? 0) + (total.outputTokens ?? 0));
  const requests = t(total.requests === 1 ? 'insights.oneRequest' : 'insights.nRequests', { n: count.format(total.requests) });
  // What the chosen days leave out is said for the month instead.
  const unpriced = total.unpriced || budget.unpriced;
  const more = total.atLeast || budget.atLeast;
  const limitCounts = budget.monthly !== null && budget.uncounted > 0 ? ` ${t('insights.limitCounts', { amount: money(budget.uncounted) })}` : '';
  return (
    <section id="budget" aria-label={t('insights.summary')} className="flex flex-wrap items-start justify-between gap-x-12 gap-y-3">
      <div className="min-w-0 grow basis-80 wrap-anywhere sm:max-w-2xl">
        <p className="text-muted-foreground text-sm">{t('insights.cost')} · {periodText(period)}</p>
        <p className="flex flex-wrap items-baseline gap-x-2">
          <strong className="font-semibold text-3xl tracking-tight">{cost}</strong>
          {once && limit && <span className="text-muted-foreground">{t('insights.ofLimit', { limit })}</span>}
          {budget.currency !== 'USD' && budget.quote && known !== null && <span className="text-muted-foreground text-sm tabular-nums">{dollars(known, language)}</span>}
        </p>
        {budget.monthly !== null && used !== null && <Progress className={cn('mt-2 h-1.5', budget.alert && '[&>*]:bg-warning')} value={100 * Math.min(1, used / budget.monthly)}
          aria-label={t('insights.budget')} aria-valuetext={month} />}
        <div className="mt-1 flex min-h-9 flex-wrap items-center gap-x-3 text-sm">
          {edit ? <div className="w-full space-y-2">
            <BudgetForm key={`${budget.monthly} ${budget.currency}`} budget={budget} close={() => setEdit(false)} />
            <ScopeRow group="budget" />
          </div> : <>
            {!once && <span className="tabular-nums">{month}</span>}
            {budget.enough && !(budget.unpriced && !budget.spent) && <span className="text-muted-foreground tabular-nums" title={t('insights.headingTip')}>{t('insights.heading', { projected: money(budget.projection - budget.spent + shown) })}</span>}
            {budget.alert && <span role="alert" className="flex items-center gap-1.5 text-warning"><TriangleAlert aria-hidden="true" className="size-4 shrink-0" />{t(reached ? 'insights.budgetReached' : 'insights.budgetAlert')}</span>}
            <Button ref={button} type="button" size="sm" variant="ghost" className="-ml-2 h-8 px-2 text-info" onClick={() => setEdit(true)}>{t(limit ? 'insights.edit' : 'insights.setBudget')}</Button>
          </>}
        </div>
        <Rate data={data} />
      </div>
      <div className="space-y-0.5 text-sm tabular-nums sm:pt-5 sm:text-right">
        <p>{total.requests ? <button type="button" className="rounded text-info hover:underline" title={t('insights.usageEvents')} onClick={openRequests}>{requests}</button> : requests}</p>
        {tokens !== null && <p className="text-muted-foreground">{t('usage.tokens', { n: count.format(tokens) })}</p>}
        {(diagnostics.errors > 0 || unpriced > 0 || more > 0) && <div className="-mx-0.5 flex flex-wrap items-center gap-x-2 sm:justify-end">
          {diagnostics.errors > 0 && <button type="button" className="fact hover:underline" data-tone="warning" title={t('insights.errorsTip')} onClick={openLogs}>
            <TriangleAlert aria-hidden="true" className="size-3.5 shrink-0" />{t('insights.errors', { n: count.format(diagnostics.errors) })}</button>}
          {unpriced > 0 && <Fact icon={CircleHelp} text={t('insights.noPrice', { n: count.format(unpriced) })} tip={t('insights.unpriced', { n: count.format(unpriced) }) + limitCounts} />}
          {more > 0 && <Fact icon={CircleHelp} text={t('insights.moreCost', { n: count.format(more) })} tip={t('insights.moreCostTip', { n: count.format(more) })} />}
        </div>}
      </div>
    </section>
  );
}

/** Where the exchange rate of a limit in another currency comes from, and how old it is. */
function Rate({ data: { budget: { currency, quote } } }: { data: Insights }) {
  const { t } = useI18n();
  const dates = useDates();
  if (currency === 'USD') return null;
  if (!quote) return <p role="status" className="text-warning text-xs">{t('insights.rateUnavailable')}</p>;
  return (
    <p className="flex flex-wrap gap-x-2 text-muted-foreground text-xs">
      <span className={quote.stale ? 'text-warning' : undefined}>{t(quote.stale ? 'insights.rateStale' : 'insights.rateDate', { date: dates.full(quote.asOf, 'minutes') })}</span>
      <a className="underline underline-offset-2" href="https://www.exchangerate-api.com" target="_blank" rel="noopener noreferrer">{t('insights.rateSource')}</a>
    </p>
  );
}
