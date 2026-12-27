import type { Database } from 'bun:sqlite';
import { randomUUID } from 'node:crypto';
import type { Field, RecordData, RecordValue } from '../domain/fields';
import { isRepeat } from '../domain/repeat';
import type { FactSourceKind, Fact } from './types';

export const factValue = (value: RecordValue | undefined) => value === null || value === undefined ? '' : String(value).trim();
export const plainFact = (value: string) => value.normalize('NFC').replace(/\s+/g, ' ').trim();
/** The same for two values that say the same. */
export const factKey = (value: string) => plainFact(value).toLocaleLowerCase();
export const sameFact = (a: string, b: string) => factKey(a) === factKey(b);
const KIND: Record<Fact['actor'], FactSourceKind> = { user: 'person', import: 'import', model: 'model', system: 'model' };

/** Fields whose value is one plain piece of information. A repeat is a stored rule, not something learned. */
export const canFollow = (collectionId: string, field: Field, index: number) => index > 0 && !isRepeat({ id: collectionId }, field) && field.type !== 'longtext' && field.type !== 'relation' && field.type !== 'boolean';

/**
 * A fact that only says where an import got its record, by the names the import gives it. Such a thing does not go out
 * of date, and a new text says nothing about it.
 */
export const isOrigin = ({ actor, field, label }: { actor: Fact['actor']; field: string | null; label: string }) =>
  actor === 'import' && !field && /^(source|nguồn)$/i.test(label.normalize('NFC').trim());

/** The facts a person said are true as well. A damaged list counts as empty, so it never hides the record's facts. */
export function besideOf({ beside }: { beside: string }): string[] {
  try {
    const list: unknown = JSON.parse(beside);
    return Array.isArray(list) ? list.filter((id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 80) : [];
  } catch { return []; }
}

interface Compared { id: string; field: string | null; label: string; value: string; beside: string }
/** Two current facts of one name with different values, until a person settles it. Two fields that share a name are two different things. */
export function disagree(a: Compared, b: Compared) {
  return a.id !== b.id && !(a.field && b.field) && sameFact(a.label, b.label) && !sameFact(a.value, b.value)
    && !besideOf(a).includes(b.id) && !besideOf(b).includes(a.id);
}

type Author = { actor: Fact['actor']; model: string | null; kind: FactSourceKind; ref: string | null };

/** Who gave a field its value, as the version of the record written in the same transaction says it. */
function authorOf(db: Database, actor: Fact['actor'], model: string | undefined): (field: string) => Author {
  const context = db.query('SELECT actor, kind, raw_id, model, fields FROM version_context WHERE id = 1').get() as
    { actor: Fact['actor']; kind: string; raw_id: string | null; model: string | null; fields: string | null } | null;
  const by = context?.actor ?? actor;
  const plain: Author = { actor: by, model: by === 'model' ? model ?? context?.model ?? null : null, kind: KIND[by], ref: null };
  if (context?.kind !== 'process' || !context.raw_id) return () => plain;
  const evidence = JSON.parse(context.fields ?? '{}') as Record<string, { reason?: string } | undefined>;
  // An accepted import: what the person changed in it is theirs, everything else came from the text.
  return (field) => evidence[field]?.reason === 'manual' ? { actor: 'user', model: null, kind: 'person', ref: null }
    : { actor: context.model ? 'model' : 'import', model: context.model, kind: 'import', ref: context.raw_id };
}

/**
 * Keeps facts that follow a field in step with the record. It runs in the transaction that saves the
 * record, whoever saves it. Nobody said when the change happened, so the dates stay unknown.
 */
export function followFields(db: Database, recordId: string, data: RecordData, actor: Fact['actor'], model: string | undefined, now: number) {
  const rows = db.query("SELECT id, field, label, value FROM facts WHERE record_id = ? AND state = 'current' AND field IS NOT NULL").all(recordId) as
    { id: string; field: string; label: string; value: string }[];
  let author: ((field: string) => Author) | undefined;
  for (const row of rows) {
    const value = factValue(data[row.field]);
    if (value === row.value) continue;
    if (value && sameFact(value, row.value)) {
      // Only capitals or spaces: the same fact, written better.
      db.query('UPDATE facts SET value = ?, updated_at = max(?, updated_at + 1) WHERE id = ?').run(value, now, row.id);
      continue;
    }
    db.query("UPDATE facts SET state = 'past', updated_at = max(?, updated_at + 1) WHERE id = ?").run(now, row.id);
    if (!value) continue;
    author ??= authorOf(db, actor, model);
    const by = author(row.field);
    const id = randomUUID();
    db.query(`INSERT INTO facts (id, record_id, field, label, value, learned_at, state, replaces, actor, model, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 'current', ?, ?, ?, ?)`).run(id, recordId, row.field, row.label, value, now, row.id, by.actor, by.model, now);
    db.query('INSERT INTO fact_sources (fact_id, kind, ref, added_at) VALUES (?, ?, ?, ?)').run(id, by.kind, by.ref, now);
  }
}

/**
 * Gives the facts that follow a field of one record its new key and name. A fact of its own that disagrees with one that
 * is renamed gets the name too: with another name the two would no longer disagree, although nobody settled it.
 */
export function renameFacts(db: Database, recordId: string, from: string, to: { key: string; label: string }) {
  const current = db.query("SELECT id, field, label, value, beside FROM facts WHERE record_id = ? AND state = 'current'").all(recordId) as Compared[];
  const renamed = current.filter(({ field }) => field === from);
  let others = current.filter(({ field }) => field === null);
  // The list grows while it is read, so two of its own that disagree stay together as well.
  for (const fact of renamed) {
    const along = others.filter((own) => disagree(fact, own));
    others = others.filter((own) => !along.includes(own));
    renamed.push(...along);
    for (const { id } of along) db.query('UPDATE facts SET label = ? WHERE id = ?').run(to.label, id);
  }
  db.query('UPDATE facts SET field = ?, label = ? WHERE record_id = ? AND field = ?').run(to.key, to.label, recordId, from);
}

/** After a dataset's fields changed: a fact takes the new name of its field, and goes on by itself when the field is gone. */
export function followSchema(db: Database, collectionId: string, fields: Field[], now: number) {
  // When an earlier fact last changed says when it ended at the latest, so that time stays.
  const stamp = "updated_at = CASE state WHEN 'past' THEN updated_at ELSE max(?, updated_at + 1) END";
  const inside = 'record_id IN (SELECT id FROM records WHERE collection_id = ?)';
  const used = db.query(`SELECT DISTINCT field, label FROM facts WHERE field IS NOT NULL AND ${inside}`).all(collectionId) as { field: string; label: string }[];
  for (const { field: key, label } of used) {
    const index = fields.findIndex((field) => field.key === key);
    const field = fields[index];
    if (!field || !canFollow(collectionId, field, index)) {
      db.query(`UPDATE facts SET field = NULL, ${stamp} WHERE field = ? AND label = ? AND ${inside}`).run(now, key, label, collectionId);
    } else if (field.label !== label) {
      db.query(`UPDATE facts SET label = ?, ${stamp} WHERE field = ? AND label = ? AND ${inside}`).run(field.label, now, key, label, collectionId);
    }
  }
}
