import type { Store } from '../db/store';

/** The original a record stands for now: the newest it ever had. Undefined when it has none or that one is gone, never an older one in its place. */
export function originalOf(store: Store, record: string): string | undefined {
  const row = store.db.query(`SELECT v.raw_id AS id, EXISTS (SELECT 1 FROM raw_inputs i WHERE i.id = v.raw_id) AS here FROM record_versions v
    WHERE v.record_id = ? AND v.raw_id IS NOT NULL ORDER BY v.id DESC LIMIT 1`).get(record) as { id: string; here: number } | null;
  return row?.here ? row.id : undefined;
}
