import { readPreference, writePreference } from '../../preferences';

export const CHARTS = ['bar', 'line', 'area', 'pie'] as const;
export type ChartKind = (typeof CHARTS)[number];
export type Grouping = 'auto' | 'month' | 'year';
/** How one part of an entry is shown. No view means as it is written. */
export type View =
  | { as: 'timeline'; group?: Grouping; oldest?: boolean }
  | { as: ChartKind; columns?: number[] };
export type EntryViews = Record<string, View>;

const KEY = 'lumen.entryViews';
/** The newest choices are kept. Preferences share one small file, so this never grows without end. */
const MAX_ENTRIES = 400;
const MAX_TEXT = 48 * 1024;

function viewOf(value: unknown): View | null {
  const { as, group, oldest, columns } = (value ?? {}) as Record<string, unknown>;
  if (as === 'timeline') return { as, ...((group === 'month' || group === 'year') && { group }), ...(oldest === true && { oldest }) };
  if (!CHARTS.includes(as as ChartKind)) return null;
  const picked = Array.isArray(columns) ? columns.filter((column): column is number => Number.isInteger(column) && column >= 0).slice(0, 24) : [];
  return { as: as as ChartKind, ...(picked.length && { columns: picked }) };
}

function all(): [string, EntryViews][] {
  try {
    const stored: unknown = JSON.parse(readPreference(KEY) ?? '[]');
    return Array.isArray(stored) ? stored.filter((row): row is [string, EntryViews] => Array.isArray(row) && typeof row[0] === 'string' && typeof row[1] === 'object' && row[1] !== null) : [];
  } catch {
    return [];
  }
}

/** The choices made for one entry. They live beside the data, never in the entry's text. */
export function readViews(entry: string): EntryViews {
  const stored = all().find(([id]) => id === entry)?.[1] ?? {};
  return Object.fromEntries(Object.entries(stored).flatMap(([part, value]) => { const view = viewOf(value); return view ? [[part, view]] : []; }));
}

export function writeView(entry: string, part: string, view: View | null): EntryViews {
  const views = Object.fromEntries(Object.entries(readViews(entry)).filter(([key]) => key !== part));
  if (view) views[part] = view;
  const rows = all().filter(([id]) => id !== entry);
  if (Object.keys(views).length) rows.unshift([entry, views]);
  rows.splice(MAX_ENTRIES);
  let text = JSON.stringify(rows);
  while (text.length > MAX_TEXT && rows.length > 1) {
    rows.splice(Math.floor(rows.length * 0.9));
    text = JSON.stringify(rows);
  }
  writePreference(KEY, text);
  return views;
}
