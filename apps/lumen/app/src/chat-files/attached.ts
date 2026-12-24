import type { Store } from '../db/store';

/** The original a record stands for now: the newest it ever had. Undefined when it has none or that one is gone, never an older one in its place. */
export function originalOf(store: Store, record: string): string | undefined {
  const row = store.db.query(`SELECT v.raw_id AS id, EXISTS (SELECT 1 FROM raw_inputs i WHERE i.id = v.raw_id) AS here FROM record_versions v
    WHERE v.record_id = ? AND v.raw_id IS NOT NULL ORDER BY v.id DESC LIMIT 1`).get(record) as { id: string; here: number } | null;
  return row?.here ? row.id : undefined;
}

/** Whether it stands for another original by now than at that time. Without one now or then there is nothing to compare. */
export function changedSince(store: Store, record: string, time: number) {
  const now = originalOf(store, record);
  const then = store.db.query('SELECT raw_id AS id FROM record_versions WHERE record_id = ? AND raw_id IS NOT NULL AND ts <= ? ORDER BY record_versions.id DESC LIMIT 1').get(record, time) as { id: string } | null;
  return Boolean(now && then && then.id !== now);
}
