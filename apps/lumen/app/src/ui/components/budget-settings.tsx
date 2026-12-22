import { Loading } from './loading';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { useState } from 'react';
import {
  BUDGET_CURRENCIES, budgetAmount, budgetCurrency, budgetLimits, validBudget, type Budget, type BudgetCurrency,
} from '../../insights/budget';
import { api } from '../api';
import { useI18n } from '../i18n';
import { usd } from '../model-catalog-api';
import { projectId } from '../preferences';
import { SettingsSection } from './settings-section';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';

const path = '/api/insights/budget';
const queryKey = ['budget', projectId] as const;

export function budgetMoney(amount: number, currency: BudgetCurrency, language: string) {
  return currency === 'USD' ? usd(amount, language) : new Intl.NumberFormat(language, {
    style: 'currency', currency, currencyDisplay: 'code',
  }).format(amount);
}

export function BudgetSummary({ budget }: { budget: Budget }) {
  const { t, language } = useI18n();
  const { monthly, currency, quote } = budget;
  const spend = (dollars: number) => {
    if (budget.unpriced && !budget.spent) return t('usage.unknownCost');
    const amount = budgetAmount(dollars, budget);
    return amount === null ? usd(dollars, language) : budgetMoney(amount, currency, language);
  };
  return (
    <div className="min-w-0 space-y-1 text-muted-foreground text-xs [overflow-wrap:anywhere]">
      <p role={budget.alert ? 'alert' : undefined} className={budget.alert ? 'text-warning text-sm' : 'text-sm'}>
        {t('insights.projection', {
          actual: spend(budget.spent), projected: spend(budget.projection),
          limit: monthly === null ? t('insights.noBudget') : budgetMoney(monthly, currency, language),
        })}
        {budget.alert && <strong> · {t('insights.budgetAlert')}</strong>}
      </p>
      {budget.unpriced > 0 && <p>{t('insights.unpriced', { n: budget.unpriced })}</p>}
      {currency !== 'USD' && (quote ? (
        <p className="flex flex-wrap gap-x-1">
          <span className={quote.stale ? 'text-warning' : undefined}>
            {t(quote.stale ? 'insights.rateStale' : 'insights.rateDate', {
              date: new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' }).format(quote.asOf),
            })}
          </span>
          <a className="underline underline-offset-2" href="https://www.exchangerate-api.com" target="_blank" rel="noopener noreferrer">
            {t('insights.rateSource')}
          </a>
        </p>
      ) : <p role="status">{t('insights.rateUnavailable')}</p>)}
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
      {query.isPending && <Loading className="p-3" />}
      {query.error && <div className="flex flex-wrap items-center gap-2 p-3 text-sm">
        <p role="alert">{errorMessage(query.error)}</p>
        <Button variant="outline" size="sm" onClick={() => void query.refetch()}>{t('app.retry')}</Button>
      </div>}
      {budget && <form className="space-y-3 p-3" onSubmit={(event) => {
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
              placeholder={`${language === 'vi' ? 'Ví dụ' : 'e.g.'} ${step === 1 ? '500000' : '25.00'} ${currency}`}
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
      </form>}
    </SettingsSection>
  );
}
