import { Progress } from '@tuturuuu/ui/progress';
import { Loading } from './loading';
import { Link } from '@tanstack/react-router';
import { Suspense } from 'react';
import { BY_HAND } from '../../mind/types';
import type { Insights, RelevanceChange } from '../../insights/types';
import { useI18n } from '../i18n';
import { InsightChart } from './insights-usage';

const STORAGE = ['raw', 'processed', 'versions', 'embeddings', 'media', 'reclaimable'] as const;

export function InsightsStorage({ data }: { data: Insights }) {
  const { t, language } = useI18n();
  const format = new Intl.NumberFormat(language, { style: 'unit', unit: 'megabyte', maximumFractionDigits: 2 });
  const mb = (bytes: number) => format.format(bytes / 1_000_000);
  return <section className="space-y-3">
    <div className="grid grid-cols-2 gap-2 lg:grid-cols-6">
      {STORAGE.map((key) => <div className="rounded-xl border bg-card p-3" key={key}><p className="text-muted-foreground text-xs">{t(`insights.storage.${key}`)}</p><p className="font-semibold tabular-nums">{mb(data.storage[key])}</p></div>)}
    </div>
    <Suspense fallback={<Loading />}>
      <InsightChart title={t('insights.storageGrowth')} kind="line" rows={data.trends.map((row) => ({
        name: row.day, value: (row.raw + row.processed + row.versions + row.embeddings + row.media) / 1_000_000,
      }))} />
    </Suspense>
    <div className="overflow-x-auto overflow-y-hidden rounded-lg border">
      <table className="w-full min-w-[40rem] text-left text-sm">
        <thead className="bg-muted text-xs"><tr><th className="p-2">{t('data.title')}</th>{STORAGE.slice(0, -1).map((key) => <th className="p-2" key={key}>{t(`insights.storage.${key}`)}</th>)}</tr></thead>
        <tbody className="divide-y">{data.datasets.map((row) => <tr key={row.id}>
          <th className="p-2 font-medium" scope="row"><Link to="/c/$collectionId" params={{ collectionId: row.id }}>{row.name}</Link></th>
          {STORAGE.slice(0, -1).map((key) => <td className="p-2 tabular-nums" key={key}>{mb(row[key])}</td>)}
        </tr>)}</tbody>
      </table>
    </div>
    <h2 className="font-semibold">{t('insights.largest')}</h2>
    {data.largest.length === 0 ? <p className="text-muted-foreground text-sm">{t('insights.noOriginals')}</p> : <ul className="divide-y rounded-lg border bg-card">
      {data.largest.map((row) => <li key={row.id}>
        <Link to="/explorer/sources" search={{ collection: row.dataset, input: row.id }} className="flex items-center gap-2 p-2 text-sm">
          <span className="min-w-0 flex-1 truncate" title={row.name}>{row.name}</span><span className="text-muted-foreground">{mb(row.size)}</span>
        </Link>
      </li>)}
    </ul>}
  </section>;
}

export function InsightsHealth({ data }: { data: Insights }) {
  const { t, language } = useI18n();
  const count = new Intl.NumberFormat(language);
  return <section className="space-y-3">
    <div className="flex flex-wrap gap-3 text-sm">
      <span>{t('insights.health', Object.fromEntries(Object.entries(data.health).map(([key, value]) => [key, count.format(value)])))}</span>
      <Link to="/explorer/sources" search={{ source: BY_HAND }} className="text-info underline">{t('data.raw')}</Link>
    </div>
    <Suspense fallback={<Loading />}>
      <InsightChart title={t('insights.recordGrowth')} kind="line" rows={data.growth.map((row) => ({ name: row.day, value: row.records }))} />
      <InsightChart title={t('insights.linkGrowth')} kind="line" rows={data.trends.map((row) => ({ name: row.day, value: row.links }))} />
    </Suspense>
    <RelevanceChanges rows={data.relevance} />
  </section>;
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
