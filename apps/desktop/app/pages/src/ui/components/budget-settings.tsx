import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { useState } from 'react';
import { BUDGET_CURRENCIES, budgetCurrency, budgetLimits, validBudget, type Budget, type BudgetCurrency } from '../../insights/budget';
import type { Insights } from '../../insights/types';
import { api } from '../api';
import { useI18n } from '../i18n';
import { usd } from '../model-catalog-api';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';

/** Dollars to the cent. A smaller amount keeps two figures, so it never reads as nothing. */
export const dollars = (amount: number, language: string) =>
  usd(amount >= 0.01 ? Math.round(amount * 100) / 100 : Number(amount.toPrecision(2)), language);

export function budgetMoney(amount: number, currency: BudgetCurrency, language: string) {
  return currency === 'USD' ? dollars(amount, language) : new Intl.NumberFormat(language, {
    style: 'currency', currency, currencyDisplay: 'code',
  }).format(amount);
}

/** The same for a limit, without cents when there are none: "$20", not "$20.00". */
export function limitMoney(amount: number, currency: BudgetCurrency, language: string) {
  return new Intl.NumberFormat(language, {
    style: 'currency', currency, currencyDisplay: currency === 'USD' ? 'narrowSymbol' : 'code', minimumFractionDigits: Number.isInteger(amount) ? 0 : undefined,
  }).format(amount);
}

/** The monthly limit, written in place. `close` runs once it is saved, removed or left as it was. */
export function BudgetForm({ budget, close }: { budget: Budget; close: () => void }) {
  const { t, language, errorMessage } = useI18n();
  const client = useQueryClient();
  const [draft, setDraft] = useState({ amount: budget.monthly?.toString() ?? '', currency: budget.currency });
  const save = useMutation({
    networkMode: 'always',
    mutationFn: (body: Pick<Budget, 'monthly' | 'currency'>) => api<Budget>('/api/insights/budget', { method: 'PUT', body }),
    onSuccess: (saved) => {
      client.setQueriesData<Insights>({ queryKey: ['insights', 'overview'] }, (before) => before && { ...before, budget: saved });
      void client.invalidateQueries({ queryKey: ['insights'] });
      close();
    },
  });
  const { amount, currency } = draft;
  const change = (next: Partial<typeof draft>) => { save.reset(); setDraft({ ...draft, ...next }); };
  const { step, max } = budgetLimits(currency);
  const invalid = !validBudget(Number(amount), currency);
  const changed = currency !== budget.currency || Number(amount) !== budget.monthly;
  return (
    <form data-own-escape="" className="w-full space-y-2"
      onKeyDown={(event) => {
        // The settings window marks this key as handled before it comes here. A key in the open list of currencies is not from this form.
        if (event.key === 'Escape' && event.currentTarget.contains(event.target as Node)) { event.preventDefault(); close(); }
      }}
      onSubmit={(event) => {
        event.preventDefault();
        if (!invalid && changed && !save.isPending) save.mutate({ monthly: Number(amount), currency });
      }}>
      <div className="flex flex-wrap items-center gap-2">
        <Select value={currency} disabled={save.isPending} onValueChange={(value) => {
          const next = budgetCurrency(value) as BudgetCurrency | undefined;
          if (next && next !== currency) change({ currency: next, amount: next === budget.currency ? budget.monthly?.toString() ?? '' : '' });
        }}>
          <SelectTrigger className="h-9 w-24 shrink-0" aria-label={t('insights.currency')}><SelectValue /></SelectTrigger>
          <SelectContent>{BUDGET_CURRENCIES.map((code) => <SelectItem key={code} value={code}>{code}</SelectItem>)}</SelectContent>
        </Select>
        <Input autoFocus className="h-9 w-40 tabular-nums" type="number" inputMode={step === 1 ? 'numeric' : 'decimal'}
          min={step} max={max} step={step} required disabled={save.isPending} value={amount}
          placeholder={t('insights.budgetPlaceholder', { amount: step === 1 ? '500000' : '25.00' })}
          aria-label={t('insights.budget')} aria-invalid={Boolean(amount && invalid)}
          onChange={(event) => change({ amount: event.target.value })} />
        <Button size="sm" type="submit" disabled={save.isPending || invalid || !changed}>{t('app.save')}</Button>
        <Button size="sm" variant="ghost" type="button" onClick={close}>{t('app.cancel')}</Button>
        {budget.monthly !== null && <Button size="sm" variant="ghost" type="button" disabled={save.isPending}
          onClick={() => save.mutate({ monthly: null, currency: 'USD' })}>{t('insights.clearBudget')}</Button>}
      </div>
      {amount && invalid && <p role="alert" className="text-destructive text-sm">{t('insights.invalidBudget', {
        step: step.toLocaleString(language), max: max.toLocaleString(language),
      })}</p>}
      {currency !== 'USD' && budget.currency !== currency && <p className="text-muted-foreground text-xs">{t('insights.rateConsent')}</p>}
      {save.error && <p role="alert" className="text-destructive text-sm">{errorMessage(save.error)}</p>}
    </form>
  );
}
