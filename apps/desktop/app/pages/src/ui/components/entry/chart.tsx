import { type ReactElement, useMemo } from 'react';
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, LabelList, Line, LineChart, Pie, PieChart, ResponsiveContainer, Symbols, type SymbolsProps, Tooltip, XAxis, YAxis,
} from 'recharts';
import { useI18n } from '../../i18n';
import { redraws } from '../../lib/chart-motion';
import { dateLocale, showDate } from '../../lib/dates';
import { chosen, MAX_BARS, type Row, rowsOf, slices } from '../../lib/entry/chart-data';
import { unitName, withUnit } from '../../lib/entry/numbers';
import type { ChartTable, Series } from '../../lib/entry/table';
import type { ChartKind, View } from '../../lib/entry/views';

const SHAPES = ['circle', 'square', 'triangle', 'diamond', 'cross'] as const;
const TICK = { fontSize: 11, fill: 'var(--muted-foreground)' };
const BOX = { background: 'var(--popover)', borderColor: 'var(--border)', borderRadius: 'var(--radius)', color: 'var(--popover-foreground)', maxWidth: 260, whiteSpace: 'normal' } as const;
const INK = { color: 'var(--popover-foreground)' };
const color = (index: number) => `var(--entry-${index + 1})`;
const cut = (text: string, most: number) => text.length > most ? `${text.slice(0, most - 1).trimEnd()}…` : text;

function Mark({ index, cx, cy, size = 48 }: { index: number; cx: number; cy: number; size?: number }) {
  return <Symbols type={SHAPES[index] as SymbolsProps['type']} cx={cx} cy={cy} size={size} fill={color(index)} stroke="var(--background)" strokeWidth={1.5} />;
}

/** The numbers of a table as a picture. The table itself is always one step away. */
export default function EntryChart({ table, view }: { table: ChartTable; view: Extract<View, { as: ChartKind }> }) {
  const { t, language } = useI18n();
  const series = useMemo(() => chosen(table, view), [table, view]);
  const all = useMemo(() => rowsOf(table, series), [table, series]);
  const rows = view.as === 'bar' ? all.slice(0, MAX_BARS) : all;
  const unit = unitName(series[0]!.unit);
  const names = series.map((item) => item.name).join(', ');
  return (
    <figure ref={redraws} className="m-0 min-w-0 space-y-2" aria-label={t('entry.chartOf', { kind: t(`entry.view.${view.as}`), names, over: table.over || t('entry.view.table') })}>
      <figcaption className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
        {view.as === 'pie' || series.length === 1 ? <span className="font-medium">{names}</span> : series.map((item, index) => (
          <span key={item.column} className="flex min-w-0 items-center gap-1.5">
            <svg aria-hidden="true" width="12" height="12" className="shrink-0"><Mark index={index} cx={6} cy={6} /></svg><span className="[overflow-wrap:anywhere]">{item.name}</span>
          </span>
        ))}
        {unit && <span className="text-muted-foreground">{t('entry.unit', { unit })}</span>}
      </figcaption>
      {view.as === 'pie' ? <Shares table={table} series={series[0]!} /> : <Plot table={table} rows={rows} series={series} kind={view.as} />}
      {rows.length < all.length && <p className="text-muted-foreground text-xs">{t('entry.firstRows', { n: rows.length.toLocaleString(language), all: all.length.toLocaleString(language) })}</p>}
      {table.total && <p className="text-muted-foreground text-xs">{t('entry.leftOut', { name: table.total })}</p>}
    </figure>
  );
}

function Plot({ table, rows, series, kind }: { table: ChartTable; rows: Row[]; series: Series[]; kind: 'bar' | 'line' | 'area' }) {
  const { language } = useI18n();
  const dated = table.days !== null;
  const exact = table.days?.every((day) => day.exact === 'day' && !day.end);
  const byRow = useMemo(() => new Map(rows.map((row) => [row.at, row])), [rows]);
  const label = (at: number) => {
    const row = byRow.get(at);
    const day = table.days?.[at];
    if (!row || !day || day.end || day.exact === 'year') return row?.label ?? '';
    return day.exact === 'day' ? showDate(day.start, language)
      : new Intl.DateTimeFormat(dateLocale(language), { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(row.time!);
  };
  // Days stand as far apart as they are. Months and years are steps of one size.
  const byTime = kind !== 'bar' && exact && new Set(rows.map((row) => row.time)).size === rows.length;
  const timeLabel = (time: number) => showDate(new Date(time).toISOString().slice(0, 10), language);
  const flat = kind === 'bar' && !dated;
  const longest = Math.max(...rows.map((row) => row.label.length));
  const amount = (value: unknown, short = false) => typeof value === 'number' ? withUnit(value, series[0]!.unit, language, short) : '';
  const number = (value: number) => new Intl.NumberFormat(language, Math.abs(value) >= 10_000 ? { notation: 'compact', maximumFractionDigits: 1 } : {}).format(value);
  const values = <Tooltip isAnimationActive={false} contentStyle={BOX} itemStyle={INK} cursor={kind === 'bar' ? { fill: 'var(--accent)' } : { stroke: 'var(--muted-foreground)' }}
    labelFormatter={(at) => byTime ? timeLabel(Number(at)) : label(Number(at))} formatter={(value) => amount(value)} />;
  const steps = byTime
    ? <XAxis dataKey="time" type="number" scale="time" domain={['dataMin', 'dataMax']} tickFormatter={timeLabel} minTickGap={24} tick={TICK} tickLine={false} axisLine={{ stroke: 'var(--border)' }} padding={{ left: 8, right: 8 }} />
    : <XAxis dataKey="at" tickFormatter={(at: number) => cut(label(at), 16)} minTickGap={16} tick={TICK} tickLine={false} axisLine={{ stroke: 'var(--border)' }} padding={kind === 'bar' ? undefined : { left: 8, right: 8 }} />;
  const scale = <YAxis width="auto" tickFormatter={number} tick={TICK} tickLine={false} axisLine={false} domain={kind === 'line' ? ['auto', 'auto'] : undefined} />;
  const margin = { left: 0, right: 12, top: 8, bottom: 0 };
  let chart: ReactElement;
  let height = 220;
  if (flat) {
    const thick = series.length === 1 ? 18 : 12;
    height = rows.length * (series.length * (thick + 2) + 12) + 28;
    chart = (
      <BarChart key="flat" data={rows} layout="vertical" accessibilityLayer margin={{ ...margin, right: 64 }} barGap={2}>
        <CartesianGrid horizontal={false} stroke="var(--border)" />
        <XAxis type="number" tickFormatter={number} tick={TICK} tickLine={false} axisLine={false} tickCount={4} />
        <YAxis type="category" dataKey="at" width={Math.min(150, 20 + Math.min(longest, 20) * 6.5)} interval={0} tickFormatter={(at: number) => cut(label(at), 20)} tick={TICK} tickLine={false} axisLine={{ stroke: 'var(--border)' }} />
        {values}
        {series.map((item, index) => (
          <Bar key={item.column} name={item.name} dataKey={`v${item.column}`} fill={color(index)} barSize={thick} radius={[0, 4, 4, 0]} isAnimationActive={false}>
            <LabelList dataKey={`v${item.column}`} position="right" formatter={(value) => amount(value, true)} fontSize={11} fill="var(--foreground)" />
          </Bar>
        ))}
      </BarChart>
    );
  } else if (kind === 'bar') {
    chart = (
      <BarChart key="upright" data={rows} accessibilityLayer margin={margin} barGap={2}>
        <CartesianGrid vertical={false} stroke="var(--border)" />{steps}{scale}{values}
        {series.map((item, index) => <Bar key={item.column} name={item.name} dataKey={`v${item.column}`} fill={color(index)} maxBarSize={24} radius={[4, 4, 0, 0]} isAnimationActive={false} />)}
      </BarChart>
    );
  } else {
    const Chart = kind === 'line' ? LineChart : AreaChart;
    // A mark at every point while there is room, otherwise often enough to tell the lines apart.
    const every = Math.max(1, Math.ceil(rows.length / 16));
    chart = (
      <Chart data={rows} accessibilityLayer margin={margin}>
        <CartesianGrid vertical={false} stroke="var(--border)" />{steps}{scale}{values}
        {series.map((item, index) => {
          const dot = ({ cx, cy, index: at, value }: { cx?: number; cy?: number; index?: number; value?: unknown }) => {
            const shown = value !== null && value !== undefined && typeof cx === 'number' && typeof cy === 'number' && ((at ?? 0) % every === 0 || at === rows.length - 1);
            return <g key={at}>{shown && <Mark index={index} cx={cx} cy={cy} />}</g>;
          };
          const line = { name: item.name, dataKey: `v${item.column}`, stroke: color(index), strokeWidth: 2, isAnimationActive: false, connectNulls: false, dot, activeDot: { r: 5 } } as const;
          return kind === 'line' ? <Line key={item.column} type="linear" {...line} /> : <Area key={item.column} type="linear" {...line} fill={color(index)} fillOpacity={0.12} />;
        })}
      </Chart>
    );
  }
  return <ResponsiveContainer width="100%" height={height} minWidth={0}>{chart}</ResponsiveContainer>;
}

/** Parts of a whole. Each part has a number, so the list beside it can be read without colour. */
function Shares({ table, series }: { table: ChartTable; series: Series }) {
  const { t, language } = useI18n();
  const parts = slices(table, series, t('entry.other')).map((part, index) => ({ ...part, fill: part.rest ? 'var(--muted-foreground)' : color(index), number: index + 1 }));
  const share = new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 1 });
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
      <div className="size-44 shrink-0">
        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          <PieChart accessibilityLayer>
            <Pie data={parts} dataKey="value" nameKey="label" outerRadius={64} startAngle={90} endAngle={-270} stroke="var(--background)" strokeWidth={2} isAnimationActive={false} labelLine={false}
              label={({ cx, cy, midAngle = 0, outerRadius, index }) => {
                const turn = -midAngle * Math.PI / 180;
                return <text x={Number(cx) + (Number(outerRadius) + 11) * Math.cos(turn)} y={Number(cy) + (Number(outerRadius) + 11) * Math.sin(turn)} textAnchor="middle" dominantBaseline="central" fontSize={11} fill="var(--foreground)">{(index ?? 0) + 1}</text>;
              }} />
            <Tooltip isAnimationActive={false} contentStyle={BOX} itemStyle={INK} formatter={(value) => typeof value === 'number' ? withUnit(value, series.unit, language) : ''} />
          </PieChart>
        </ResponsiveContainer>
      </div>
      <ol className="m-0 min-w-48 flex-1 list-none space-y-1 p-0 text-sm">
        {parts.map((part) => (
          <li key={part.number} className="flex items-baseline gap-2">
            <svg aria-hidden="true" width="10" height="10" className="shrink-0"><rect width="10" height="10" rx="2" fill={part.fill} /></svg>
            <span className="w-4 shrink-0 text-muted-foreground text-xs tabular-nums">{part.number}</span>
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{part.label}</span>
            <span className="shrink-0 text-muted-foreground tabular-nums">{withUnit(part.value, series.unit, language, true)}</span>
            <span className="w-12 shrink-0 text-right tabular-nums">{share.format(part.share)}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
