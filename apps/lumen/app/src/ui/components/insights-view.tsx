import { Loading } from './loading';
import { useQuery } from '@tanstack/react-query';
import { Download } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Tabs, TabsList, TabsTrigger } from '@tuturuuu/ui/tabs';
import { useState } from 'react';
import type { Insights } from '../../insights/types';
import { api } from '../api';
import { useI18n } from '../i18n';
import { downloadRows } from '../lib/csv-download';
import { useSettingsNavigation } from '../settings-navigation';
import { BudgetSummary } from './budget-settings';
import { ExportPreview, type JsonExport } from './export-preview';
import { AuditView } from './insights-audit';
import { InsightsHealth, InsightsStorage } from './insights-storage';
import { UsageEvents, type UsageEventFilter } from './usage-events';
import { InsightsUsage } from './insights-usage';

const TABS = ['usage', 'storage', 'health', 'audit'] as const;
export type InsightTab = (typeof TABS)[number];

function localDate(value: Date) {
  return new Date(value.getTime() - value.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

export function InsightsView({ selected, change }: { selected: InsightTab; change: (tab: InsightTab) => void }) {
  const { t, errorMessage } = useI18n();
  const settings = useSettingsNavigation();
  const [start, setStart] = useState(() => localDate(new Date(Date.now() - 30 * 86_400_000)));
  const [end, setEnd] = useState(() => localDate(new Date()));
  const [eventFilter, setEventFilter] = useState<UsageEventFilter>();
  const [file, setFile] = useState<JsonExport>();
  const first = Date.parse(`${start}T00:00:00`);
  const last = Date.parse(`${end}T23:59:59.999`);
  const range = Number.isFinite(first) && Number.isFinite(last) && first <= last;
  const query = useQuery({
    networkMode: 'always',
    queryKey: ['insights', first, last], enabled: range && selected !== 'audit',
    queryFn: () => api<Insights>(`/api/insights?${new URLSearchParams({
      start: String(first), end: String(last), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    })}`),
    placeholderData: (before) => before,
  });
  const data = query.data;
  const exportJson = (value: unknown) => setFile({ fileName: `lumen-${selected}-${start}.json`, content: JSON.stringify(value, null, 2) });
  const table = data ? selected === 'usage' ? data.usage.days : selected === 'storage' ? data.datasets : data.relevance : [];
  const dataForExport = data ? selected === 'usage' ? { ...data.usage, dailyRollups: data.dailyUsage } : selected === 'storage'
    ? { summary: data.storage, datasets: data.datasets, growth: data.trends, largest: data.largest }
    : { health: data.health, relevance: data.relevance, growth: data.trends } : undefined;
  return (
    <div className="mx-auto max-w-6xl space-y-4 p-4 md:p-6" id="guide-insights">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="font-semibold text-2xl tracking-tight">{t('insights.title')}</h1>
        <div className="flex gap-1">
          {selected !== 'audit' && <>
            <Button variant="outline" size="sm" disabled={!dataForExport} onClick={() => exportJson(dataForExport)}><Download aria-hidden="true" />JSON</Button>
            <Button variant="outline" size="sm" disabled={!table.length} onClick={() => downloadRows(`lumen-${selected}-${start}.csv`, table)}><Download aria-hidden="true" />CSV</Button>
          </>}
        </div>
      </header>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <Tabs value={selected} onValueChange={(value) => change(value as InsightTab)}>
          <TabsList>{TABS.map((tab) => <TabsTrigger key={tab} value={tab}>{t(`insights.tab.${tab}`)}</TabsTrigger>)}</TabsList>
        </Tabs>
        <div className="flex flex-wrap gap-2">
          <label className="text-muted-foreground text-xs">{t('insights.from')}<Input type="date" value={start} max={end} onChange={(event) => setStart(event.target.value)} /></label>
          <label className="text-muted-foreground text-xs">{t('insights.until')}<Input type="date" value={end} min={start} onChange={(event) => setEnd(event.target.value)} /></label>
        </div>
      </div>
      {!range && <p role="alert" className="text-destructive">{t('insights.invalidRange')}</p>}
      {range && selected === 'audit' && <AuditView start={first} end={last} onData={exportJson} />}
      {range && selected !== 'audit' && query.isPending && <Loading />}
      {query.error && <p role="alert" className="text-destructive">{errorMessage(query.error)}</p>}
      {data && selected === 'usage' && <>
        <div className="flex flex-wrap items-center justify-between gap-2">
          {data.budget.monthly !== null && <BudgetSummary budget={data.budget} />}
          <Button variant="link" size="sm" className="px-0" onClick={() => settings.open('budget')}>{t('insights.budget')}</Button>
        </div>
        <InsightsUsage data={data} start={first} end={last} drill={setEventFilter} />
      </>}
      {data && selected === 'storage' && <InsightsStorage data={data} />}
      {data && selected === 'health' && <InsightsHealth data={data} />}
      <UsageEvents filter={eventFilter} close={() => setEventFilter(undefined)} exportJson={exportJson} />
      <ExportPreview file={file} close={() => setFile(undefined)} />
    </div>
  );
}

export function insightTab(value: unknown): InsightTab | undefined {
  return TABS.find((item) => item === value);
}
