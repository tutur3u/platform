import { Loading } from './loading';
import { useQuery } from '@tanstack/react-query';
import { ChartNoAxesCombined, HardDrive, HeartPulse } from '@tuturuuu/icons/lucide';
import { Tabs, TabsList, TabsTrigger } from '@tuturuuu/ui/tabs';
import { useEffect, useState } from 'react';
import type { Insights } from '../../insights/types';
import { api } from '../api';
import { useI18n } from '../i18n';
import { downloadRows } from '../lib/csv-download';
import { BudgetSettings } from './budget-settings';
import { DateRange, useDateRange } from './date-range';
import { ExportPreview, type JsonExport } from './export-preview';
import { InsightsHealth, InsightsStorage } from './insights-storage';
import { Page, PageTitle } from './page';
import { ExportMenu } from './setting-parts';
import { showPart } from './settings-section';
import { UsageEvents, type UsageEventFilter } from './usage-events';
import { InsightsUsage } from './insights-usage';

const TABS = ['usage', 'storage', 'health'] as const;
const TAB_ICONS = { usage: ChartNoAxesCombined, storage: HardDrive, health: HeartPulse };
export type InsightTab = (typeof TABS)[number];

export function InsightsView({ part, selected, change }: { part?: string; selected: InsightTab; change: (tab: InsightTab) => void }) {
  const { t, errorMessage } = useI18n();
  useEffect(() => { if (part === 'budget') showPart(part); }, [part]);
  const range = useDateRange();
  const { start, first, last, valid } = range;
  const [eventFilter, setEventFilter] = useState<UsageEventFilter>();
  const [file, setFile] = useState<JsonExport>();
  const query = useQuery({
    networkMode: 'always',
    queryKey: ['insights', first, last], enabled: valid,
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
    <Page className="space-y-4" id="guide-insights">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <PageTitle>{t('insights.title')}</PageTitle>
        <div className="ml-auto"><ExportMenu items={[
          { label: 'JSON', disabled: !dataForExport, run: () => exportJson(dataForExport) },
          { label: 'CSV', disabled: !table.length, run: () => downloadRows(`lumen-${selected}-${start}.csv`, table) },
        ]} /></div>
      </header>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <Tabs value={selected} onValueChange={(value) => change(value as InsightTab)}>
          <TabsList>{TABS.map((tab) => {
            const Icon = TAB_ICONS[tab];
            return <TabsTrigger key={tab} value={tab}><Icon aria-hidden="true" className="size-4" />{t(`insights.tab.${tab}`)}</TabsTrigger>;
          })}</TabsList>
        </Tabs>
        <DateRange range={range} />
      </div>
      {selected === 'usage' && <BudgetSettings />}
      {!valid && <p role="alert" className="text-destructive">{t('insights.invalidRange')}</p>}
      {valid && query.isPending && <Loading />}
      {query.error && <p role="alert" className="text-destructive">{errorMessage(query.error)}</p>}
      {data && selected === 'usage' && <InsightsUsage data={data} start={first} end={last} drill={setEventFilter} />}
      {data && selected === 'storage' && <InsightsStorage data={data} />}
      {data && selected === 'health' && <InsightsHealth data={data} />}
      <UsageEvents filter={eventFilter} close={() => setEventFilter(undefined)} exportJson={exportJson} />
      <ExportPreview file={file} close={() => setFile(undefined)} />
    </Page>
  );
}

export function insightTab(value: unknown): InsightTab | undefined {
  return TABS.find((item) => item === value);
}
