import { ArrowDown, ArrowUp, ChevronDown, TriangleAlert } from '@tuturuuu/icons/lucide';
import { type ReactNode, useId, useLayoutEffect, useRef, useState } from 'react';
import type { BenchmarkFile } from '../../../benchmark/format';
import type { BenchmarkEntry, BenchmarkGroup } from '../../../benchmark/published';
import type { Machine } from '../../../local-ai/machine';
import { DateText } from '../../components/date-text';
import { IconButton } from '../../components/icon-fact';
import { useI18n } from '../../i18n';
import { valueOf } from './chart';
import type { Metric } from './chart-layout';
import { Details } from './details';
import { type Figures, useFigures } from './facts';

type Column = 'name' | 'score' | 'cost' | 'speed' | 'firstWord';
/** The way a column is sorted first: the better end on top. */
const DOWN: Record<Column, boolean> = { name: false, score: true, cost: false, speed: true, firstWord: false };
const figureOf = (entry: BenchmarkEntry, column: Exclude<Column, 'name'>): number | null => {
  const { result, range } = entry;
  if (column === 'score') return range.share;
  if (column === 'cost') return result.model.open ? 0 : valueOf(entry, 'cost') ?? null;
  return column === 'speed' ? result.tokensPerSecond : result.firstWordSeconds;
};

const BY_SCORE: { column: Column; down: boolean } = { column: 'score', down: true };

/** What was not measured stays at the end, whichever way the rest is sorted. */
export function sortEntries(entries: readonly BenchmarkEntry[], column: Column, down: boolean): BenchmarkEntry[] {
  const turn = down ? -1 : 1, byName = (a: BenchmarkEntry, b: BenchmarkEntry) => a.result.model.name.localeCompare(b.result.model.name) || a.result.id.localeCompare(b.result.id);
  if (column === 'name') return [...entries].sort((a, b) => turn * byName(a, b));
  return [...entries].sort((a, b) => {
    const one = figureOf(a, column), two = figureOf(b, column);
    return one === null || two === null ? Number(one === null) - Number(two === null) || byName(a, b) : turn * (one - two) || byName(a, b);
  });
}

interface Shared {
  file: BenchmarkFile; machine?: Pick<Machine, 'memoryBytes' | 'usableBytes'>; onSetUp: () => void;
  metric: Metric; active: string | null; onActive: (id: string | null) => void; open: readonly string[]; onToggle: (id: string) => void;
}

/** One row for each model as it was run. With little room it shows the score and what the chart compares it with. */
export function ResultsTable({ groups, ...shared }: Shared & { groups: readonly BenchmarkGroup[] }) {
  const { t } = useI18n();
  const figures = useFigures();
  const [sort, setSort] = useState(BY_SCORE);
  const box = useRef<HTMLDivElement>(null);
  // With little room, the column someone sorted by can disappear. The order would then have no reason to see.
  useLayoutEffect(() => {
    const own = box.current;
    if (!own) return;
    const sizes = new ResizeObserver(() => { if (own.querySelector('th[aria-sort]')?.getClientRects().length === 0) setSort(BY_SCORE); });
    sizes.observe(own);
    return () => sizes.disconnect();
  }, [shared.metric]);
  const entries = groups.flatMap((group) => group.entries), [first, ...rest] = groups;
  const days = [...new Set(entries.flatMap(({ result }) => result.model.open || !result.cost ? [] : [result.cost.priceDate]))];
  const day = days.length === 1 ? days[0] : undefined;
  const columns: { name: Exclude<Column, 'name' | 'score'>; show: (entry: BenchmarkEntry) => ReactNode }[] = [
    { name: 'cost', show: ({ result }) => <>{figures.cost(result)}{!day && !result.model.open && result.cost && <span className="block text-muted-foreground text-xs">{t('bench.d.price')}{' '}<DateText value={result.cost.priceDate} relative={false} /></span>}</> },
    { name: 'speed', show: ({ result }) => figures.speed(result) },
    { name: 'firstWord', show: ({ result }) => figures.firstWord(result) },
  ];
  const place = (name: Column) => name === 'score' || name === shared.metric ? '' : 'hidden @[46rem]:table-cell';
  // Only the order by score has groups. Below the first one, all that counts is that they are clearly below.
  const sections = sort.column === 'score' && sort.down && first
    ? [{ title: t(first.tied ? 'bench.group.close' : 'bench.group.best'), entries: first.entries }, { title: t('bench.group.below'), entries: rest.flatMap((group) => group.entries) }].filter((section) => section.entries.length)
    : [{ title: '', entries: sortEntries(entries, sort.column, sort.down) }];
  const head = (name: Column, label: string, note?: ReactNode) => {
    const chosen = sort.column === name, Arrow = sort.down ? ArrowDown : ArrowUp, left = name === 'name';
    return <th key={name} scope="col" aria-sort={chosen ? sort.down ? 'descending' : 'ascending' : undefined} className={`p-1 align-top font-medium ${left ? 'pl-2 text-left' : `text-right ${place(name)}`}`}>
      <button type="button" className={`inline-flex min-h-7 items-center gap-1 rounded-md px-2 py-1 hover:bg-muted hover:text-foreground ${left ? 'text-left' : 'text-right'} ${chosen ? 'text-foreground' : ''}`}
        onClick={() => setSort({ column: name, down: chosen ? !sort.down : DOWN[name] })}>{label}{chosen && <Arrow aria-hidden="true" className="size-3 shrink-0" />}</button>
      {note && <span className="block px-2 pb-1 font-normal">{note}</span>}
    </th>;
  };
  return (
    <div ref={box} className="@container overflow-clip rounded-xl border bg-card">
      <table className="w-full text-sm">
        <caption className="sr-only">{t('bench.caption')}</caption>
        <thead className="border-b text-muted-foreground text-xs">
          <tr>
            {head('name', t('bench.model'))}{head('score', t('bench.score'))}
            {columns.map(({ name }) => head(name, t(`bench.${name}`), name === 'cost' && day && <>{t('bench.d.price')}{' '}<DateText value={day} relative={false} /></>))}
            <th scope="col" className="w-10 p-1"><span className="sr-only">{t('bench.more')}</span></th>
          </tr>
        </thead>
        {sections.map(({ title, entries: rows }) => <tbody key={title} className="border-b last:border-b-0">
          {title && <tr><th scope="rowgroup" colSpan={columns.length + 3} className="px-4 pt-3 pb-1 text-left font-medium text-muted-foreground text-xs">{title}</th></tr>}
          {rows.map((entry) => <Row key={entry.result.id} entry={entry} figures={figures} span={columns.length + 3} cells={columns.map(({ name, show }) => <td key={name} className={`whitespace-nowrap px-2 py-2 text-right @[46rem]:px-3 ${place(name)}`}>{show(entry)}</td>)} {...shared} />)}
        </tbody>)}
      </table>
    </div>
  );
}

function Row({ entry, cells, span, figures, file, machine, onSetUp, active, onActive, open, onToggle }: Shared & { entry: BenchmarkEntry; cells: ReactNode; span: number; figures: Figures }) {
  const { t } = useI18n();
  const details = useId();
  const { result, range, corrections } = entry, { model } = result, shown = open.includes(result.id);
  // What makes two rows of one table different from each other in how they ran.
  const how = [model.compression, result.skill?.name, result.computer?.kind, result.settings.reasoning === 'off' ? null : `${t('bench.d.reasoning')}: ${figures.reasoning(result)}`].filter(Boolean).join(' · ');
  return <>
    <tr data-result={result.id} className={`cursor-pointer tabular-nums ${active === result.id || shown ? 'bg-muted/60' : ''}`} onPointerEnter={() => onActive(result.id)} onPointerLeave={() => onActive(null)}
      onClick={(event) => { if (!(event.target as HTMLElement).closest('button, a')) onToggle(result.id); }}>
      <th scope="row" className="min-w-0 py-2 pr-1 pl-4 text-left font-normal">
        <span className="font-medium [overflow-wrap:anywhere]">{model.name}</span>
        {(how || corrections.length > 0) && <span className="flex flex-wrap items-center gap-x-2 text-muted-foreground text-xs [overflow-wrap:anywhere]">{how}
          {corrections.length > 0 && <span className="inline-flex items-center gap-1 text-foreground"><TriangleAlert aria-hidden="true" className="size-3.5 text-warning" />{t('bench.d.correction')}</span>}
        </span>}
      </th>
      <td className="whitespace-nowrap px-2 py-2 text-right @[46rem]:px-3">
        <span className="sr-only">{figures.score(entry)}</span>
        <span aria-hidden="true"><strong className="font-semibold">{figures.percent(range.share)}</strong> <span className="block text-muted-foreground text-xs @[46rem]:inline">{Math.round(range.low * 100)}–{Math.round(range.high * 100)}</span></span>
      </td>
      {cells}
      <td className="p-1 text-right">
        <IconButton icon={ChevronDown} label={t('bench.details', { name: model.name })} aria-expanded={shown} aria-controls={shown ? details : undefined} className={shown ? 'rotate-180' : undefined} onClick={() => onToggle(result.id)} />
      </td>
    </tr>
    {shown && <tr id={details}><td colSpan={span} className="px-3 pb-3"><Details file={file} entry={entry} machine={machine} onSetUp={onSetUp} /></td></tr>}
  </>;
}
