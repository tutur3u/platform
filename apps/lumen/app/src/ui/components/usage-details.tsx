import { List } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import type { ReactNode } from 'react';
import type { Insights } from '../../insights/types';
import { knownCost } from '../../usage/charges';
import type { UsageDimension } from '../../usage/types';
import { useI18n } from '../i18n';
import { stepText, type Step } from '../lib/usage-period';
import { spentText } from '../model-catalog-api';
import { budgetMoney, dollars } from './budget-settings';
import { useDates } from './date-text';
import { More } from './setting-parts';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';
import { usageRows } from './usage-rows';
import type { useUsageNames } from './usage-names';

export const DIMENSIONS = ['models', 'providers', 'operations', 'datasets', 'lenses'] as const satisfies readonly UsageDimension[];

/** Every other figure of the chosen days, out of the way until somebody wants it. */
export function UsageDetails({ data, step, dimension, setDimension, names, open, openAll }: {
  data: Insights; step: Step; dimension: UsageDimension; setDimension: (value: UsageDimension) => void; names: ReturnType<typeof useUsageNames>;
  open: (name: string) => void; openAll: () => void;
}) {
  const { t, language } = useI18n();
  const dates = useDates();
  const { budget, diagnostics, usage: { total } } = data;
  const count = new Intl.NumberFormat(language);
  const number = (value: number | null | undefined) => value == null ? '—' : count.format(value);
  const wait = (ms: number | null) => ms === null ? '—' : t('insights.seconds', { n: (ms / 1000).toLocaleString(language, { maximumFractionDigits: 1 }) });
  const cost = ({ cost: value, low }: ReturnType<typeof knownCost>) => value === null ? '—' : spentText(t, dollars(value, language), { atLeast: Number(low) });
  const days = usageRows(data.dailyUsage, step);
  const now = new Date();
  const [monthStart, monthEnd] = [Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1), Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)];
  const facts: [string, ReactNode, string?][] = [
    [t('insights.inputTokens'), number(total.inputTokens ?? 0)],
    [t('insights.outputTokens'), number(total.outputTokens ?? 0)],
    [t('insights.where'), t('insights.localCloud', { local: number(data.localRequests), cloud: number(data.cloudRequests) })],
    [t('insights.callTime'), diagnostics.p50 === null ? '—' : t('insights.latency', { p50: wait(diagnostics.p50), p95: wait(diagnostics.p95) })],
    [t('insights.errorsLabel'), number(diagnostics.errors), t('insights.errorsTip')],
    [t('insights.retriesLabel'), number(diagnostics.retries), t('insights.retriesTip')],
    [t('insights.reusedLabel'), number(diagnostics.cacheHits), t('insights.reusedTip')],
    [t('insights.noPriceLabel'), number(total.unpriced), t('insights.noPriceTip')],
    ...(total.atLeast ? [[t('insights.moreCostLabel'), number(total.atLeast), t('insights.moreCostTip', { n: number(total.atLeast) })] as [string, string, string]] : []),
  ];
  return (
    <div data-slot="settings-card" className="rounded-xl border bg-card">
      <More label={t('insights.details')}>
        <dl className="grid gap-x-6 gap-y-3 p-4 text-sm sm:grid-cols-2 md:px-5 lg:grid-cols-4">
          {facts.map(([name, value, hint]) => <div key={name} className="min-w-0 wrap-anywhere">
            <dt className="text-muted-foreground text-xs">{name}</dt><dd className="tabular-nums">{value}</dd>
            {hint && <dd className="text-muted-foreground text-xs">{hint}</dd>}
          </div>)}
        </dl>
        <div className="space-y-2 p-4 md:px-5">
          <div className="flex flex-wrap items-center gap-2">
            <Select value={dimension} onValueChange={(value) => setDimension(value as UsageDimension)}>
              <SelectTrigger className="h-9 w-40" aria-label={t('insights.group')}><SelectValue /></SelectTrigger>
              <SelectContent>{DIMENSIONS.map((item) => <SelectItem key={item} value={item}>{t(`insights.${item}`)}</SelectItem>)}</SelectContent>
            </Select>
            <Button size="sm" variant="ghost" onClick={openAll}><List aria-hidden="true" />{t('insights.allRequests')}</Button>
          </div>
          <Table head={[t(`insights.${dimension}`), t('insights.requests'), t('insights.inputTokens'), t('insights.outputTokens'), t('insights.speed'), t('insights.cost')]} hints={{ 4: t('insights.speedHint') }}
            rows={data.usage[dimension].map((row) => ({
              key: row.name,
              name: <button type="button" className="rounded text-left text-info hover:underline" title={row.name} onClick={() => open(row.name)}>{names.name(dimension, row.name)}</button>,
              cells: [number(row.requests), number(row.inputTokens), number(row.outputTokens),
                row.speed == null ? '—' : row.speed.toLocaleString(language, { maximumFractionDigits: 1 }), cost(knownCost(row))],
            }))} />
        </div>
        <div className="space-y-2 p-4 md:px-5">
          <h4 className="font-medium text-sm">{t('insights.dailyRollups')}</h4>
          <Table scroll head={[t(`insights.step.${step}`), t('insights.requests'), t('insights.tokens'), t('insights.cost')]}
            rows={days.map((row) => ({ key: row.name, name: stepText(row.name, step, language), cells: [number(row.requests), number(row.tokens), cost({ cost: row.cost, low: Boolean(row.low) })] }))} />
        </div>
        <div className="space-y-1 p-4 text-muted-foreground text-sm md:px-5">
          <p>{t(budget.unpriced && !budget.spent ? 'insights.limitMonthUnknown' : 'insights.limitMonth', { from: dates.exact(monthStart, 'minutes'), to: dates.exact(monthEnd, 'minutes'), amount: spentText(t, money(budget.spent), budget) })}</p>
          {budget.unpriced > 0 && <p>{t('insights.unpricedMonth', { n: number(budget.unpriced) })}{budget.monthly !== null && budget.uncounted > 0 && ` ${t('insights.limitCounts', { amount: money(budget.uncounted) })}`}</p>}
          {budget.atLeast > 0 && <p>{t('insights.moreCostTip', { n: number(budget.atLeast) })}</p>}
          <p>{t(budget.enough ? 'insights.headingHow' : 'insights.headingLater')}</p>
        </div>
      </More>
    </div>
  );
  function money(usd: number) { return budget.currency === 'USD' || !budget.quote ? dollars(usd, language) : budgetMoney(usd * budget.quote.perUsd, budget.currency, language); }
}

function Table({ head, rows, hints = {}, scroll = false }: { head: string[]; rows: { key: string; name: ReactNode; cells: string[] }[]; hints?: Record<number, string>; scroll?: boolean }) {
  const { t } = useI18n();
  if (!rows.length) return <p className="text-muted-foreground text-sm">{t('insights.noEvents')}</p>;
  return (
    <div className={`overflow-x-auto ${scroll ? 'max-h-72 overflow-y-auto' : 'overflow-y-hidden'}`} tabIndex={scroll ? 0 : undefined}>
      <table className="w-full text-sm tabular-nums">
        <thead className="text-muted-foreground text-xs"><tr>{head.map((item, i) => <th key={item} scope="col" title={hints[i]} className={`whitespace-nowrap py-1.5 font-medium ${i ? 'pl-4 text-right' : 'text-left'}`}>{item}</th>)}</tr></thead>
        <tbody className="divide-y">{rows.map((row) => <tr key={row.key}>
          <th scope="row" className="min-w-36 py-1.5 text-left font-medium wrap-anywhere">{row.name}</th>
          {row.cells.map((cell, i) => <td key={head[i + 1]} className="whitespace-nowrap py-1.5 pl-4 text-right">{cell}</td>)}
        </tr>)}</tbody>
      </table>
    </div>
  );
}
