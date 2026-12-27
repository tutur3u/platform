import { createHash } from 'node:crypto';
import type { Store } from '../db/store';
import type { Field, RecordData } from '../domain/fields';
import { IDENTITY, ORGANIZATIONS, PROFILES } from '../mind/types';
import { redactStoredText } from '../secrets/redact';

export const LIMITS = {
  /** Records considered, the most recently changed first. */
  records: 3_000,
  /** Characters of text kept per record. */
  text: 6_000,
  title: 160,
} as const;

/** A record as a model may see it. `hash` changes only when its title or text does. */
export interface Source {
  id: string;
  collectionId: string;
  dataset: string;
  title: string;
  text: string;
  hash: string;
  revision: number;
}

/** A record's title and written text. Numbers, dates, choices and relations say nothing about what it is about. */
export function written(fields: Field[], data: RecordData) {
  const title = String(data[fields[0]?.key ?? ''] ?? '');
  const text = fields.slice(1).flatMap((field) => {
    const value = data[field.key];
    return (field.type === 'text' || field.type === 'longtext') && typeof value === 'string' && value.trim() ? [value] : [];
  }).join('\n').slice(0, LIMITS.text);
  return { title, text, hash: createHash('sha256').update(JSON.stringify([title, text])).digest('hex').slice(0, 16) };
}

/** The contact who is the person using Lumen is always among the records, however long ago it was edited. */
const self = (store: Store) => (JSON.parse(store.getSetting(IDENTITY) ?? '{}') as { record?: string | null }).record ?? '';

/** Live records, without samples, the profile and the organizations, which a model gets apart from them. */
export function readRecords(store: Store, only?: readonly string[]) {
  const collections = new Map(store.listCollections().map((item) => [item.id, item]));
  const rows = store.db.query(`
    SELECT r.id, r.collection_id, r.data, r.updated_at FROM records r JOIN collections c ON c.id = r.collection_id
    WHERE r.deleted = 0 AND c.deleted = 0 AND r.synthetic = 0 AND r.collection_id NOT IN (?, ?)
      AND (? IS NULL OR r.collection_id IN (SELECT value FROM json_each(?)))
    ORDER BY r.id = ? DESC, r.updated_at DESC, r.rowid DESC LIMIT ?`)
    .all(PROFILES, ORGANIZATIONS, only ? '' : null, JSON.stringify(only ?? []), self(store), LIMITS.records + 1) as
    { id: string; collection_id: string; data: string; updated_at: number }[];
  const records = new Map<string, Source>();
  for (const row of rows.slice(0, LIMITS.records)) {
    const collection = collections.get(row.collection_id);
    if (!collection) continue;
    records.set(row.id, {
      id: row.id, collectionId: row.collection_id, dataset: collection.name, revision: row.updated_at,
      ...written(collection.fields, JSON.parse(row.data) as RecordData),
    });
  }
  return { records, truncated: rows.length > LIMITS.records };
}

const READ = 'graph.suggest.read';
/** Which text of each record a model has read, by record id. */
export const readMarks = (store: Store) => new Map(Object.entries(JSON.parse(store.getSetting(READ) ?? '{}') as Record<string, string>));
export const saveMarks = (store: Store, marks: Map<string, string>) => store.setSetting(READ, JSON.stringify(Object.fromEntries(marks)));
export const forgetMarks = (store: Store) => store.setSetting(READ, null);

/** What a record said at a moment, when its history goes back that far. */
export function writtenAt(store: Store, fields: Field[], id: string, time: number) {
  const row = store.db.query('SELECT data FROM record_versions WHERE record_id = ? AND ts <= ? AND deleted = 0 ORDER BY ts DESC, id DESC LIMIT 1')
    .get(id, time) as { data: string } | null;
  return row && written(fields, JSON.parse(row.data) as RecordData);
}

export const line = (text: string, max: number) => redactStoredText(text).replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim().slice(0, max);

/** The start of a text, and the part that names one of the given titles when that comes later. */
export function excerpt(text: string, max: number, titles: readonly string[] = []) {
  const plain = line(text, LIMITS.text);
  if (plain.length <= max) return plain;
  const lower = plain.toLowerCase();
  const head = Math.floor(max * 0.6);
  for (const title of titles) {
    const at = title.length > 4 ? lower.indexOf(title.toLowerCase(), head) : -1;
    if (at !== -1) return `${plain.slice(0, head)} … ${plain.slice(Math.max(head, at - 60), at - 60 + max - head)}`;
  }
  return `${plain.slice(0, max)}…`;
}
