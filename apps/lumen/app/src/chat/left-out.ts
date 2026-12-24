import type { Store } from '../db/store';
import { redactStoredText } from '../secrets/redact';
import type { ChatLeftOut, LeftOutIds } from './types';

/** A damaged note must not keep a chat from opening or a record from being deleted for good, so a list that is none is empty. */
const listOf = (list: unknown) => Array.isArray(list) ? list.filter((id): id is string => typeof id === 'string') : [];

/**
 * Only ids are kept with an answer, and the names are read when it is shown. One that was deleted since has no name to show.
 * Without all of the organizations nobody can say whose the records were, so they are not named either.
 */
export function leftOutNames(store: Store, ids: LeftOutIds | undefined): ChatLeftOut | undefined {
  if (!ids) return undefined;
  const named = (list: string[]) => listOf(list).flatMap((id) => {
    const record = store.links.describe(id);
    return record ? [{ ...record, title: redactStoredText(record.title.slice(0, 160)) }] : [];
  });
  const organizations = named(ids.organizations);
  return organizations.length ? { organizations, records: organizations.length === listOf(ids.organizations).length ? named(ids.records) : [] } : undefined;
}

/**
 * How many records of each dataset outside of `within` are linked to these ones. It is for the person only. Just numbers are
 * kept, so nothing has to be taken out when one of those records is deleted for good. `tagged` went along by themselves.
 */
export function linkedElsewhere(store: Store, within: readonly string[], ids: readonly string[], tagged: ReadonlySet<string> = new Set()): Record<string, number> | undefined {
  const rows = store.db.query(`WITH these AS (SELECT value AS id FROM json_each(?1)) SELECT r.collection_id AS dataset, count(*) AS n
    FROM records r JOIN collections c ON c.id = r.collection_id AND c.deleted = 0
    WHERE r.deleted = 0 AND r.collection_id NOT IN (SELECT value FROM json_each(?2)) AND r.id NOT IN (SELECT value FROM json_each(?3)) AND r.id IN (
      SELECT target_id FROM links WHERE source_id IN these AND target_id IS NOT NULL UNION SELECT source_id FROM links WHERE target_id IN these
      UNION SELECT target_id FROM record_relationships WHERE status = 'active' AND source_id IN these
      UNION SELECT source_id FROM record_relationships WHERE status = 'active' AND target_id IN these)
    GROUP BY r.collection_id ORDER BY n DESC, dataset`).all(JSON.stringify(ids.filter((id) => !tagged.has(id))), JSON.stringify(within), JSON.stringify([...tagged])) as { dataset: string; n: number }[];
  return rows.length ? Object.fromEntries(rows.map(({ dataset, n }) => [dataset, n])) : undefined;
}

/** Part of deleting records for good: takes their ids out of what every answer left out. */
export function forgetLeftOut(store: Store, ids: readonly string[]) {
  const rows = store.db.query(`SELECT id, activity FROM chat_turns WHERE json_valid(activity) AND json_type(activity, '$.leftOut') = 'object'
    AND EXISTS (SELECT 1 FROM json_each(?) WHERE instr(activity, value))`).all(JSON.stringify(ids)) as { id: string; activity: string }[];
  for (const row of rows) {
    const { leftOut, ...activity } = JSON.parse(row.activity) as { leftOut: LeftOutIds };
    const stay = (list: string[]) => listOf(list).filter((id) => !ids.includes(id));
    const organizations = stay(leftOut.organizations);
    store.db.query('UPDATE chat_turns SET activity = ? WHERE id = ?')
      .run(JSON.stringify({ ...activity, ...(organizations.length ? { leftOut: { organizations, records: organizations.length === listOf(leftOut.organizations).length ? stay(leftOut.records) : [] } } : {}) }), row.id);
  }
}
