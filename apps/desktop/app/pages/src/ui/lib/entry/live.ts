import { type ColumnFilter, type Filters, parseFilters } from '../explorer-query';

/**
 * What a live block reads, as lines a person can read too. The results are never written down:
 *
 *     From: Tasks (default-tasks)
 *     Only status: todo, in_progress
 *     Show: title, due_date
 */
export interface LiveSource {
  /** The collection. Its name is only for reading, and may have changed since. */
  id: string;
  name: string;
  filters?: Filters;
  /** Columns of a table. Empty: the first few. */
  show: string[];
  /** A column, with a leading minus for the last or highest first. */
  sort?: string;
  rows: number;
  /** The column whose days are coming up. Empty: the first with a date. */
  date?: string;
  days: number;
  count: Count;
}
export const LIVE_KINDS = ['records', 'number', 'upcoming'] as const;
export type LiveKind = (typeof LIVE_KINDS)[number];
/** Income, expenses and net are only for transactions, which know their currency. */
export const COUNTS = ['records', 'income', 'expense', 'net'] as const;
export type Count = (typeof COUNTS)[number];
export const ROWS = [5, 10, 20, 50] as const;
export const DAYS = [7, 14, 30, 90] as const;
export const MOST_COLUMNS = 6;

export const newSource = (): LiveSource => ({ id: '', name: '', show: [], rows: 10, days: 30, count: 'records' });

const KEY = /^[a-z_][a-z0-9_]{0,40}$/;
const PLAIN = /^(?!(?:from|to|contains)\s)[^\s,"](?:[^,"\n]*[^\s,"])?$/;
const value = (text: string) => PLAIN.test(text) ? text : JSON.stringify(text);

/** Values apart by commas. One with a comma or a quote of its own stands in quotes. */
function values(text: string): string[] | null {
  const found: string[] = [];
  let rest = text.trim();
  while (rest) {
    const next = /^("(?:[^"\\]|\\.)*"|[^,"]+)\s*(,|$)\s*/.exec(rest);
    if (!next) return null;
    try { found.push(next[1]!.startsWith('"') ? JSON.parse(next[1]!) as string : next[1]!.trim()); } catch { return null; }
    rest = rest.slice(next[0].length);
    if (next[2] && !rest) return null;
  }
  return found.length ? found : null;
}

function condition(text: string): ColumnFilter | null {
  const words = /^contains\s+("(?:[^"\\]|\\.)*")$/.exec(text);
  if (words) try { return { text: JSON.parse(words[1]!) as string }; } catch { return null; }
  const range = /^(?:from (\S+))?(?:(?:^| )to (\S+))?$/.exec(text);
  if (text && range) return { ...(range[1] && { from: range[1] }), ...(range[2] && { to: range[2] }) };
  const list = values(text);
  return list && { in: list };
}

/** Reads the lines of a live block, or null when one says something else. A condition is never dropped in silence. */
export function readSource(kind: LiveKind, rows: { label: string; value: string }[]): LiveSource | null {
  const source = newSource();
  const filters: Filters = {};
  const seen = new Set<string>();
  for (const { label, value: text } of rows) {
    const only = /^Only ([a-z_][a-z0-9_]{0,40})$/.exec(label)?.[1];
    if (only) {
      const found = condition(text);
      if (!found || Object.keys(found).some((part) => part in (filters[only] ?? {}))) return null;
      filters[only] = { ...filters[only], ...found };
      continue;
    }
    if (seen.has(label)) return null;
    seen.add(label);
    if (label === 'From') {
      const from = /^(?:(.*?)\s*)?\(([\w-]{1,80})\)$/.exec(text);
      if (text && !from) return null;
      source.name = from?.[1] ?? '';
      source.id = from?.[2] ?? '';
    } else if (label === 'Show' && kind === 'records') {
      source.show = text.split(',').map((key) => key.trim());
      if (source.show.length > MOST_COLUMNS || !source.show.every((key) => KEY.test(key))) return null;
    } else if (label === 'Sort' && kind === 'records') {
      const sort = /^([a-z_][a-z0-9_]{0,40})(, last first)?$/.exec(text);
      if (!sort) return null;
      source.sort = `${sort[2] ? '-' : ''}${sort[1]}`;
    } else if (label === 'Rows' && kind !== 'number') {
      const rows = ROWS.find((item) => String(item) === text);
      if (!rows) return null;
      source.rows = rows;
    } else if (label === 'Date' && kind === 'upcoming' && KEY.test(text)) source.date = text;
    else if (label === 'Days' && kind === 'upcoming') {
      const days = DAYS.find((item) => String(item) === text);
      if (!days) return null;
      source.days = days;
    } else if (label === 'Count' && kind === 'number') {
      const count = COUNTS.find((item) => item === text);
      if (!count) return null;
      source.count = count;
    } else return null;
  }
  if (!seen.has('From')) return null;
  if (Object.keys(filters).length) {
    const read = parseFilters(filters);
    // Whatever Explorer would not filter by must not look as if it did.
    if (JSON.stringify(read) !== JSON.stringify(Object.fromEntries(Object.entries(filters).map(([key, { in: chosen, from, to, text }]) => [key, { ...(chosen && { in: chosen }), ...(from && { from }), ...(to && { to }), ...(text && { text }) }])))) return null;
    source.filters = read;
  }
  return source;
}

export function sourceLines(kind: LiveKind, source: LiveSource): string {
  const name = source.name.replace(/\s+/g, ' ').trim();
  const lines = [`From: ${source.id ? `${name} (${source.id})`.trim() : ''}`.trimEnd()];
  for (const [key, filter] of Object.entries(source.filters ?? {})) {
    if (filter.in?.length) lines.push(`Only ${key}: ${filter.in.map(value).join(', ')}`);
    if (filter.from || filter.to) lines.push(`Only ${key}: ${[filter.from && `from ${filter.from}`, filter.to && `to ${filter.to}`].filter(Boolean).join(' ')}`);
    if (filter.text) lines.push(`Only ${key}: contains ${JSON.stringify(filter.text)}`);
  }
  if (kind === 'records') {
    if (source.show.length) lines.push(`Show: ${source.show.join(', ')}`);
    if (source.sort) lines.push(`Sort: ${source.sort.replace(/^-/, '')}${source.sort.startsWith('-') ? ', last first' : ''}`);
  }
  if (kind === 'number') lines.push(`Count: ${source.count}`);
  if (kind === 'upcoming') lines.push(...(source.date ? [`Date: ${source.date}`] : []), `Days: ${source.days}`);
  if (kind !== 'number') lines.push(`Rows: ${source.rows}`);
  return lines.join('\n');
}

/** The columns a block names. Without one of them it would show something else than was asked for. */
export const namedColumns = (source: LiveSource) =>
  [...new Set([...Object.keys(source.filters ?? {}), ...source.show, ...(source.sort ? [source.sort.replace(/^-/, '')] : []), ...(source.date ? [source.date] : [])])];
