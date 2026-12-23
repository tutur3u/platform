import { dayOf } from '../dates';
import { unitName } from './numbers';
import type { ChartTable, Series } from './table';
import type { ChartKind, View } from './views';

/** One colour and one shape each, always in the order of the table. */
export const MAX_SERIES = 5;
export const MAX_BARS = 40;
const MAX_SLICES = 5;

export interface Row { at: number; label: string; time: number | null; [series: `v${number}`]: number | null | undefined }

/** Columns share one axis only when they have the same unit and a similar size. */
export function drawnTogether(series: Series[]): Series[] {
  const size = (item: Series) => Math.max(...item.values.map((value) => Math.abs(value ?? 0)));
  const first = series[0]!;
  const top = size(first) || 1;
  return series.filter((item) => unitName(item.unit) === unitName(first.unit) && size(item) / top < 25 && top / (size(item) || 1) < 25).slice(0, MAX_SERIES);
}

export function chosen(table: ChartTable, view: Extract<View, { as: ChartKind }>): Series[] {
  const picked = table.series.filter((item) => view.columns?.includes(item.column));
  const usable = picked.filter((item) => unitName(item.unit) === unitName(picked[0]!.unit));
  const series = usable.length ? usable.slice(0, MAX_SERIES) : drawnTogether(table.series);
  return view.as === 'pie' ? [series.find(canBePie) ?? table.series.find(canBePie) ?? series[0]!] : series;
}

/** A share of a whole needs parts that are not negative and add up to something. */
export const canBePie = (series: Series) => series.values.every((value) => value === null || value >= 0) && series.values.filter((value) => (value ?? 0) > 0).length > 1;

export const kindsFor = (table: ChartTable): ChartKind[] => ['bar', 'line', 'area', ...(table.series.some(canBePie) ? ['pie' as const] : [])];
export const firstKind = (table: ChartTable): ChartKind => table.days && table.labels.length > 2 ? 'line' : 'bar';

export function rowsOf(table: ChartTable, series: Series[]): Row[] {
  const rows = table.labels.map((label, at) => {
    const row: Row = { at, label, time: table.days ? dayOf(table.days[at]!.start) : null };
    for (const item of series) row[`v${item.column}`] = item.values[at] ?? null;
    return row;
  });
  return table.days ? rows.sort((a, b) => a.time! - b.time! || a.at - b.at) : rows;
}

export interface Slice { label: string; value: number; share: number; rest?: boolean }

/** The largest parts in the order of the table, and one for all others. */
export function slices(table: ChartTable, series: Series, other: string): Slice[] {
  const parts = table.labels.map((label, at) => ({ label, value: series.values[at] ?? 0, at })).filter((part) => part.value > 0);
  const sum = parts.reduce((total, part) => total + part.value, 0);
  const large = parts.length <= MAX_SLICES ? parts : [...parts].sort((a, b) => b.value - a.value).slice(0, MAX_SLICES - 1).sort((a, b) => a.at - b.at);
  const rest = sum - large.reduce((total, part) => total + part.value, 0);
  const all: Slice[] = large.map(({ label, value }) => ({ label, value, share: value / sum }));
  if (parts.length > large.length) all.push({ label: other, value: rest, share: rest / sum, rest: true });
  return all;
}
