import { Loading } from './loading';
import { Button } from '@tuturuuu/ui/button';
import { Switch } from '@tuturuuu/ui/switch';
import { lazy, Suspense, useState } from 'react';
import { budgetAmount } from '../../insights/budget';
import type { Insights } from '../../insights/types';
import type { UsageDimension, UsageGroup } from '../../usage/types';
import { useI18n } from '../i18n';
import { usd } from '../model-catalog-api';
import { budgetMoney } from './budget-settings';
import type { UsageEventFilter } from './usage-events';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';

export const InsightChart = lazy(() => import('./insight-charts'));
const PERIODS = ['day', 'week', 'month'] as const;
type Period = (typeof PERIODS)[number];
const METRICS = ['requests', 'tokens', 'cost'] as const;
type Metric = (typeof METRICS)[number];

function bucket(name: string, period: Period) {
  if (period === 'day') return name;
  if (period === 'month') return name.slice(0, 7);
  const date = new Date(`${name}T00:00:00Z`);
  const offset = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - offset);
  return date.toISOString().slice(0, 10);
}

function grouped(rows: UsageGroup[], period: Period) {
  const groups = new Map<string, { name: string; requests: number; tokens: number | null; cost: number | null }>();
  for (const row of rows) {
    const name = bucket(row.name, period);
    const before = groups.get(name);
    groups.set(name, {
      name, requests: (before?.requests ?? 0) + row.requests,
      tokens: row.totalTokens === null && before?.tokens == null ? null : (before?.tokens ?? 0) + (row.totalTokens ?? 0),
      cost: row.costUsd === null && before?.cost == null ? null : (before?.cost ?? 0) + (row.costUsd ?? 0),
    });
  }
  return [...groups.values()];
}

export function InsightsUsage({ data, start, end, drill }: {
  data: Insights; start: number; end: number; drill: (filter: UsageEventFilter) => void;
}) {
  const { t, language } = useI18n();
  const [period, setPeriod] = useState<Period>('day');
  const [metric, setMetric] = useState<Metric>('requests');
  const [rollups, setRollups] = useState(false);
  const [dimension, setDimension] = useState<UsageDimension>('models');
  const count = new Intl.NumberFormat(language);
  const table = data.usage[dimension];
  const total = data.usage.total.costUsd;
  const converted = total === null || data.budget.currency === 'USD' ? null : budgetAmount(total, data.budget);
  const rows = grouped(rollups ? data.dailyUsage : data.usage.days, period);
  const label = (name: string) => dimension === 'datasets' ? data.datasets.find((item) => item.id === name)?.name ?? name : name;
  function showPeriod(name: string) {
    const first = new Date(`${name.length === 7 ? name + '-01' : name}T00:00:00`);
    const last = new Date(first);
    if (period === 'month') last.setMonth(last.getMonth() + 1);
    else last.setDate(last.getDate() + (period === 'week' ? 7 : 1));
    drill({ start: Math.max(+first, start), end: Math.min(+last - 1, end), label: name });
  }
  const models = data.usage.models.slice(0, 8).map((row) => ({ name: row.name, value: row.costUsd }));
  return (
    <section className="space-y-3">
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {[
          [t('insights.requests'), count.format(data.usage.total.requests)],
          [t('insights.inputTokens'), count.format(data.usage.total.inputTokens ?? 0)],
          [t('insights.outputTokens'), count.format(data.usage.total.outputTokens ?? 0)],
        ].map(([key, value]) => <div key={key} className="rounded-xl border bg-card p-3">
          <p className="text-muted-foreground text-xs">{key}</p><p className="font-semibold text-xl tabular-nums">{value}</p>
        </div>)}
        <div className="min-w-0 rounded-xl border bg-card p-3 [overflow-wrap:anywhere]">
          <p className="text-muted-foreground text-xs">{t('insights.cost')}</p>
          <p className="font-semibold text-xl tabular-nums">{total === null ? t('usage.unknownCost') : usd(total, language)}</p>
          {converted !== null && <p className="text-muted-foreground text-sm tabular-nums">≈ {budgetMoney(converted, data.budget.currency, language)}</p>}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3 text-muted-foreground text-sm">
        <span>{t('insights.localCloud', { local: data.localRequests, cloud: data.cloudRequests })}</span>
        <span>{t('insights.latency', { p50: data.diagnostics.p50 ?? '—', p95: data.diagnostics.p95 ?? '—' })}</span>
        <span>{t('insights.events', { errors: data.diagnostics.errors, retries: data.diagnostics.retries, hits: data.diagnostics.cacheHits })}</span>
        <label className="ml-auto flex items-center gap-2">
          <Switch checked={rollups} onCheckedChange={setRollups} />{t('insights.dailyRollups')}
        </label>
        <Select value={metric} onValueChange={(value) => setMetric(value as Metric)}>
          <SelectTrigger className="w-36" aria-label={t('insights.metric')}><SelectValue /></SelectTrigger>
          <SelectContent>{METRICS.map((item) => <SelectItem key={item} value={item}>{t(`insights.metric.${item}`)}</SelectItem>)}</SelectContent>
        </Select>
        <div>
          <Select value={period} onValueChange={(value) => setPeriod(value as Period)}>
            <SelectTrigger className="w-32" aria-label={t('insights.period')}><SelectValue /></SelectTrigger>
            <SelectContent>{PERIODS.map((item) => <SelectItem key={item} value={item}>{t(`insights.${item}`)}</SelectItem>)}</SelectContent>
          </Select>
        </div>
      </div>
      <Suspense fallback={<Loading />}>
        <div className="grid gap-2 lg:grid-cols-2">
          <InsightChart rows={rows.map((row) => ({ name: row.name, value: row[metric] }))}
            title={t(metric === 'cost' ? 'insights.costTime' : metric === 'tokens' ? 'insights.tokensTime' : 'insights.requestsTime')}
            kind="line" format={metric === 'cost' ? (value) => usd(value, language) : (value) => count.format(value)}
            select={rollups ? undefined : showPeriod} />
          <InsightChart rows={models} title={t('insights.costModel')} kind="bar" format={(value) => usd(value, language)} select={(name) => drill({ start, end, dimension: 'models', name, label: name })} />
        </div>
      </Suspense>
      <div className="flex flex-wrap items-center gap-2">
        <Select value={dimension} onValueChange={(value) => setDimension(value as UsageDimension)}>
          <SelectTrigger className="w-40" aria-label={t('insights.group')}><SelectValue /></SelectTrigger>
          <SelectContent>{(['models', 'providers', 'operations', 'datasets', 'lenses'] as const).map((item) => <SelectItem key={item} value={item}>{t(`insights.${item}`)}</SelectItem>)}</SelectContent>
        </Select>
        <Button size="sm" variant="outline" onClick={() => drill({ start, end })}>{t('insights.usageEvents')}</Button>
      </div>
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full min-w-96 text-left text-sm">
          <thead className="bg-muted text-xs"><tr>{[t(`insights.${dimension}`), t('insights.requests'), t('insights.inputTokens'), t('insights.outputTokens'), t('insights.cost')].map((item) => <th className="p-2" key={item}>{item}</th>)}</tr></thead>
          <tbody className="divide-y">{table.map((row) => (
            <tr key={row.name}><th className="break-words p-2 font-medium" scope="row">
              <button type="button" className="text-left text-info underline underline-offset-2" onClick={() => drill({
                start, end, dimension, name: row.name, label: label(row.name),
              })}>{label(row.name)}</button>
            </th>
              <td className="p-2">{count.format(row.requests)}</td>
              <td className="p-2">{row.inputTokens == null ? '—' : count.format(row.inputTokens)}</td>
              <td className="p-2">{row.outputTokens == null ? '—' : count.format(row.outputTokens)}</td>
              <td className="p-2">{row.costUsd == null ? '—' : usd(row.costUsd, language)}</td></tr>
          ))}</tbody>
        </table>
      </div>
      {data.usage.total.unpriced > 0 && <p className="text-muted-foreground text-xs">{t('insights.unpriced', { n: data.usage.total.unpriced })}</p>}
    </section>
  );
}
