import type { Collection, Store, StoredRecord } from '../db/store';
import type { Field, RecordData } from '../domain/fields';
import { localDay } from '../guidance/facts';
import { dayOf } from '../ui/lib/dates';
import { dueField } from '../ui/lib/due-field';
import { isAsOf } from '../ui/lib/record-values';

const DAY = 86_400_000;
/** How much a close date can lift a record among those that match the question: about four places, never past a much better match. */
const LIFT = 0.06;

export const daysApart = (from: string, to: string) => Math.round((dayOf(to)! - dayOf(from)!) / DAY);

/** The dates a record gives for itself: when it is due, when it is, and only without those the day it was known to be right. */
export function ownDays(fields: Field[], data: RecordData): string[] {
  const read = (list: Field[]) => list.flatMap((field) => dayOf(data[field.key]) === null ? [] : [String(data[field.key]).trim()]);
  const due = dueField(fields);
  const days = read(fields.filter((field) => field.type === 'date' && field !== due && !isAsOf(field)));
  const first = due ? read([due]) : [];
  if (first.length || days.length) return [...first, ...days];
  const known = read(fields.filter(isAsOf));
  // Daily and weekly notes often have their day as a name.
  const named = /(?<!\d)\d{4}-\d{2}-\d{2}(?!\d)/.exec(String(data[fields[0]?.key ?? ''] ?? '').slice(0, 200))?.[0];
  return known.length ? known : named && dayOf(named) !== null ? [named] : [];
}

/** The day in a record that is closest to today. A record that began and has not ended is about today. */
export function closestDay(days: readonly string[], today: string) {
  if (days.length > 1 && days.some((day) => day <= today) && days.some((day) => day >= today)) return today;
  return [...days].sort((a, b) => Math.abs(daysApart(today, a)) - Math.abs(daysApart(today, b)))[0];
}

/** Records that came in with an import. The day of an import says nothing about the age of what it brought. */
export function importedIds(store: Store, ids: readonly string[]) {
  const rows = store.db.query(`SELECT ids.value AS id FROM json_each(?) ids WHERE
    (SELECT actor FROM record_versions WHERE record_id = ids.value ORDER BY id LIMIT 1) = 'import'`).all(JSON.stringify(ids)) as { id: string }[];
  return new Set(rows.map(({ id }) => id));
}

/**
 * The day each record is about: a date of its own first, then the day it was last changed, then the day it was
 * written here. An imported record without any of these is missing from the answer, as nobody knows its day.
 */
export function daysOf(store: Store, records: readonly StoredRecord[], today: string): Map<string, string> {
  const collections = new Map<string, Collection>();
  const imported = importedIds(store, records.map(({ id }) => id));
  const days = new Map<string, string>();
  for (const record of records) {
    if (!collections.has(record.collectionId)) collections.set(record.collectionId, store.getCollection(record.collectionId));
    const [added, changed] = [localDay(record.createdAt), localDay(record.updatedAt)];
    const day = closestDay(ownDays(collections.get(record.collectionId)!.fields, record.data), today)
      ?? (changed !== added || !imported.has(record.id) ? changed : undefined);
    if (day) days.set(record.id, day);
  }
  return days;
}

/**
 * The order in which records are offered when nothing says which of them match: the closest to today first, records
 * without a known day last, and the datasets in turn, so that a large one does not take every place.
 * In: records of any datasets. Out: the same records, each once.
 */
export function offerOrder(store: Store, records: readonly StoredRecord[], now: number): StoredRecord[] {
  const today = localDay(now);
  const days = daysOf(store, records, today);
  const away = new Map(records.map(({ id }) => [id, days.has(id) ? Math.abs(daysApart(today, days.get(id)!)) : Infinity]));
  const groups = new Map<string, StoredRecord[]>();
  for (const record of records) {
    const group = groups.get(record.collectionId);
    if (group) group.push(record);
    else groups.set(record.collectionId, [record]);
  }
  const sorted = [...groups.values()].map((group) => group.sort((a, b) => {
    const [x, y] = [away.get(a.id)!, away.get(b.id)!];
    return (x === y ? 0 : x - y) || b.updatedAt - a.updatedAt || b.createdAt - a.createdAt;
  }));
  const longest = Math.max(0, ...sorted.map(({ length }) => length));
  return Array.from({ length: longest }, (_, index) => sorted.flatMap((group) => group[index] ?? [])).flat();
}

/**
 * Orders records that match the question by the match and, among close matches, by date.
 * In: records with the best match first. Out: the same records. Those without a known day are neither lifted nor lowered.
 */
export function blendDates(store: Store, matches: readonly StoredRecord[], now: number): StoredRecord[] {
  const today = localDay(now);
  const days = daysOf(store, matches, today);
  const score = (record: StoredRecord, index: number) => {
    const day = days.get(record.id);
    // One for today, a half for a month away, almost nothing for a year.
    const close = day ? 1 / (1 + Math.abs(daysApart(today, day)) / 30) : 0.5;
    return (1 + LIFT * close) / (60 + index);
  };
  return matches.map((record, index) => ({ record, index, score: score(record, index) }))
    .sort((a, b) => b.score - a.score || a.index - b.index).map(({ record }) => record);
}
