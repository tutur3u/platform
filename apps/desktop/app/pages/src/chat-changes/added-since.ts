import type { Database } from 'bun:sqlite';
import { z } from 'zod';
import type { LinkedRecord, LinkIndex } from '../db/links';
import { RECORD_ID, type RecordData, type RecordValue, sameValue } from '../domain/fields';
import { LumenError } from '../errors';
import { redactStoredText } from '../secrets/redact';

/** What Lumen itself writes beside a change. Nobody said it, so a receipt leaves it out. */
export const OWN_FIELDS = ['repeat', 'modified'];
/** So many names of a kind are said. The rest is a number. */
const NAMED = 3;
const SHORT = 60;

export interface Named { names: string[]; more: number }
/** What a new entry got after it was saved, and what of the save can still go. */
export interface AddedSince {
  recordId: string;
  title: string;
  collectionId: string;
  connected: Named;
  mentioned: Named;
  facts: Named;
  /** Files and texts that were read into it, or that wait for a yes to be. */
  files: Named;
  /** Fields that say something else now, by their keys. */
  changed: string[];
  /** Fields that still say what the save wrote. Only these can be emptied while the entry stays. */
  back: string[];
}
/** The entries that stay, each with the fields to empty, as the person saw them. */
export const keepSchema = z.record(z.string().regex(RECORD_ID), z.array(z.string().max(80)).max(200));
export type Keep = Readonly<z.infer<typeof keepSchema>>;

/** Undo found new entries that somebody added something to. They are not deleted, and nothing else is undone either. */
export class AddedToNew extends LumenError {
  constructor(readonly entries: AddedSince[]) { super('chat_change_added', 409, JSON.stringify(entries)); }
}

const short = (text: string) => { const plain = redactStoredText(text).replace(/\s+/g, ' ').trim(); return plain.length > SHORT ? `${plain.slice(0, SHORT - 1)}…` : plain; };
const named = (all: string[]): Named => { const names = all.filter(Boolean).slice(0, NAMED).map(short); return { names, more: all.length - names.length }; };
const empty = (value: RecordValue | undefined) => value === null || value === undefined || value === '';

/** The facts a person has or had about a record, also those that belong to no field. A suggestion is nobody's word yet. */
export const factsAbout = (db: Database, recordId: string) =>
  db.query("SELECT field, label, value FROM facts WHERE record_id = ? AND state IN ('current', 'past', 'refused') ORDER BY learned_at, rowid").all(recordId) as { field: string | null; label: string; value: string }[];

/**
 * What somebody added to a new entry since it was saved: a connection, a note or other entry that names it, a file read into it, a fact, another value.
 * The change's own connections are gone by then. Null when it is as the save left it.
 */
export function addedSince(db: Database, links: LinkIndex, record: LinkedRecord, version: number, saved: RecordData, now: RecordData): Omit<AddedSince, 'back'> | null {
  const { id } = record;
  const title = (other: string) => links.describe(other)?.title ?? '';
  const ends = (rows: unknown[]) => [...new Set((rows as { id: string }[]).map((row) => row.id))];
  // A connection that Lumen made by itself, and nobody touched, is nobody's addition.
  const connected = ends(db.query(`SELECT CASE WHEN source_id = ?1 THEN target_id ELSE source_id END AS id FROM record_relationships
    WHERE status = 'active' AND (source_id = ?1 OR target_id = ?1)
      AND NOT (origin = 'suggestion' AND origin_ref IS 'autopilot' AND updated_at = created_at) ORDER BY created_at, rowid`).all(id));
  const mentioned = ends(db.query('SELECT source_id AS id FROM links WHERE target_id = ?1 AND source_id <> ?1 ORDER BY rowid').all(id)).filter((other) => !connected.includes(other));
  // Also when it said nothing new and left every value as it was. The file it was made from is no addition.
  const files = (db.query(`SELECT i.title AS name FROM (SELECT raw_id FROM record_versions WHERE record_id = ?1 AND id > ?2 AND raw_id IS NOT NULL
      UNION SELECT raw_id FROM raw_reviews WHERE record_id = ?1 AND state != 'discarded') r LEFT JOIN raw_inputs i ON i.id = r.raw_id
      WHERE r.raw_id NOT IN (SELECT raw_id FROM record_versions WHERE record_id = ?1 AND id <= ?2 AND raw_id IS NOT NULL)
    UNION ALL SELECT path FROM mind_files WHERE record_id = ?1`).all(id, version) as { name: string | null }[]).map(({ name }) => name ?? '');
  const facts = factsAbout(db, id).map(({ label, value }) => value ? `${label}: ${value}` : label);
  const other = [...new Set([...Object.keys(saved), ...Object.keys(now)])].filter((key) => !sameValue(saved[key], now[key]));
  if (!connected.length && !mentioned.length && !facts.length && !files.length && !other.length) return null;
  const said = other.filter((key) => !OWN_FIELDS.includes(key));
  return { recordId: id, title: short(record.title), collectionId: record.collectionId, connected: named(connected.map(title)), mentioned: named(mentioned.map(title)), facts: named(facts), files: named(files), changed: said.length ? said : other };
}

/**
 * The entry without the values that the save wrote and nobody touched since. The title stays, and so does what a fact speaks about and what the
 * entry cannot be without, such as the day of an event. `check` says how an edit would leave the entry, or null when it cannot say that.
 */
export function withoutSaved(titleKey: string, saved: RecordData, now: RecordData, held: ReadonlySet<string>, check: (data: RecordData) => RecordData | null, only?: readonly string[]) {
  const keys = Object.keys(saved).filter((key) => key !== titleKey && !OWN_FIELDS.includes(key) && !held.has(key) && !empty(saved[key]) && sameValue(saved[key], now[key]) && (!only || only.includes(key)));
  const without = (gone: readonly string[]) => check({ ...now, ...Object.fromEntries(gone.map((key) => [key, null])) });
  let gone: string[] = without(keys) ? keys : [];
  if (!gone.length) {
    // Two can hold only together, such as the times an event starts and ends.
    for (const some of [...keys.map((key) => [key]), ...keys.flatMap((a, at) => keys.slice(at + 1).map((b) => [a, b]))]) {
      if (!some.some((key) => gone.includes(key)) && without([...gone, ...some])) gone = [...gone, ...some];
    }
  }
  const data = without(gone) ?? now;
  // A field that Lumen fills by itself again, such as the state of a task, was not emptied.
  return { data, back: keys.filter((key) => gone.includes(key) && !sameValue(data[key], now[key])) };
}
