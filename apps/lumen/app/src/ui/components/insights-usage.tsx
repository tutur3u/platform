import { Loading } from './loading';
import { ArrowDownToLine, ArrowUpFromLine, CircleCheck, CircleHelp, Cloud, Coins, Hash, Laptop, List, MessageSquare, RotateCcw, Timer, TriangleAlert, Zap } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Progress } from '@tuturuuu/ui/progress';
import { Switch } from '@tuturuuu/ui/switch';
import { lazy, Suspense, useState } from 'react';
import { budgetAmount } from '../../insights/budget';
import type { Insights } from '../../insights/types';
import type { UsageDimension, UsageGroup } from '../../usage/types';
import { useI18n } from '../i18n';
import { spentText } from '../model-catalog-api';
import { budgetMoney, dollars } from './budget-settings';
import { Fact, Facts } from './icon-fact';
import { IconChoices, Tile } from './setting-parts';
import type { UsageEventFilter } from './usage-events';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';

export const InsightChart = lazy(() => import('./insight-charts'));
const PERIODS = ['day', 'week', 'month'] as const;
type Period = (typeof PERIODS)[number];
const METRICS = ['requests', 'tokens', 'cost'] as const;
type Metric = (typeof METRICS)[number];
const METRIC_ICONS = { requests: MessageSquare, tokens: Hash, cost: Coins };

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
  const most = Math.max(1, ...table.map((row) => row.requests));
  const share = 100 * data.localRequests / Math.max(1, data.localRequests + data.cloudRequests);
  const wait = (ms: number | null) => ms === null ? '—' : t('insights.seconds', { n: (ms / 1000).toLocaleString(language, { maximumFractionDigits: 1 }) });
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
        <Tile icon={Coins} label={t('insights.cost')} value={total === null ? t('usage.unknownCost') : spentText(t, dollars(total, language), data.usage.total)}>
          {converted !== null && <p className="text-muted-foreground text-sm tabular-nums">≈ {budgetMoney(converted, data.budget.currency, language)}</p>}
        </Tile>
        <Tile icon={MessageSquare} label={t('insights.requests')} value={count.format(data.usage.total.requests)} />
        <Tile icon={ArrowUpFromLine} label={t('insights.inputTokens')} value={count.format(data.usage.total.inputTokens ?? 0)} />
        <Tile icon={ArrowDownToLine} label={t('insights.outputTokens')} value={count.format(data.usage.total.outputTokens ?? 0)} />
      </div>
      {data.usage.total.requests > 0 && <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <div className="flex min-w-0 grow basis-64 items-center gap-3 text-xs tabular-nums sm:max-w-sm">
          <span className="flex shrink-0 items-center gap-1"><Laptop aria-hidden="true" className="size-3.5" />{t('insights.local', { n: count.format(data.localRequests) })}</span>
          <Progress className="h-1.5 min-w-8" value={share} aria-label={t('insights.where')} aria-valuetext={t('insights.localCloud', { local: data.localRequests, cloud: data.cloudRequests })} />
          <span className="flex shrink-0 items-center gap-1"><Cloud aria-hidden="true" className="size-3.5" />{t('insights.cloud', { n: count.format(data.cloudRequests) })}</span>
        </div>
        <Facts label={t('insights.howItWent')}>
          <Fact first icon={Timer} text={wait(data.diagnostics.p50)} tip={t('insights.latency', { p50: wait(data.diagnostics.p50), p95: wait(data.diagnostics.p95) })} />
          <Fact icon={data.diagnostics.errors ? TriangleAlert : CircleCheck} tone={data.diagnostics.errors ? 'warning' : 'good'} text={t('insights.errors', { n: data.diagnostics.errors })} tip={t('insights.errorsTip')} />
          <Fact icon={RotateCcw} text={t('insights.retries', { n: data.diagnostics.retries })} tip={t('insights.retriesTip')} />
          <Fact icon={Zap} text={t('insights.reused', { n: data.diagnostics.cacheHits })} tip={t('insights.reusedTip')} />
        </Facts>
      </div>}
      <div className="flex flex-wrap items-center gap-2">
        <IconChoices label={t('insights.metric')} value={metric} onChange={setMetric}
          choices={METRICS.map((value) => ({ value, label: t(`insights.metric.${value}`), icon: METRIC_ICONS[value] }))} />
        <Select value={period} onValueChange={(value) => setPeriod(value as Period)}>
          <SelectTrigger className="w-36" aria-label={t('insights.period')}><SelectValue /></SelectTrigger>
          <SelectContent>{PERIODS.map((item) => <SelectItem key={item} value={item}>{t(`insights.${item}`)}</SelectItem>)}</SelectContent>
        </Select>
        <label className="flex items-center gap-2 text-muted-foreground text-sm">
          <Switch checked={rollups} onCheckedChange={setRollups} />{t('insights.dailyRollups')}
        </label>
      </div>
      <Suspense fallback={<Loading />}>
        <div className="grid gap-2 lg:grid-cols-2">
          <InsightChart rows={rows.map((row) => ({ name: row.name, value: row[metric] }))}
            title={t(metric === 'cost' ? 'insights.costTime' : metric === 'tokens' ? 'insights.tokensTime' : 'insights.requestsTime')}
            kind="line" format={metric === 'cost' ? (value) => dollars(value, language) : (value) => count.format(value)}
            select={rollups ? undefined : showPeriod} />
          <InsightChart rows={models} title={t('insights.costModel')} kind="bar" format={(value) => dollars(value, language)} select={(name) => drill({ start, end, dimension: 'models', name, label: name })} />
        </div>
      </Suspense>
      <div className="flex flex-wrap items-center gap-2">
        <Select value={dimension} onValueChange={(value) => setDimension(value as UsageDimension)}>
          <SelectTrigger className="w-40" aria-label={t('insights.group')}><SelectValue /></SelectTrigger>
          <SelectContent>{(['models', 'providers', 'operations', 'datasets', 'lenses'] as const).map((item) => <SelectItem key={item} value={item}>{t(`insights.${item}`)}</SelectItem>)}</SelectContent>
        </Select>
        <Button size="sm" variant="outline" onClick={() => drill({ start, end })}><List aria-hidden="true" />{t('insights.usageEvents')}</Button>
      </div>
      <div className="overflow-x-auto overflow-y-hidden rounded-lg border">
        <table className="w-full min-w-[36rem] text-left text-sm tabular-nums">
          <thead className="bg-muted text-xs"><tr>{[t(`insights.${dimension}`), t('insights.requests'), t('insights.inputTokens'), t('insights.outputTokens'), t('insights.speed'), t('insights.cost')].map((item) => <th className="p-2" key={item} title={item === t('insights.speed') ? t('insights.speedHint') : undefined}>{item}</th>)}</tr></thead>
          <tbody className="divide-y">{table.map((row) => (
            <tr key={row.name}><th className="break-words p-2 font-medium" scope="row">
              <button type="button" className="text-left text-info underline underline-offset-2" onClick={() => drill({
                start, end, dimension, name: row.name, label: label(row.name),
              })}>{label(row.name)}</button>
            </th>
              <td className="p-2"><span className="flex items-center gap-2"><span className="min-w-8 text-right">{count.format(row.requests)}</span>
                <Progress className="h-1.5 w-12 shrink-0" aria-hidden="true" value={100 * row.requests / most} /></span></td>
              <td className="p-2">{row.inputTokens == null ? '—' : count.format(row.inputTokens)}</td>
              <td className="p-2">{row.outputTokens == null ? '—' : count.format(row.outputTokens)}</td>
              <td className="p-2">{row.speed == null ? '—' : row.speed.toLocaleString(language, { maximumFractionDigits: 1 })}</td>
              <td className="p-2">{row.costUsd == null ? '—' : spentText(t, dollars(row.costUsd, language), row)}</td></tr>
          ))}</tbody>
        </table>
      </div>
      {data.usage.total.unpriced > 0 && <Fact icon={CircleHelp} text={t('insights.noPrice', { n: data.usage.total.unpriced })} tip={t('insights.unpriced', { n: data.usage.total.unpriced })} />}
      {data.usage.total.atLeast && <Fact icon={CircleHelp} text={t('insights.moreCost', { n: data.usage.total.atLeast })} tip={t('insights.moreCostTip', { n: data.usage.total.atLeast })} />}
    </section>
  );
}
