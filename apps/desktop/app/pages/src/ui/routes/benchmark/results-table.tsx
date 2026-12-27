import { createColumnHelper, createSortedRowModel, rowSortingFeature, type SortFn, type SortingState, tableFeatures, useTable } from '@tanstack/react-table';
import { ArrowDown, ArrowUp, ChevronDown, Cloud, Laptop, TriangleAlert } from '@tuturuuu/icons/lucide';
import { Fragment, type ReactNode, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { BenchmarkFile } from '../../../benchmark/format';
import { type BenchmarkEntry, type BenchmarkList, placesOf } from '../../../benchmark/published';
import type { Machine } from '../../../local-ai/machine';
import { DateText } from '../../components/date-text';
import { IconButton } from '../../components/icon-fact';
import { MakerMark, makerOf } from '../../components/maker-mark';
import { useI18n } from '../../i18n';
import { valueOf } from './chart';
import type { Metric } from './chart-layout';
import { Details } from './details';
import { type Figures, useFigures } from './facts';

const features = tableFeatures({ rowSortingFeature, sortedRowModel: createSortedRowModel() });
const column = createColumnHelper<typeof features, BenchmarkEntry>();
const byNumber: SortFn<typeof features, BenchmarkEntry> = (a, b, id) => a.getValue<number>(id) - b.getValue<number>(id);
/** What was not measured stays at the end, whichever way the rest is sorted. Each column begins with its better end on top. */
const figure = (id: string, value: (entry: BenchmarkEntry) => number | null | undefined, highFirst: boolean) =>
  column.accessor((entry) => value(entry) ?? undefined, { id, sortFn: byNumber, sortUndefined: 'last', sortDescFirst: highFirst });
const COLUMNS = column.columns([
  column.accessor((entry) => entry.result.model.name, { id: 'name', sortFn: (a, b) => a.original.result.model.name.localeCompare(b.original.result.model.name), sortDescFirst: false }),
  figure('score', ({ range }) => range.share, true),
  figure('speed', (entry) => valueOf(entry, 'speed'), true),
  // One that costs nothing is the cheapest, not one without a price.
  figure('cost', (entry) => entry.result.model.open ? 0 : valueOf(entry, 'cost'), false),
  figure('firstWord', ({ result }) => result.firstWordSeconds, false),
  figure('memory', (entry) => valueOf(entry, 'memory'), false),
]);
const BY_SCORE: SortingState = [{ id: 'score', desc: true }];

interface Shared {
  file: BenchmarkFile; machine?: Pick<Machine, 'memoryBytes' | 'usableBytes'>; onSetUp: () => void;
  metric: Metric; active: string | null; onActive: (id: string | null) => void; open: readonly string[]; onToggle: (id: string) => void;
}

/** The ranking, one row for each model as it was run, in a list for each kind of setting. With less room it shows the score and what the chart compares it with, on a phone under the name. */
export function ResultsTable({ lists, ...shared }: Shared & { lists: readonly BenchmarkList[] }) {
  const { t } = useI18n();
  const figures = useFigures();
  const [sorting, setSorting] = useState(BY_SCORE);
  const box = useRef<HTMLDivElement>(null);
  // With little room, the column someone sorted by can disappear. The order would then have no reason to see.
  useLayoutEffect(() => {
    const own = box.current;
    if (!own) return;
    const sizes = new ResizeObserver(() => { if (own.querySelector('th[aria-sort]')?.getClientRects().length === 0) setSorting(BY_SCORE); });
    sizes.observe(own);
    return () => sizes.disconnect();
  }, [shared.metric]);
  const entries = useMemo(() => lists.flatMap((list) => list.entries), [lists]);
  const table = useTable({ features, columns: COLUMNS, data: entries, getRowId: ({ result }) => result.id, state: { sorting }, onSortingChange: setSorting, enableSortingRemoval: false, enableMultiSort: false });
  const places = placesOf(lists), ranked = sorting[0]?.id === 'score' && sorting[0].desc;
  const local = entries.some(({ result }) => result.model.open);
  const days = [...new Set(entries.flatMap(({ result }) => result.model.open || !result.cost ? [] : [result.cost.priceDate]))];
  const day = days.length === 1 ? days[0] : undefined;
  const cells: Record<string, (entry: BenchmarkEntry) => ReactNode> = {
    speed: ({ result }) => figures.speed(result),
    cost: ({ result }) => <>{figures.cost(result)}{!day && !result.model.open && result.cost && <span className="block text-muted-foreground text-xs">{t('bench.d.price')}{' '}<DateText value={result.cost.priceDate} relative={false} /></span>}</>,
    firstWord: ({ result }) => figures.firstWord(result),
    // Nothing to say about the memory of a service.
    ...(local ? { memory: ({ result }: BenchmarkEntry) => figures.memory(result) } : {}),
  };
  const labels: Record<string, string> = { name: t('bench.model'), score: t('bench.score'), speed: t('bench.speed'), cost: t('bench.cost'), firstWord: t('bench.firstWord'), memory: t('bench.metric.memory') };
  const room = (id: string) => id === 'name' || id === 'score' ? '' : id === shared.metric ? 'hidden @[30rem]:table-cell' : 'hidden @[46rem]:table-cell';
  const span = Object.keys(cells).length + 4;
  return (
    <div className="space-y-2">
      <div ref={box} className="@container overflow-clip rounded-xl border bg-card">
        <table className="w-full text-sm">
          <caption className="sr-only">{t('bench.caption')}</caption>
          <thead className="border-b text-muted-foreground text-xs">
            <tr>
              <th scope="col" className="w-10 py-2.5 pr-0 pl-3 text-center align-top font-medium"><span aria-hidden="true">#</span><span className="sr-only">{t('bench.place')}</span></th>
              {(table.getHeaderGroups()[0]?.headers ?? []).filter(({ id }) => labels[id] && (id === 'name' || id === 'score' || cells[id])).map(({ id, column: own }) => {
                const sorted = own.getIsSorted(), Arrow = sorted === 'desc' ? ArrowDown : ArrowUp, left = id === 'name';
                return <th key={id} scope="col" aria-sort={sorted ? sorted === 'desc' ? 'descending' : 'ascending' : undefined} className={`p-1 align-top font-medium ${left ? 'text-left' : `text-right ${room(id)}`}`}>
                  <button type="button" className={`inline-flex min-h-7 items-center gap-1 rounded-md px-2 py-1 hover:bg-muted hover:text-foreground ${left ? 'text-left' : 'text-right'} ${sorted ? 'text-foreground' : ''}`}
                    onClick={own.getToggleSortingHandler()}>{labels[id]}{sorted && <Arrow aria-hidden="true" className="size-3 shrink-0" />}</button>
                </th>;
              })}
              <th scope="col" className="w-10 p-1"><span className="sr-only">{t('bench.more')}</span></th>
            </tr>
          </thead>
          {lists.map(({ reasoned, entries: own, close }) => {
            const rows = table.getRowModel().rows.filter(({ id }) => own.some(({ result }) => result.id === id));
            return <tbody key={String(reasoned)} className="border-t first-of-type:border-t-0">
              <tr><th scope="rowgroup" colSpan={span} className="px-3 pt-3 pb-1.5 text-left font-semibold text-sm">{t(reasoned ? 'bench.reasoned' : 'bench.unreasoned')}</th></tr>
              {rows.map(({ id, original: entry }, at) => {
                const place = places.get(id)!, band = ranked && place.close;
                return <Fragment key={id}>
                  {band && at === 0 && <tr className="border-t bg-muted/40"><td colSpan={span} className="px-3 pt-1.5 text-muted-foreground text-xs">{t('bench.close')}</td></tr>}
                  <Row entry={entry} place={place} alone={own.length === 1} band={band} line={!(band && at === 0)} strong={ranked && at === close && at > 0} figures={figures} span={span}
                    cells={Object.entries(cells).map(([name, show]) => <td key={name} className={`whitespace-nowrap px-2 py-2.5 text-right @[46rem]:px-3 ${room(name)}`}>{show(entry)}</td>)} {...shared} />
                </Fragment>;
              })}
            </tbody>;
          })}
        </table>
      </div>
      <p className="px-1 text-muted-foreground text-xs">
        {lists.some(({ close }) => close) && <>{t('bench.note.close')} </>}{lists.length > 1 && <>{t('bench.note.apart')} </>}{t('bench.note.range')}
        {day && <> {t('bench.d.price')} <DateText value={day} relative={false} />.</>}{' '}{t('bench.note.owners')}
      </p>
    </div>
  );
}

function Row({ entry, place, cells, span, alone, band, line, strong, figures, file, machine, onSetUp, metric, active, onActive, open, onToggle }: Shared & {
  entry: BenchmarkEntry; place: { place: number; close: boolean }; cells: ReactNode; span: number; /** Nothing to rank it against. */ alone: boolean;
  /** Too close to call. */ band: boolean; line: boolean; /** The first row after those. */ strong: boolean; figures: Figures;
}) {
  const { t } = useI18n();
  const details = useId();
  const { result, range, corrections } = entry, { model } = result, shown = open.includes(result.id), Where = model.open ? Laptop : Cloud;
  // What makes two rows of one table different from each other in how they ran.
  const how = [model.compression, result.skill?.name, result.computer?.kind, result.settings.reasoning === 'off' ? null : `${t('bench.d.reasoning')}: ${figures.reasoning(result)}`].filter(Boolean).join(' · ');
  return <>
    <tr data-result={result.id} className={`cursor-pointer tabular-nums ${strong ? 'border-t-2' : line ? 'border-t' : ''} ${active === result.id || shown ? 'bg-muted/60' : band ? 'bg-muted/40' : ''}`} onPointerEnter={() => onActive(result.id)} onPointerLeave={() => onActive(null)}
      onClick={(event) => { if (!(event.target as HTMLElement).closest('button, a')) onToggle(result.id); }}>
      <td className="py-2.5 pr-0 pl-3 text-center align-top">
        <span aria-hidden="true" className={`inline-grid size-7 place-items-center rounded-full font-semibold ${place.place <= 3 && !alone ? 'bg-foreground text-background' : 'text-muted-foreground'}`}>{place.place}</span>
        <span className="sr-only">{t(place.close ? 'bench.place.close' : 'bench.place.own', { n: place.place })}</span>
      </td>
      <th scope="row" className="min-w-0 py-2.5 pr-1 pl-3 text-left font-normal">
        <div className="flex min-w-0 items-start gap-3">
          <MakerMark maker={model.maker} online={!model.open} size={28} />
          <div className="min-w-0 flex-1">
            <span className="font-medium [overflow-wrap:anywhere]">{model.name}</span>
            <span className="flex flex-wrap items-center gap-x-2 text-muted-foreground text-xs [overflow-wrap:anywhere]">
              {model.maker && <span>{model.maker}</span>}
              <span className="inline-flex items-center gap-1"><Where aria-hidden="true" className="size-3.5 shrink-0" />{t(model.open ? 'bench.where.local' : 'bench.where.online')}</span>
              {how && <span>{how}</span>}
              <span className="@[30rem]:hidden">{t(`bench.metric.${metric}`)}: {figures[metric](result)}</span>
              {corrections.length > 0 && <span className="inline-flex items-center gap-1 text-foreground"><TriangleAlert aria-hidden="true" className="size-3.5 text-warning" />{t('bench.d.correction')}</span>}
            </span>
            <ScoreBar entry={entry} className="mt-1.5 w-full @[46rem]:hidden" />
          </div>
        </div>
      </th>
      <td className="whitespace-nowrap px-2 py-2.5 text-right align-top @[46rem]:px-3 @[46rem]:align-middle">
        <span className="sr-only">{figures.score(entry)}</span>
        <span aria-hidden="true" className="flex items-center justify-end gap-3">
          <ScoreBar entry={entry} className="hidden w-32 @[46rem]:block @[64rem]:w-44" />
          {/* As wide in every row, so that the bars begin and end in one line. */}
          <span className="w-12 shrink-0"><strong className="font-semibold text-base">{figures.percent(range.share)}</strong><span className="block text-muted-foreground text-xs">{Math.round(range.low * 100)}–{Math.round(range.high * 100)}</span></span>
        </span>
      </td>
      {cells}
      <td className="p-1 text-right">
        <IconButton icon={ChevronDown} label={t('bench.details', { name: model.name })} aria-expanded={shown} aria-controls={shown ? details : undefined} className={shown ? 'rotate-180' : undefined} onClick={() => onToggle(result.id)} />
      </td>
    </tr>
    {shown && <tr id={details}><td colSpan={span} className="px-3 pb-3"><Details file={file} entry={entry} machine={machine} onSetUp={onSetUp} /></td></tr>}
  </>;
}

/** The share of right answers, and under it the range the true one is probably in. The figures stand beside it. */
function ScoreBar({ entry: { result, range }, className }: { entry: BenchmarkEntry; className: string }) {
  const at = (share: number) => `${(share * 100).toFixed(1)}%`;
  return <svg data-maker={makerOf(result.model.maker).key} aria-hidden="true" height="14" className={className}>
    <rect width="100%" height="7" rx="3.5" fill="var(--muted)" />
    <rect width={at(range.share)} height="7" rx="3.5" fill="var(--maker)" />
    <line x1={at(range.low)} x2={at(range.high)} y1="11.5" y2="11.5" stroke="var(--muted-foreground)" strokeWidth="1.5" />
  </svg>;
}
