import { useDates } from './date-text';
import { Loading } from './loading';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleHelp, TrendingUp, TriangleAlert } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Progress } from '@tuturuuu/ui/progress';
import { useState } from 'react';
import {
  BUDGET_CURRENCIES, budgetAmount, budgetCurrency, budgetLimits, validBudget, type Budget, type BudgetCurrency,
} from '../../insights/budget';
import { api } from '../api';
import { useI18n } from '../i18n';
import { spentText, usd } from '../model-catalog-api';
import { projectId } from '../preferences';
import { Fact } from './icon-fact';
import { SettingsSection } from './settings-section';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';

const path = '/api/insights/budget';
const queryKey = ['budget', projectId] as const;

/** Dollars to the cent. A smaller amount keeps two figures, so it never reads as nothing. */
export const dollars = (amount: number, language: string) =>
  usd(amount >= 0.01 ? Math.round(amount * 100) / 100 : Number(amount.toPrecision(2)), language);

export function budgetMoney(amount: number, currency: BudgetCurrency, language: string) {
  return currency === 'USD' ? dollars(amount, language) : new Intl.NumberFormat(language, {
    style: 'currency', currency, currencyDisplay: 'code',
  }).format(amount);
}

/** This month against the limit: a bar, the amounts, and what the month is heading for. */
function BudgetSummary({ budget }: { budget: Budget }) {
  const { t, language } = useI18n();
  const dates = useDates();
  const { monthly, currency, quote } = budget;
  const limit = monthly === null ? null : budgetMoney(monthly, currency, language);
  const used = budgetAmount(budget.spent, budget);
  const money = (cost: number) => {
    const amount = budgetAmount(cost, budget);
    return amount === null ? dollars(cost, language) : budgetMoney(amount, currency, language);
  };
  const spend = (cost: number) => budget.unpriced && !budget.spent ? t('usage.unknownCost') : money(cost);
  const noPrice = t('insights.unpriced', { n: budget.unpriced })
    + (monthly !== null && budget.uncounted > 0 ? ` ${t('insights.limitCounts', { amount: money(budget.uncounted) })}` : '');
  const actual = spentText(t, spend(budget.spent), budget);
  const says = limit === null ? t('insights.spent', { actual }) : t('insights.spentOf', { actual, limit });
  return (
    <div className="min-w-0 space-y-2 wrap-anywhere">
      {monthly !== null && used !== null && <Progress className="h-1.5" value={100 * Math.min(1, used / monthly)} aria-label={t('insights.budget')} aria-valuetext={says} />}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <span className="text-sm tabular-nums">{says}</span>
        <Fact icon={TrendingUp} text={t('insights.heading', { projected: spend(budget.projection) })} tip={t('insights.headingTip')} />
        {budget.alert && <span role="alert" className="flex items-center gap-1.5 text-sm text-warning"><TriangleAlert aria-hidden="true" className="size-4 shrink-0" />{t('insights.budgetAlert')}</span>}
        {budget.unpriced > 0 && <Fact icon={CircleHelp} text={t('insights.noPrice', { n: budget.unpriced })} tip={noPrice} />}
        {budget.atLeast > 0 && <Fact icon={CircleHelp} text={t('insights.moreCost', { n: budget.atLeast })} tip={t('insights.moreCostTip', { n: budget.atLeast })} />}
      </div>
      {currency !== 'USD' && (quote ? (
        <p className="flex flex-wrap gap-x-2 text-muted-foreground text-xs">
          <span className={quote.stale ? 'text-warning' : undefined}>
            {t(quote.stale ? 'insights.rateStale' : 'insights.rateDate', {
              date: dates.full(quote.asOf, 'minutes'),
            })}
          </span>
          <a className="underline underline-offset-2" href="https://www.exchangerate-api.com" target="_blank" rel="noopener noreferrer">
            {t('insights.rateSource')}
          </a>
        </p>
      ) : <p role="status" className="text-muted-foreground text-xs">{t('insights.rateUnavailable')}</p>)}
    </div>
  );
}

export function BudgetSettings() {
  const { t, language, errorMessage } = useI18n();
  const client = useQueryClient();
  // Loopback remains reachable when the device has no internet connection.
  const query = useQuery({ queryKey, networkMode: 'always', queryFn: ({ signal }) => api<Budget>(path, { signal }) });
  const [draft, setDraft] = useState<{ amount: string; currency: BudgetCurrency }>();
  const save = useMutation({
    networkMode: 'always',
    mutationFn: (body: Pick<Budget, 'monthly' | 'currency'>) => api<Budget>(path, { method: 'PUT', body }),
    onSuccess: async (budget) => {
      await client.cancelQueries({ queryKey });
      client.setQueryData(queryKey, budget);
      setDraft(undefined);
      void client.invalidateQueries({ queryKey: ['insights'] });
    },
  });
  const budget = query.data;
  const currency = draft?.currency ?? budget?.currency ?? 'USD';
  const amount = draft?.amount ?? budget?.monthly?.toString() ?? '';
  const { step, max } = budgetLimits(currency);
  const invalid = !validBudget(Number(amount), currency);
  const changed = currency !== budget?.currency || Number(amount) !== budget?.monthly;
  return (
    <SettingsSection id="budget" title={t('insights.budget')}>
      {query.isPending && <Loading className="p-4 md:px-5" />}
      {query.error && <div className="flex flex-wrap items-center gap-2 p-4 text-sm md:px-5">
        <p role="alert">{errorMessage(query.error)}</p>
        <Button variant="outline" size="sm" onClick={() => void query.refetch()}>{t('app.retry')}</Button>
      </div>}
      {budget && <div className="p-4 md:px-5"><form className="space-y-3" onSubmit={(event) => {
        event.preventDefault();
        if (!invalid && changed && !save.isPending) save.mutate({ monthly: Number(amount), currency });
      }}>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex min-w-0 flex-[1_1_14rem] gap-2">
            <Select value={currency} disabled={save.isPending} onValueChange={(value) => {
              const next = budgetCurrency(value);
              if (next && next !== currency) {
                save.reset();
                setDraft({ currency: next, amount: next === budget.currency ? budget.monthly?.toString() ?? '' : '' });
              }
            }}>
              <SelectTrigger className="w-24 shrink-0" aria-label={t('insights.currency')}><SelectValue /></SelectTrigger>
              <SelectContent>{BUDGET_CURRENCIES.map((code) => <SelectItem key={code} value={code}>{code}</SelectItem>)}</SelectContent>
            </Select>
            <Input className="min-w-0 flex-1 tabular-nums" type="number" inputMode={step === 1 ? 'numeric' : 'decimal'}
              min={step} max={max} step={step} required disabled={save.isPending} value={amount}
              placeholder={t('insights.budgetPlaceholder', { amount: `${step === 1 ? '500000' : '25.00'} ${currency}` })}
              aria-label={t('insights.budget')} aria-invalid={Boolean(draft && amount && invalid)}
              onChange={(event) => { save.reset(); setDraft({ currency, amount: event.target.value }); }} />
          </div>
          <Button size="sm" type="submit" disabled={save.isPending || invalid || !changed}>{t('app.save')}</Button>
          {budget.monthly !== null && <Button size="sm" variant="ghost" type="button" disabled={save.isPending}
            onClick={() => save.mutate({ monthly: null, currency: 'USD' })}>{t('insights.clearBudget')}</Button>}
        </div>
        {draft && amount && invalid && <p role="alert" className="text-destructive text-sm">{t('insights.invalidBudget', {
          step: step.toLocaleString(language), max: max.toLocaleString(language),
        })}</p>}
        {currency !== 'USD' && budget.currency !== currency && <p className="text-muted-foreground text-xs">{t('insights.rateConsent')}</p>}
        {save.error && <p role="alert" className="text-destructive text-sm">{errorMessage(save.error)}</p>}
        {save.isSuccess && <p role="status" className="sr-only">{t('settings.saved')}</p>}
        <BudgetSummary budget={budget} />
      </form></div>}
    </SettingsSection>
  );
}
