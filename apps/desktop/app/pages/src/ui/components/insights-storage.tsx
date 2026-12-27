import { Button } from '@tuturuuu/ui/button';
import { Progress } from '@tuturuuu/ui/progress';
import { Link } from '@tanstack/react-router';
import { lazy, type ReactNode, Suspense, useState } from 'react';
import { BY_HAND } from '../../mind/types';
import type { Insights, RelevanceChange, StorageUsage } from '../../insights/types';
import { useI18n } from '../i18n';
import { filesize } from './local-job-progress';
import { More } from './setting-parts';
import { SettingsSection } from './settings-section';
import './usage-chart.css';

const InsightChart = lazy(() => import('./insight-charts'));

const KINDS = ['raw', 'media', 'processed', 'versions', 'embeddings'] as const;
const SHOWN = 5;
const sum = (row: Pick<StorageUsage, (typeof KINDS)[number]>) => KINDS.reduce((all, kind) => all + row[kind], 0);
/** As high as a chart, so nothing moves when it comes. */
const waiting = <div className="h-64 rounded-xl border bg-card" />;

/** What Lumen keeps on this computer, by kind and by dataset. */
export function InsightsStorage({ data, openRetention }: { data: Insights; openRetention: () => void }) {
  const { t, language } = useI18n();
  const size = (bytes: number) => filesize(bytes, language);
  const { reclaimable } = data.storage;
  const datasets = data.datasets.map((row) => ({ ...row, all: sum(row) })).sort((a, b) => b.all - a.all);
  return <div className="space-y-6">
    <section aria-label={t('insights.kept')} className="flex flex-wrap items-end justify-between gap-x-12 gap-y-2">
      <div>
        <p className="text-muted-foreground text-sm">{t('insights.kept')}</p>
        <strong className="font-semibold text-3xl tabular-nums tracking-tight">{size(sum(data.storage))}</strong>
      </div>
      {reclaimable > 0 && <button type="button" className="rounded text-info text-sm tabular-nums hover:underline" title={t('insights.canFreeTip')} onClick={openRetention}>{t('insights.canFree', { size: size(reclaimable) })}</button>}
    </section>
    <Suspense fallback={waiting}>
      <InsightChart title={t('insights.storageGrowth')} write={size} rows={data.trends.map((row) => ({ day: row.day, value: sum(row) }))} />
    </Suspense>
    <Sizes title={t('insights.byKind')} rows={KINDS.map((kind) => ({ key: kind, name: t(`insights.storage.${kind}`), size: data.storage[kind] })).sort((a, b) => b.size - a.size)} />
    <Sizes title={t('insights.byDataset')} rows={datasets.map((row) => ({ key: row.id, name: row.name, size: row.all, link: (inside) => <Link to="/c/$collectionId" params={{ collectionId: row.id }}>{inside}</Link> }))} />
    <Sizes title={t('insights.largest')} empty={t('insights.noOriginals')} rows={data.largest.map((row) => ({
      key: row.id, name: row.name, size: row.size, link: (inside) => <Link to="/explorer/sources" search={{ collection: row.dataset, input: row.id }}>{inside}</Link>,
    }))} />
    {datasets.length > 0 && <div data-slot="settings-card" className="rounded-xl border bg-card"><More label={t('insights.details')}>
      <div className="overflow-x-auto overflow-y-hidden p-4 md:px-5">
        <table className="w-full min-w-[40rem] text-sm tabular-nums">
          <thead className="text-muted-foreground text-xs"><tr><th scope="col" className="py-1.5 text-left font-medium">{t('data.title')}</th>{KINDS.map((kind) => <th scope="col" className="py-1.5 pl-4 text-right font-medium" key={kind}>{t(`insights.storage.${kind}`)}</th>)}</tr></thead>
          <tbody className="divide-y">{datasets.map((row) => <tr key={row.id}>
            <th className="py-1.5 text-left font-medium wrap-anywhere" scope="row">{row.name}</th>
            {KINDS.map((kind) => <td className="whitespace-nowrap py-1.5 pl-4 text-right" key={kind}>{size(row[kind])}</td>)}
          </tr>)}</tbody>
        </table>
      </div>
    </More></div>}
  </div>;
}

interface SizeRow { key: string; name: string; size: number; link?: (inside: ReactNode) => ReactNode }

/** Things by their size, the largest first, five of them until somebody wants all. */
function Sizes({ title, rows, empty }: { title: string; rows: SizeRow[]; empty?: string }) {
  const { t, language } = useI18n();
  const [all, setAll] = useState(false);
  const most = Math.max(0, ...rows.map((row) => row.size));
  if (!rows.length && !empty) return null;
  return <SettingsSection title={title}>
    {!rows.length && <p className="p-4 text-muted-foreground text-sm md:px-5">{empty}</p>}
    {rows.length > 0 && <ul className="usage-list">{(all ? rows : rows.slice(0, SHOWN)).map(({ key, name, size, link }) => {
      const inside = <>
        <span className="truncate font-medium" title={name}>{name}</span>
        <svg aria-hidden="true" data-share="" className="usage-bar"><rect width="100%" height="100%" rx="4" />{size > 0 && <rect width={`${Math.max(1, 100 * size / most)}%`} height="100%" rx="4" />}</svg>
        <span className="text-right tabular-nums">{filesize(size, language)}</span>
      </>;
      return <li key={key}>{link ? link(inside) : <div>{inside}</div>}</li>;
    })}</ul>}
    {!all && rows.length > SHOWN && <div className="px-2 py-1 md:px-3"><Button type="button" size="sm" variant="ghost" onClick={() => setAll(true)}>{t('insights.pickAll', { n: rows.length })}</Button></div>}
  </SettingsSection>;
}

/** How much there is, what still waits, and what changed its relevance. */
export function InsightsHealth({ data }: { data: Insights }) {
  const { t, language } = useI18n();
  const count = new Intl.NumberFormat(language);
  const { raw, records, links, pending, review, stale } = data.health;
  const waits = ([['pending', pending], ['review', review], ['stale', stale]] as const).filter(([, n]) => n > 0);
  return <div className="space-y-6">
    <section aria-label={t('insights.tab.health')} className="flex flex-wrap items-end justify-between gap-x-12 gap-y-2">
      <div>
        <p className="text-muted-foreground text-sm">{t('insights.records')}</p>
        <strong className="font-semibold text-3xl tabular-nums tracking-tight">{count.format(records)}</strong>
        <p className="flex flex-wrap gap-x-3 text-muted-foreground text-sm tabular-nums">
          <Link to="/explorer/sources" search={{ source: BY_HAND }} className="rounded text-info hover:underline">{t('insights.originalsN', { n: count.format(raw) })}</Link>
          <span>{t('insights.linksN', { n: count.format(links) })}</span>
        </p>
      </div>
      <p className="flex flex-wrap gap-x-4 text-sm tabular-nums">
        {waits.map(([key, n]) => <span key={key}>{t(`insights.${key}N`, { n: count.format(n) })}</span>)}
        {!waits.length && <span className="text-muted-foreground">{t('insights.nothingWaits')}</span>}
      </p>
    </section>
    <div className="grid gap-3 lg:grid-cols-2">
      <Suspense fallback={<>{waiting}{waiting}</>}>
        <InsightChart title={t('insights.recordGrowth')} write={count.format} rows={data.growth.map((row) => ({ day: row.day, value: row.records }))} />
        <InsightChart title={t('insights.linkGrowth')} write={count.format} rows={data.trends.map((row) => ({ day: row.day, value: row.links }))} />
      </Suspense>
    </div>
    <RelevanceChanges rows={data.relevance} />
  </div>;
}

export function RelevanceChanges({ rows, onOpenRecord }: { rows: RelevanceChange[]; onOpenRecord?: () => void }) {
  const { t, language } = useI18n();
  const percent = new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 1, signDisplay: 'exceptZero' });
  const buckets = [rows.filter((row) => row.current > row.earlier), rows.filter((row) => row.current < row.earlier)];
  return <div className="grid gap-3 md:grid-cols-2">{buckets.map((rows, i) => <section key={i} className="min-w-0 space-y-2">
      <h3 className="font-semibold">{t(i === 0 ? 'insights.gained' : 'insights.decayed')}</h3>
      {rows.length === 0 && <p className="text-muted-foreground text-sm">{t('insights.noEvents')}</p>}
      {rows.length > 0 && <ul className="divide-y rounded-lg border bg-card">
        {rows.slice(0, 15).map((row) => <li key={JSON.stringify([row.recordId, row.field])}>
          <Link
            to="/c/$collectionId" params={{ collectionId: row.collectionId }} search={{ record: row.recordId }} onClick={onOpenRecord}
            className="flex items-center gap-2 p-2 text-sm"
          >
            <span className="min-w-0 flex-1"><span className="block truncate" title={row.title}>{row.title || t('records.untitled')}</span>
              <span className="block truncate text-muted-foreground text-xs">{[row.field, row.lens, t(`insights.reason.${REASONS.find((item) => item === row.reason) ?? 'edit'}`)].filter(Boolean).join(' · ')}</span>
            </span>
            <span className={`${i ? 'text-destructive' : 'text-success'} grid shrink-0 justify-items-end gap-0.5 tabular-nums`}>
              {percent.format(row.current - row.earlier)}
              <Progress value={100 * Math.min(1, Math.abs(row.current - row.earlier))} className="h-1.5 w-16"
                aria-label={percent.format(row.current - row.earlier)} />
            </span>
          </Link>
        </li>)}
      </ul>}
    </section>)}</div>;
}

const REASONS = ['lens', 'process', 'edit', 'stale', 'missing', 'important', 'secondary', 'model', 'manual', 'links'] as const;
