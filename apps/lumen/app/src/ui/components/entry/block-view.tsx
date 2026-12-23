import { ChevronRight, FileText } from '@tuturuuu/icons/lucide';
import { lazy, Suspense, useId, useMemo, useState } from 'react';
import { useI18n } from '../../i18n';
import { dayOf } from '../../lib/dates';
import { type Block, type BlockOf, progressOf, type Tone, TONES, writeBlock } from '../../lib/entry/block';
import { chartTable } from '../../lib/entry/table';
import { type ChartKind, CHARTS, type View } from '../../lib/entry/views';
import { dayOrder, readWhen } from '../../lib/entry/when';
import { DateText } from '../date-text';
import { Loading } from '../loading';
import { Markdown } from '../markdown';
import { RecordLink } from '../record-link';
import { TONE_ICONS } from './block-kinds';
import { EntryContext, MAX_DEPTH, useEntryPlace } from './context';
import './entry.css';
import { EntryBody } from './entry-body';
import { FileView } from './file-block';
import { LiveView } from './live-block';
import { useLinked } from './linked-title';
import { chartLooks, ShowAs } from './show-as';
import { EntryTimeline } from './timeline';

const EntryChart = lazy(() => import('./chart'));

/** What a block shows inside its own form, without a frame or choices of its own. */
export const BlockPreview = ({ block }: { block: BlockOf<'chart'> | BlockOf<'file'> }) => block.kind === 'chart' ? <ChartView block={block} fixed /> : <FileView id={block.id} name={block.name} title={block.title} />;

/** One block as it is read. */
export function BlockView({ block, path }: { block: Block; path: string }) {
  const { t } = useI18n();
  const name = block.title || t(`entry.block.${block.kind}`);
  if (block.kind === 'section') return <SectionView block={block} name={name} path={path} />;
  return (
    <section aria-label={name} className={`entry-part entry-block space-y-2 ${block.kind === 'callout' ? '' : 'rounded-lg border bg-card p-3'}`}>
      {block.title && block.kind !== 'callout' && <h4 className="entry-title m-0 font-semibold text-sm [overflow-wrap:anywhere]">{block.title}</h4>}
      <Content block={block} name={name} />
    </section>
  );
}

function Content({ block, name }: { block: Exclude<Block, { kind: 'section' }>; name: string }) {
  switch (block.kind) {
    case 'timeline': return <TimelineView block={block} name={name} />;
    case 'chart': return <ChartView block={block} />;
    case 'callout': return <CalloutView block={block} />;
    case 'facts': return <FactsView block={block} />;
    case 'progress': return <ProgressView block={block} />;
    case 'links': return <LinksView block={block} />;
    case 'file': return <FileView id={block.id} name={block.name} title={block.title} />;
    case 'records': case 'number': case 'upcoming': return <LiveView block={block} />;
  }
}

function Nothing() {
  const { t } = useI18n();
  return <p className="text-muted-foreground text-sm">{t('entry.empty')}</p>;
}

function TimelineView({ block, name }: { block: BlockOf<'timeline'>; name: string }) {
  const items = useMemo(() => {
    const order = dayOrder(block.rows.flatMap((row) => [row.date, row.text]));
    return block.rows.map((row) => ({ when: row.date ? readWhen(row.date, order) : null, text: row.text })).filter((item) => item.when || item.text);
  }, [block.rows]);
  const { group, order } = block.options;
  return items.length ? <EntryTimeline items={items} group={group === 'month' || group === 'year' ? group : 'auto'} oldest={order === 'oldest'} name={name} /> : <Nothing />;
}

export const chartKind = (block: BlockOf<'chart'>): ChartKind => CHARTS.find((kind) => kind === block.options.type) ?? 'bar';
/** The rows of a chart block as Markdown lines, without the fence around them. */
const tableLines = (block: BlockOf<'chart'>) => writeBlock({ ...block, title: '', options: {} }).split('\n').slice(1, -1);

function ChartView({ block, fixed }: { block: BlockOf<'chart'>; fixed?: boolean }) {
  const lines = useMemo(() => tableLines(block), [block]);
  const table = useMemo(() => chartTable(lines), [lines]);
  const own = useMemo<Extract<View, { as: ChartKind }>>(() => {
    const columns = block.options.columns?.split(',').map(Number).filter((column) => Number.isInteger(column) && column > 0);
    return { as: chartKind(block), ...(columns?.length && { columns }) };
  }, [block]);
  // Another look while reading is only for now. The block keeps its own.
  const [look, setLook] = useState<View | 'table'>();
  if (!table) return block.rows.some((row) => row.some(Boolean)) ? <Markdown text={lines.join('\n')} record /> : <Nothing />;
  const view = fixed ? own : look === 'table' ? undefined : look && look.as !== 'timeline' ? look : own;
  return (
    <div className="space-y-2">
      {!fixed && <ShowAs plain="table" {...chartLooks(table)} first={own.as} view={view} onChange={(next) => setLook(next ? { ...own, as: next.as } as View : 'table')} />}
      {view ? <Suspense fallback={<Loading />}><EntryChart table={table} view={view} /></Suspense> : <Markdown text={lines.join('\n')} record />}
    </div>
  );
}

export const toneOf = (block: BlockOf<'callout'>): Tone => TONES.find((tone) => tone === block.options.tone) ?? 'note';

function CalloutView({ block }: { block: BlockOf<'callout'> }) {
  const { t } = useI18n();
  const tone = toneOf(block);
  const Icon = TONE_ICONS[tone];
  return (
    <div className="entry-callout" data-tone={tone}>
      <Icon role="img" aria-label={t(`entry.tone.${tone}`)} className="entry-callout-icon size-4 shrink-0" />
      <div className="min-w-0 flex-1 space-y-1">
        {block.title && <p className="font-semibold text-sm">{block.title}</p>}
        {block.text.trim() ? <Markdown text={block.text} record /> : !block.title && <Nothing />}
      </div>
    </div>
  );
}

function FactsView({ block }: { block: BlockOf<'facts'> }) {
  const rows = block.rows.filter((row) => row.label || row.value);
  if (!rows.length) return <Nothing />;
  return (
    <dl className="entry-facts">
      {rows.map((row, at) => (
        <div key={at} className="min-w-0">
          <dt className="text-muted-foreground text-xs">{row.label}</dt>
          <dd className="m-0 font-medium text-sm [overflow-wrap:anywhere]">{dayOf(row.value) !== null ? <DateText value={row.value} /> : row.value ? <Markdown text={row.value} record /> : '–'}</dd>
        </div>
      ))}
    </dl>
  );
}

function ProgressView({ block }: { block: BlockOf<'progress'> }) {
  const { t, language } = useI18n();
  const rows = block.rows.filter((row) => row.label || row.now);
  if (!rows.length) return <Nothing />;
  const percent = new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 0 });
  return (
    <ul className="m-0 list-none space-y-2.5 p-0">
      {rows.map((row, at) => {
        const progress = progressOf(row, language === 'vi');
        const said = row.goal ? t('entry.nowOfGoal', { now: row.now, goal: row.goal }) : row.now;
        return (
          <li key={at} className="space-y-1 text-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <span className="min-w-0 [overflow-wrap:anywhere]">{row.label}</span>
              <span className="text-muted-foreground tabular-nums">{said}{progress && row.goal && ` · ${percent.format(progress.ratio)}`}</span>
            </div>
            {progress && (
              <svg role="progressbar" aria-label={row.label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress.ratio * 100)} aria-valuetext={said} width="100%" height="8" className="block">
                <rect width="100%" height="8" rx="4" fill="var(--entry-1)" opacity="0.2" />
                {progress.ratio > 0 && <rect width={`${progress.ratio * 100}%`} height="8" rx="4" fill="var(--entry-1)" />}
              </svg>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function LinksView({ block }: { block: BlockOf<'links'> }) {
  if (!block.titles.length) return <Nothing />;
  return <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0 text-sm">{block.titles.map((title, at) => <LinkItem key={at} title={title} />)}</ul>;
}

function LinkItem({ title }: { title: string }) {
  const record = useLinked(title);
  return (
    <li className="flex min-w-0 max-w-full items-center rounded-md border px-2 py-1">
      {record ? <RecordLink record={record} /> : <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground"><FileText aria-hidden="true" className="size-3.5 shrink-0" /><span className="truncate">{title}</span></span>}
    </li>
  );
}

function SectionView({ block, name, path }: { block: BlockOf<'section'>; name: string; path: string }) {
  const id = useId();
  const place = useEntryPlace();
  const [open, setOpen] = useState(block.options.open === 'yes');
  const inside = useMemo(() => ({ ...place, depth: place.depth + 1 }), [place]);
  return (
    <section aria-label={name} className="entry-part entry-block rounded-lg border bg-card">
      <button type="button" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}
        className="flex min-h-10 w-full items-center gap-2 rounded-lg px-3 py-2 text-left font-semibold text-sm hover:bg-accent">
        <ChevronRight aria-hidden="true" className={`size-4 shrink-0 text-muted-foreground ${open ? 'rotate-90' : ''}`} /><span className="min-w-0 [overflow-wrap:anywhere]">{name}</span>
      </button>
      {open && <div id={id} className="px-3 pb-3">
        {!block.text.trim() ? <Nothing /> : place.depth >= MAX_DEPTH ? <Markdown text={block.text} record />
          : <EntryContext value={inside}><EntryBody entry={place.entry ?? ''} field={path} text={block.text} /></EntryContext>}
      </div>}
    </section>
  );
}
