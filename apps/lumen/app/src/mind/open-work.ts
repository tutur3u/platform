import type { Store } from '../db/store';
import type { RecordData } from '../domain/fields';
import { finished, localDay, RULES, TASKS } from '../guidance/facts';
import { dueField } from '../ui/lib/due-field';

const DAY = 86_400_000;

/** A record of any dataset that has a due date and is not finished. */
export interface OpenWork { id: string; collectionId: string; title: string; date: string; field: string; task: boolean; high: boolean }

/** Unfinished work with a due date, the earliest first. The rules are those of "What next" on a record. */
export function openWork(store: Store): OpenWork[] {
  return store.listCollections().flatMap(({ id: collectionId, fields }) => {
    const due = dueField(fields);
    if (!due) return [];
    const rows = store.db.query(`SELECT id, data FROM records WHERE collection_id = ? AND deleted = 0 AND synthetic = 0
      AND json_extract(data, '$.${due.key}') GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'`).all(collectionId) as { id: string; data: string }[];
    return rows.flatMap((row) => {
      const data = JSON.parse(row.data) as RecordData;
      return finished(fields, data) ? [] : [{
        id: row.id, collectionId, title: String(data[fields[0]!.key] ?? ''), date: String(data[due.key]), field: due.key,
        task: collectionId === TASKS, high: data.priority === 'high',
      }];
    });
  }).sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1);
}

/** The days that decide what is late and what is close. */
export const workDays = (now: number) => ({ yesterday: localDay(now - DAY), today: localDay(now), until: localDay(now + RULES.soon * DAY) });
