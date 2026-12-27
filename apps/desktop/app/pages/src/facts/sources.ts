import type { Database } from 'bun:sqlite';

/**
 * Forgets what was read in these records or chat messages. A suggestion goes with its source, because
 * all of it came from there. A fact a person accepted stays, without the quote and the reference.
 */
export function forgetFactSources(db: Database, refs: readonly string[]) {
  const list = JSON.stringify(refs);
  db.query(`DELETE FROM facts WHERE state IN ('suggested', 'declined')
    AND id IN (SELECT fact_id FROM fact_sources WHERE ref IN (SELECT value FROM json_each(?)))`).run(list);
  db.query('UPDATE fact_sources SET ref = NULL, version_id = NULL, quote = NULL WHERE ref IN (SELECT value FROM json_each(?))').run(list);
}

/** The same for the messages of a chat, or those from `seq` on. */
export function forgetChatFacts(db: Database, thread: string, seq = 0) {
  const rows = db.query('SELECT id FROM chat_turns WHERE thread_id = ? AND (seq >= ? OR ? = 0)').all(thread, seq, seq) as { id: string }[];
  if (rows.length) forgetFactSources(db, rows.map((row) => row.id));
}

/**
 * The record that stands where this one stood before it was moved, or before its move was undone. A source keeps the
 * record it was read in, so that deleting only that one for good takes its words along. This is for showing and
 * exporting it. A record that is not deleted stands for itself.
 */
export function placeOf(db: Database, id: string) {
  const next = db.query(`SELECT p.record_id AS id FROM records r
    JOIN record_versions v ON v.id = (SELECT max(id) FROM record_versions WHERE record_id = r.id)
    JOIN record_versions p ON p.id = v.base_version AND p.record_id != v.record_id
    WHERE r.id = ? AND r.deleted = 1 AND v.deleted = 1`);
  const seen = new Set([id]);
  let last = id;
  // A set also visits what is added to it on the way, and nothing twice.
  for (const one of seen) {
    const place = next.get(one) as { id: string } | null;
    last = one;
    if (place) seen.add(place.id);
  }
  return last;
}
