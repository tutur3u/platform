import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { LIBRARY, PROFILES } from '../mind/types';
import { RELATIONSHIP_LABEL_MAX } from './relationships';
import type { Store } from './store';

const SETTING = 'relationship.types';
/** So many kinds of connection can have a name before their first connection. */
export const TYPES_MAX = 200;

const word = z.string().min(1).max(RELATIONSHIP_LABEL_MAX);
const typeSchema = z.object({
  id: z.string(), label: word,
  /** How it reads from the other end: "supplied by" for "supplier of". */
  reverse: word.optional(),
  /** What it was called before, the oldest first, for Undo. Null: it was only a word on connections then. */
  past: z.array(z.object({ label: word, reverse: word.optional(), known: z.boolean() })).default([]),
});
export type RelationshipType = z.infer<typeof typeSchema>;
/** A kind of connection as the pages and a chat need it. */
export interface UsedType { label: string; reverse?: string; count: number }

/** Two names that a person reads as one. SQLite folds only the letters of English. */
export const sameType = (a: string, b: string) => a.normalize('NFC').toLocaleLowerCase() === b.normalize('NFC').toLocaleLowerCase();

/**
 * The kinds of connection. The word on a connection is its kind, as before. This row adds the ones that have no
 * connection yet, and how each reads from the other end.
 */
export function readTypes(store: Store): RelationshipType[] {
  try { return z.array(typeSchema).parse(JSON.parse(store.getSetting(SETTING) ?? '[]')); } catch { return []; }
}
export const saveTypes = (store: Store, types: readonly RelationshipType[]) => store.setSetting(SETTING, types.length ? JSON.stringify(types) : null);
export const newType = (label: string, reverse?: string): RelationshipType => ({ id: randomUUID(), label, ...(reverse && { reverse }), past: [] });

/** The connections that a person can see. Those of files and of the person's own page are left out. */
const LIVE = `FROM record_relationships rr JOIN records s ON s.id = rr.source_id AND s.deleted = 0 JOIN records t ON t.id = rr.target_id AND t.deleted = 0 WHERE rr.status = 'active' AND rr.label <> ''
  AND s.collection_id NOT IN ('${LIBRARY}', '${PROFILES}') AND t.collection_id NOT IN ('${LIBRARY}', '${PROFILES}')`;
/** The connections of one kind. */
export const ofType = (store: Store, label: string): string[] =>
  (store.db.query(`SELECT rr.id, rr.label ${LIVE} ORDER BY rr.rowid`).all() as { id: string; label: string }[]).filter((row) => sameType(row.label, label)).map(({ id }) => id);

/** Every kind that has a name or a connection, the most used first. */
export function usedTypes(store: Store): UsedType[] {
  const rows = store.db.query(`SELECT rr.label, count(*) AS count ${LIVE} GROUP BY rr.label ORDER BY count DESC`).all() as { label: string; count: number }[];
  const all: UsedType[] = readTypes(store).map(({ label, reverse }) => ({ label, ...(reverse && { reverse }), count: 0 }));
  for (const { label, count } of rows) {
    const known = all.find((each) => sameType(each.label, label));
    if (known) known.count += count; else all.push({ label, count });
  }
  return all.toSorted((a, b) => b.count - a.count);
}
