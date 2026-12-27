import type { Database } from 'bun:sqlite';
import type { RecordData } from '../domain/fields';

type Step = { id: number; collection_id: string; data: string; actor: string };

/**
 * An organization of an earlier version was moved to a dataset of its own, and a value whose key meant something else
 * there got another key, such as `status_2`. A version from before still has the old key. This says which value that is
 * now. Versions from `until` on were written after the move and stay as they are. It is read from the versions, as a move
 * by an earlier version of Lumen left no other note of it.
 */
export function movedKeys(db: Database, recordId: string) {
  const first = db.query(`
    SELECT v.id, v.collection_id, v.data, v.actor FROM record_versions v JOIN records r ON r.id = v.record_id
    WHERE v.record_id = ?1 AND v.collection_id = r.collection_id
      AND EXISTS (SELECT 1 FROM record_versions o WHERE o.record_id = ?1 AND o.id < v.id AND o.collection_id <> v.collection_id)
    ORDER BY v.id LIMIT 1
  `).get(recordId) as Step | null;
  // The move writes two versions: one in the new dataset with the old keys, then one with the new keys.
  const second = first && db.query('SELECT id, collection_id, data, actor FROM record_versions WHERE record_id = ? AND id > ? ORDER BY id LIMIT 1')
    .get(recordId, first.id) as Step | null;
  const renamed = new Map<string, string>();
  if (first?.actor === 'system' && second?.actor === 'system' && second.collection_id === first.collection_id) {
    const [before, after] = [JSON.parse(first.data) as RecordData, JSON.parse(second.data) as RecordData];
    for (const [key, value] of Object.entries(before)) {
      const to = Object.keys(after).find((other) => !(other in before) && after[other] === value
        && other.startsWith(`${key.slice(0, 36)}_`) && /^\d+$/.test(other.slice(key.slice(0, 36).length + 1)));
      if (to) renamed.set(key, to);
    }
  }
  return { renamed, until: renamed.size ? second!.id : 0 };
}

/** Shows an older version of a record with the keys its values have now. */
export function movedFields(db: Database, recordId: string) {
  const { renamed, until } = movedKeys(db, recordId);
  return (version: { id: number; data: RecordData }): RecordData => {
    if (version.id >= until) return version.data;
    const data: RecordData = {};
    for (const [key, value] of Object.entries(version.data)) data[renamed.get(key) ?? key] = value;
    // It still needs a name.
    if (renamed.has('name')) data.name = String(version.data.name ?? '').slice(0, 200).trim();
    return data;
  };
}
