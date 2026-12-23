import type { Store, StoredRecord } from '../db/store';
import { LIMITS } from '../domain/fields';
import { repeatOf } from '../domain/repeat';
import { findIds } from '../find/find';
import { askRecords } from '../generate/ask-context';
import { occurrences } from '../guidance/repeats';
import { matchingRecords, type RecordSummary, recordSummaries } from '../mind/explorer';
import { CHANGED, type Column, CREATED, DUE, fieldColumns, filterRows, LINKED, matchesWords, SOURCE } from '../ui/lib/explorer-query';
import { hasTag, tagField, taskFields, taskStatus, todayIso } from '../ui/lib/records';
import type { PageFilters } from './types';

const same = (value: string) => value;
const column = (key: string, kind: Column<RecordSummary>['kind'], read: Column<RecordSummary>['read']): Column<RecordSummary> => ({ key, label: key, kind, read });
/** The columns of the list of all records, as its page reads them (all-records.tsx). */
const SUMMARY = [
  column('title', 'text', (row) => row.title || null), column('collection', 'choice', (row) => row.collectionId), column('status', 'choice', (row) => row.status ?? null),
  column('tags', 'tags', (row) => row.tags?.join(',') ?? null), column('date', 'date', (row) => row.date ?? null), column(SOURCE, 'choice', (row) => row.source ?? null),
  column(CHANGED, 'date', (row) => row.updatedAt), column(CREATED, 'date', (row) => row.createdAt), column(DUE, 'date', (row) => row.due ?? null),
  column(LINKED, 'boolean', (row) => row.alone ? 'false' : 'true'),
];

/** The records a list shows with these filters, worked out again here. An unknown dataset throws `not_found`. */
export function pageRows(store: Store, dataset: string | undefined, { q, f, tag, status }: PageFilters): StoredRecord[] {
  if (dataset === undefined) {
    let rows = recordSummaries(store);
    if (q) {
      const found = new Set([...matchingRecords(store, q).keys(), ...(/^[\p{L}\p{M}\p{N}\s]+$/u.test(q) ? findIds(store, q) : [])]);
      rows = rows.filter((row) => found.has(row.id) || matchesWords(row, q));
    }
    return askRecords(store, filterRows(rows, SUMMARY, f).map(({ id }) => id));
  }
  const collection = store.getCollection(dataset);
  const tags = tagField(collection.fields);
  const tasks = taskFields(collection.fields);
  const today = todayIso();
  const rows = store.listRecords(dataset, { search: q, limit: LIMITS.records }).records
    .filter((record) => (!tag || hasTag(record, tags, tag)) && (!status || !tasks || taskStatus(record.data, tasks, today) === status));
  return filterRows(rows, fieldColumns(collection, { field: ({ label }) => label, option: same, record: same, yes: 'true', no: 'false', changed: CHANGED, created: CREATED }), f);
}

const EVENTS = 'default-events';
/**
 * What the calendar shows from one day to another, first day first: events, and the days on which repeating events,
 * repeating tasks and birthdays fall. `days` is only there for those that come round, since their record names another day.
 */
export function calendarRows(store: Store, from: string, to: string): { id: string; days?: string[] }[] {
  const found = new Map<string, { id: string; first: string; days?: string[] }>();
  if (store.listCollections().some(({ id }) => id === EVENTS)) {
    for (const { id, data } of store.listRecords(EVENTS, { limit: LIMITS.records }).records) {
      const [first, last] = [String(data.start_date ?? ''), String(data.end_date || data.start_date || '')];
      if (first && first <= to && last >= from && !repeatOf(data.repeat)) found.set(id, { id, first });
    }
  }
  for (const { id, day } of occurrences(store, from, to)) {
    const known = found.get(id);
    if (known) known.days?.push(day); else found.set(id, { id, first: day, days: [day] });
  }
  return [...found.values()].sort((a, b) => a.first.localeCompare(b.first)).map(({ id, days }) => ({ id, ...(days ? { days } : {}) }));
}
