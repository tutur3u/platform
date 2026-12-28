import { RecordTimelines } from '../data/record-timeline';
import type { Store } from '../db/store';
import type { RecordValue } from '../domain/fields';
import { localDay } from './dates';
import { factValue, sameFact } from './follow';
import type { Period } from './when';

/** How many of the records changed in a time go along with a question about it. */
export const CHANGED = 20;
const ENTRIES = 6;
const FIELDS = 8;
const CHARS = 160;

/** The first and the last moment of a period, by this computer's clock. */
function moments({ from, until }: Period, now: number) {
  const at = (day: string, add: number) => { const [y, m, d] = day.split('-').map(Number); return new Date(y!, m! - 1, d! + add).getTime(); };
  return [from ? at(from, 0) : 0, Math.min(now, until ? at(until, 1) - 1 : now)] as const;
}

/** Live records that were written in one of the periods, the last changed first. Only from what the question may read. */
export function changedRecords(store: Store, periods: Period[], scope: { collections: readonly string[]; ids?: readonly string[] }, now = Date.now()) {
  const found = new Map<string, number>();
  for (const period of periods) {
    const rows = store.db.query(`
      SELECT v.record_id AS id, max(v.ts) AS ts FROM record_versions v JOIN records r ON r.id = v.record_id AND r.deleted = 0
      WHERE v.ts BETWEEN ?1 AND ?2 AND v.kind != 'baseline' AND r.collection_id IN (SELECT value FROM json_each(?3))
        AND (?4 IS NULL OR r.id IN (SELECT value FROM json_each(?4)))
      GROUP BY v.record_id
    `).all(...moments(period, now), JSON.stringify(scope.collections), scope.ids ? JSON.stringify(scope.ids) : null) as { id: string; ts: number }[];
    for (const { id, ts } of rows) found.set(id, Math.max(ts, found.get(id) ?? 0));
  }
  return [...found].sort((a, b) => b[1] - a[1]).map(([id]) => id);
}

/**
 * What was written on one record in the periods, the newest first: which fields, from what to what, and how many changes
 * there are in all. Other records are not named, as they may be out of scope. A value a person decided against is left out.
 */
export function changesForAsk(store: Store, recordId: string, periods: Period[], now = Date.now()) {
  const spans = periods.map((period) => moments(period, now));
  const { fields } = store.getCollection(store.getRecord(recordId).collectionId);
  const refused = store.db.query("SELECT field, label, value FROM facts WHERE record_id = ? AND state = 'refused'").all(recordId) as { field: string | null; label: string; value: string }[];
  const { entries, oldFields } = new RecordTimelines(store).written(recordId, Math.min(...spans.map(([from]) => from)), Math.max(...spans.map(([, until]) => until)));
  const known = new Map([...oldFields, ...fields].map((field) => [field.key, field]));
  const side = (name: 'from' | 'to', key: string, label: string, value: RecordValue) =>
    refused.some((fact) => (fact.field === key || sameFact(fact.label, label)) && sameFact(fact.value, factValue(value))) ? {}
      : { [name]: typeof value === 'string' && value.length > CHARS ? `${value.slice(0, CHARS)}…` : value };
  const changes = entries.flatMap((entry): object[] => {
    if (entry.kind === 'baseline' || !spans.some(([from, until]) => entry.ts >= from && entry.ts <= until)) return [];
    const on = localDay(entry.ts);
    if (entry.kind === 'created') return [{ on, what: 'created' }];
    if (!entry.changes.length) return entry.kind === 'deleted' || entry.kind === 'restored' ? [{ on, what: entry.kind }] : [];
    const more = entry.changes.length - FIELDS;
    return [{ on, what: entry.kind === 'restored' ? 'restored' : 'changed', fields: entry.changes.slice(0, FIELDS).map(({ key, before, after }) => {
      const field = known.get(key);
      const label = field?.label ?? key;
      return field?.type === 'relation' ? { field: label } : { field: label, ...side('from', key, label, before), ...side('to', key, label, after) };
    }), ...(more > 0 ? { moreFields: more } : {}) }];
  });
  return { changes: changes.slice(0, ENTRIES), total: changes.length };
}
