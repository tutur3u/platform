import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChartNoAxesCombined, Download, Ellipsis, HardDrive, HeartPulse } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { DropdownMenuRadioGroup, DropdownMenuRadioItem } from '@tuturuuu/ui/dropdown-menu';
import { Tabs, TabsList, TabsTrigger } from '@tuturuuu/ui/tabs';
import { useState } from 'react';
import type { Insights } from '../../insights/types';
import { api } from '../api';
import { useI18n } from '../i18n';
import { downloadRows } from '../lib/csv-download';
import { slides } from '../lib/sliding-mark';
import { type Period, STEPS, type Step } from '../lib/usage-period';
import { ExportPreview, type JsonExport } from './export-preview';
import { InsightsHealth, InsightsStorage } from './insights-storage';
import { InsightsUsage } from './insights-usage';
import { Page } from './page';
import { PeriodPicker, usePeriod } from './period-picker';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from './single-line-menu';
import { UsageEvents, type UsageEventFilter } from './usage-events';

const TABS = ['usage', 'storage', 'health'] as const;
const TAB_ICONS = { usage: ChartNoAxesCombined, storage: HardDrive, health: HeartPulse };
export type InsightTab = (typeof TABS)[number];

export function InsightsView({ part, selected, change, openLogs, openRetention }: {
  part?: string; selected: InsightTab; change: (tab: InsightTab) => void; openLogs: () => void; openRetention: () => void;
}) {
  const { t, errorMessage } = useI18n();
  const chosen = usePeriod('month');
  const { first, last, valid, start } = chosen;
  const [eventFilter, setEventFilter] = useState<UsageEventFilter>();
  const [file, setFile] = useState<JsonExport>();
  const [grouping, setGrouping] = useState<Step>();
  const query = useQuery({
    networkMode: 'always',
    queryKey: ['insights', 'overview', first, last], enabled: valid,
    // The days stay with their figures, so the page never writes new days over old figures.
    queryFn: async () => ({
      ...await api<Insights>(`/api/insights?${new URLSearchParams({ start: String(first), end: String(last), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone })}`),
      period: { id: chosen.id, start, end: chosen.end, first, last, valid, tooLong: false } satisfies Period,
    }),
    placeholderData: keepPreviousData,
  });
  const data = query.data;
  // The same days can have two names: on the first of a month, today is also this month.
  const period = data && (data.period.first === first && data.period.last === last ? { ...data.period, id: chosen.id } : data.period);
  const step = grouping ?? (period && period.last - period.first > 62 * 86_400_000 ? 'week' : 'day');
  const exportJson = (value: unknown) => setFile({ fileName: `lumen-${selected}-${start}.json`, content: JSON.stringify(value, null, 2) });
  const table = data ? selected === 'usage' ? data.usage.days : selected === 'storage' ? data.datasets : data.relevance : [];
  const dataForExport = data ? selected === 'usage' ? { ...data.usage, dailyRollups: data.dailyUsage } : selected === 'storage'
    ? { summary: data.storage, datasets: data.datasets, growth: data.trends, largest: data.largest }
    : { health: data.health, relevance: data.relevance, growth: data.trends } : undefined;
  return (
    <Page className="space-y-6" id="guide-insights">
      <div className="flex flex-wrap items-center gap-2">
        <Tabs value={selected} onValueChange={(value) => change(value as InsightTab)}>
          <TabsList ref={slides}>{TABS.map((tab) => {
            const Icon = TAB_ICONS[tab];
            return <TabsTrigger key={tab} value={tab}><Icon aria-hidden="true" className="size-4 max-sm:hidden" />{t(`insights.tab.${tab}`)}</TabsTrigger>;
          })}</TabsList>
        </Tabs>
        <div className="ml-auto flex items-center gap-1 max-sm:w-full max-sm:justify-between">
          <PeriodPicker period={chosen} />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" size="icon" variant="ghost" className="size-8" aria-label={t('insights.actions')} title={t('insights.actions')}><Ellipsis aria-hidden="true" /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuItem disabled={!dataForExport} onSelect={() => exportJson(dataForExport)}><Download aria-hidden="true" />{t('insights.exportJson')}</DropdownMenuItem>
              <DropdownMenuItem disabled={!table.length} onSelect={() => downloadRows(`lumen-${selected}-${start}.csv`, table)}><Download aria-hidden="true" />{t('insights.exportCsv')}</DropdownMenuItem>
              {selected === 'usage' && <>
                <DropdownMenuSeparator />
                <DropdownMenuLabel className="font-normal text-muted-foreground text-xs">{t('insights.period')}</DropdownMenuLabel>
                <DropdownMenuRadioGroup value={step} onValueChange={(value) => setGrouping(value as Step)}>
                  {STEPS.map((item) => <DropdownMenuRadioItem key={item} value={item}>{t(`insights.${item}`)}</DropdownMenuRadioItem>)}
                </DropdownMenuRadioGroup>
              </>}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      {!valid && <p role="alert" className="text-destructive text-sm">{t(chosen.tooLong ? 'period.tooLong' : 'insights.invalidRange')}</p>}
      {valid && query.isPending && <p role="status" className="sr-only">{t('app.loading')}</p>}
      {query.error && <div className="flex flex-wrap items-center gap-2 text-sm">
        <p role="alert" className="text-destructive">{errorMessage(query.error)}</p>
        <Button variant="outline" size="sm" onClick={() => void query.refetch()}>{t('app.retry')}</Button>
      </div>}
      {data && period && selected === 'usage' && <InsightsUsage data={data} period={period} step={step} editing={part === 'budget'} drill={setEventFilter} openLogs={openLogs} />}
      {data && selected === 'storage' && <InsightsStorage data={data} openRetention={openRetention} />}
      {data && selected === 'health' && <InsightsHealth data={data} />}
      <UsageEvents filter={eventFilter} close={() => setEventFilter(undefined)} exportJson={exportJson} />
      <ExportPreview file={file} close={() => setFile(undefined)} />
    </Page>
  );
}

export function insightTab(value: unknown): InsightTab | undefined {
  return TABS.find((item) => item === value);
}
