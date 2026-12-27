import { birthdayOf, isBirthday, nextBirthday } from '../../domain/birthday';
import { plainText } from '../../domain/same-text';
import type { RecordSummary } from '../../mind/explorer';
import type { Collection, Field, StoredRecord } from '../types';
import { isChoice } from './choices';
import { fold } from './graph-filter';
import { plainValue, splitTags, tagField } from './records';

/** What someone asked for of one column. `in` holds values that count, and '' stands for no value. */
export interface ColumnFilter { in?: string[]; from?: string; to?: string; text?: string }
export type Filters = Record<string, ColumnFilter>;

/** How a list of records is shown. It lives in the address, so going back and saved views keep it. */
export interface ListSearch {
  q?: string;
  /** A column, with a leading minus for the last or highest first. */
  sort?: string;
  group?: string;
  /** Totals are only for transactions. Elsewhere they are shown as usual. */
  as?: 'table' | 'cards' | 'totals';
  f?: Filters;
}

export type ColumnKind = 'text' | 'number' | 'date' | 'choice' | 'boolean' | 'tags' | 'relation';
/** Something records can be filtered, sorted or grouped by. */
export interface Column<Row> {
  key: string;
  label: string;
  kind: ColumnKind;
  /** The value as stored. A date is YYYY-MM-DD, or a time in milliseconds. */
  read: (row: Row) => string | number | null;
  /** What it is sorted by, when that is not the value. */
  order?: (row: Row) => string | null;
  /** Choices in their own order, with the words to show. */
  options?: { value: string; label: string }[];
  /** The words for a value that is not one of the options. */
  name?: (value: string) => string;
}

/** These never clash with a field, whose key starts with a letter. */
export const SOURCE = '_source';
export const CHANGED = '_changed';
export const CREATED = '_created';
export const DUE = '_due';
export const LINKED = '_linked';

const text = (value: unknown) => typeof value === 'string' && value ? value : undefined;
const KEY = /^-?[a-z_][a-z0-9_]{0,40}$/;
const strings = (value: unknown) => Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string').slice(0, 200) : [];

export function parseFilters(value: unknown): Filters | undefined {
  if (typeof value !== 'object' || !value || Array.isArray(value)) return undefined;
  const found: Filters = {};
  for (const [key, raw] of Object.entries(value).slice(0, 40)) {
    if (!KEY.test(key) || typeof raw !== 'object' || !raw) continue;
    const { in: chosen, from, to, text: words } = raw as Record<string, unknown>;
    const filter: ColumnFilter = {
      ...(strings(chosen).length ? { in: strings(chosen) } : {}), ...(text(from) ? { from: text(from) } : {}),
      ...(text(to) ? { to: text(to) } : {}), ...(text(words) ? { text: text(words) } : {}),
    };
    if (Object.keys(filter).length) found[key] = filter;
  }
  return Object.keys(found).length ? found : undefined;
}

export function parseList(search: Record<string, unknown>): ListSearch {
  const key = (value: unknown) => typeof value === 'string' && KEY.test(value) ? value : undefined;
  return {
    q: text(search.q)?.slice(0, 200), sort: key(search.sort), group: key(search.group),
    as: search.as === 'table' || search.as === 'cards' || search.as === 'totals' ? search.as : undefined, f: parseFilters(search.f),
  };
}

const pad = (value: number) => String(value).padStart(2, '0');
/** The day of a stored date or of a moment, as YYYY-MM-DD in local time. */
export function dayText(value: string | number | null) {
  if (value === null || value === '') return '';
  if (typeof value === 'string') return /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : '';
  const date = new Date(value);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

const valuesOf = <Row>(column: Column<Row>, row: Row): string[] => {
  const value = column.read(row);
  if (column.kind === 'tags') return splitTags(value === null ? null : String(value));
  if (column.kind === 'relation') return value ? String(value).split(',') : [];
  return value === null || value === '' ? [] : [String(value)];
};

function passes<Row>(column: Column<Row>, filter: ColumnFilter, row: Row) {
  const values = valuesOf(column, row);
  if (filter.in?.length) {
    const wanted = new Set(filter.in.map((item) => item.toLowerCase()));
    if (values.length ? !values.some((value) => wanted.has(value.toLowerCase())) : !wanted.has('')) return false;
  }
  if (filter.text && !values.some((value) => fold(value).includes(fold(filter.text!)))) return false;
  if (filter.from || filter.to) {
    if (!values.length) return false;
    if (column.kind === 'number') {
      const number = Number(values[0]);
      if ((filter.from && number < Number(filter.from)) || (filter.to && number > Number(filter.to))) return false;
    } else {
      const day = dayText(column.read(row));
      if (!day || (filter.from && day < filter.from) || (filter.to && day > filter.to)) return false;
    }
  }
  return true;
}

export function filterRows<Row>(rows: Row[], columns: Column<Row>[], filters: Filters = {}) {
  const active = columns.flatMap((column) => filters[column.key] ? [[column, filters[column.key]!] as const] : []);
  return active.length ? rows.filter((row) => active.every(([column, filter]) => passes(column, filter, row))) : rows;
}

const rank = <Row>(column: Column<Row>) => new Map(column.options?.map((option, index) => [option.value, index]));

/** Sorted by one column. Records without a value come last either way, and equal ones keep their order. */
export function sortRows<Row>(rows: Row[], columns: Column<Row>[], sort: string | undefined, language: string) {
  const down = sort?.startsWith('-');
  const column = columns.find((item) => item.key === (down ? sort!.slice(1) : sort));
  if (!column) return rows;
  const collator = new Intl.Collator(language, { numeric: true, sensitivity: 'base' });
  const order = rank(column);
  const keyed = rows.map((row) => {
    const value = column.order ? column.order(row) ?? undefined : valuesOf(column, row)[0];
    return { row, value, number: value === undefined ? 0 : column.kind === 'choice' ? order.get(value) ?? order.size : Number(value) };
  });
  const byNumber = column.kind === 'number' || column.kind === 'choice' || keyed.every(({ value, number }) => value === undefined || Number.isFinite(number));
  return keyed.sort((a, b) => {
    if (a.value === undefined || b.value === undefined) return Number(a.value === undefined) - Number(b.value === undefined);
    const difference = (byNumber ? a.number - b.number : 0) || collator.compare(a.value, b.value);
    return down ? -difference : difference;
  }).map(({ row }) => row);
}

export interface RowGroup<Row> { key: string; rows: Row[] }

/** A month for dates, otherwise the value itself. '' holds records without a value and comes last. */
export function groupRows<Row>(rows: Row[], column: Column<Row>, language: string): RowGroup<Row>[] {
  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    const value = column.read(row);
    const key = column.kind === 'date' ? dayText(value).slice(0, 7) : value === null ? '' : String(value);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  const collator = new Intl.Collator(language, { numeric: true, sensitivity: 'base' });
  const order = rank(column);
  return [...groups].map(([key, items]) => ({ key, rows: items })).sort((a, b) => {
    if (!a.key || !b.key) return Number(!a.key) - Number(!b.key);
    if (column.kind === 'date') return a.key < b.key ? 1 : -1;
    return (order.get(a.key) ?? order.size) - (order.get(b.key) ?? order.size) || collator.compare(a.key, b.key);
  });
}

/** Columns that split these rows into a few groups. Free text counts only when its values repeat. */
export function groupColumns<Row>(rows: Row[], columns: Column<Row>[]) {
  return columns.filter((column, index) => {
    if (column.kind === 'choice' || column.kind === 'boolean' || column.kind === 'date') return true;
    if (column.kind !== 'text' || !index) return false;
    const values = new Set<string>();
    for (const row of rows) {
      values.add(String(column.read(row) ?? ''));
      if (values.size > 40) return false;
    }
    return values.size > 1 && values.size <= rows.length / 2;
  });
}

/** The values found in these rows with how many have each, the most frequent first. Choices keep their own order. */
export function valueCounts<Row>(rows: Row[], column: Column<Row>) {
  const counts = new Map<string, { value: string; count: number }>();
  for (const row of rows) for (const value of valuesOf(column, row).length ? valuesOf(column, row) : ['']) {
    const found = counts.get(value.toLowerCase());
    if (found) found.count += 1;
    else counts.set(value.toLowerCase(), { value, count: 1 });
  }
  const order = rank(column);
  const place = (value: string) => value === '' ? Number.MAX_SAFE_INTEGER : order.get(value) ?? order.size;
  return [...counts.values()].sort((a, b) => place(a.value) - place(b.value) || b.count - a.count || (a.value < b.value ? -1 : 1));
}

/** Free text whose few values repeat, or anything with a set of values, is filtered by picking them. */
export const picksValues = <Row>(column: Column<Row>, counts: { value: string }[], rows: number) =>
  column.kind !== 'number' && column.kind !== 'date' && (column.kind !== 'text' || (counts.length <= 40 && counts.length <= rows / 2));

export const countFilters = (filters: Filters = {}) => Object.keys(filters).length;

interface Words {
  field: (field: Field) => string;
  option: (option: string) => string;
  record: (id: string) => string;
  yes: string;
  no: string;
  changed: string;
  created: string;
}

/** A collection's fields as columns, then when each record changed and was added. */
export function fieldColumns(collection: Collection, words: Words): Column<StoredRecord>[] {
  const tags = tagField(collection.fields);
  const today = dayText(Date.now());
  return [
    ...collection.fields.map((field): Column<StoredRecord> => ({
      key: field.key, label: words.field(field),
      kind: field === tags ? 'tags' : field.type === 'longtext' ? 'text' : field.type,
      read: (record) => field.type === 'boolean' ? record.data[field.key] === true ? 'true' : 'false'
        : field.type === 'number' ? record.data[field.key] as number | null ?? null : plainValue(field, record.data[field.key]) || null,
      // The next one to celebrate comes first, whatever the year of birth.
      ...(isBirthday(collection, field) ? { order: (record: StoredRecord) => { const birthday = birthdayOf(record.data[field.key]); return birthday && nextBirthday(birthday, today).date; } } : {}),
      ...(field.type === 'relation' ? { name: words.record } : isChoice(field) ? { name: words.option } : {}),
      ...(field.type === 'choice' ? { options: field.options?.map((value) => ({ value, label: words.option(value) })) } : {}),
      ...(field.type === 'boolean' ? { options: [{ value: 'true', label: words.yes }, { value: 'false', label: words.no }] } : {}),
    })),
    { key: CHANGED, label: words.changed, kind: 'date', read: (record) => record.updatedAt },
    { key: CREATED, label: words.created, kind: 'date', read: (record) => record.createdAt },
  ];
}

/** Whether any of a record's shown words match, without case or accents. */
export const matchesWords = (record: RecordSummary, words: string) => fold(shownWords(record)).includes(fold(words.trim()));
const shownWords = (record: RecordSummary) => [record.title, record.text ?? '', ...(record.tags ?? [])].join('\n');

/** Records with the accents as typed first, and otherwise in the order they had. `exact` are those the server knows of. */
export function typedFirst(records: RecordSummary[], words: string, exact: readonly string[] = []) {
  const known = new Set(exact);
  const typed = plainText(words.trim());
  const [first, rest]: RecordSummary[][] = [[], []];
  for (const record of records) (known.has(record.id) || plainText(shownWords(record)).includes(typed) ? first! : rest!).push(record);
  return [...first!, ...rest!];
}
