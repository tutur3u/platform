import { createHash } from 'node:crypto';
import { basename, extname } from 'node:path';
import { HistoryStore } from '../data/history';
import type { LinkedRecord, Span } from '../db/links';
import type { Store } from '../db/store';
import { LIMITS, type RecordData } from '../domain/fields';
import { localDay } from '../guidance/facts';
import { redactStoredText } from '../secrets/redact';
import { linksOf } from './connections';
import { foundIn, namesOf } from './file-topics';
import { timeOf } from './moved-files';
import { broughtBack } from './undo-note';

/** What deleting the records of a source would do, counted now. */
export interface RemovalPlan {
  /** Records that go, and their links to any other. */
  deleted: number; links: number;
  /** Records that stay because of what the person did, or because nothing proves that they did nothing, and the first of them. */
  kept: number; keeps: LinkedRecord[];
  /** Files are being read, so these numbers will not hold. */
  reading: boolean;
  /** Stands for exactly these records. Deleting asks for it, and refuses when it would be another one by then. */
  token: string;
}
const SHOWN = 5;
const hash = (text: string) => createHash('sha256').update(text).digest('hex');
/** The ones that a newer version of the file changes. */
const REREAD = ['text', 'topics', 'modified'];

/** What a record made of a file is called. */
export function fileTitle(path: string) {
  const name = basename(path);
  return redactStoredText(name.slice(0, name.length - extname(name).length).replace(/[_]+/g, ' ').trim() || name).slice(0, 200);
}

type FileOf = { id: string; path: string; textHash: string | null; mtime: number; source: string; reason: string | null };
type Version = { id: number; data: string; deleted: number; actor: string; made: number; bare: number };
const FILE = 'r.id, f.path, f.text_hash AS textHash, f.mtime, s.name AS source, f.reason FROM mind_files f JOIN mind_sources s ON s.id = f.source_id JOIN records r ON r.id = f.record_id';
/** The version that reading a file wrote first. Anything before it is not in the history, so there was nothing. */
const MADE = "(v.actor = 'import' AND v.kind != 'baseline' AND v.base_version IS NULL AND v.fields IS NOT NULL)";

/** Whether every field still holds what reading this file writes. Then it is the same as untouched, whatever happened before. */
function asRead(data: RecordData, file: FileOf, people: ReadonlySet<string>) {
  const { title, text, topics: about, source, path, modified, ...others } = data;
  const words = String(text ?? '');
  const same = (value: unknown, written: string) => String(value ?? '').trim() === written.trim();
  return same(title, fileTitle(file.path)) && same(source, file.source) && same(path, redactStoredText(file.path).slice(0, 1_000)) && same(modified, localDay(timeOf(file.mtime)))
    && Object.values(others).every((value) => value === null || value === '' || value === false)
    // The text as it was read may have ended in a space that the record never had.
    && ['', ' ', '\n', '\n\n'].some((end) => hash(words + end) === file.textHash)
    && foundIn(about, words, file.path, people);
}

/** Whether a person, or an app or model for them, changed this record after its file was read. What cannot be proven is theirs. */
function edited(versions: readonly Version[], file: FileOf, people: ReadonlySet<string>) {
  if (file.reason === 'mind_edited') return true;
  const untouched = () => asRead(JSON.parse(versions.findLast((version) => !version.deleted)?.data ?? '{}') as RecordData, file, people);
  let before: RecordData | undefined;
  for (const version of versions) {
    if (version.deleted) continue;
    const data = JSON.parse(version.data) as RecordData;
    if (!before) {
      // The history was tidied up or began later: what happened before this version can only be seen in the record itself.
      if (!version.made && !untouched()) return true;
    } else if (version.actor === 'user' || version.actor === 'model') {
      const old = before;
      const keys = [...new Set([...Object.keys(old), ...Object.keys(data)])].filter((key) => JSON.stringify(old[key] ?? null) !== JSON.stringify(data[key] ?? null));
      // Early builds did not write down that a file was read again, so it looks like an edit. The record tells which it was.
      const reread = Boolean(version.bare) && keys.includes('modified') && keys.every((key) => REREAD.includes(key));
      if (keys.length && !(reread && untouched())) return true;
    }
    before = data;
  }
  return !before;
}

/** Those of these records that somebody edited. */
function editedOf(store: Store, files: readonly FileOf[]) {
  // Most records were only ever written by reading their file. The others are looked at version by version.
  const plain = new Set((store.db.query(`SELECT g.id FROM (SELECT record_id AS id, min(id) AS first, max(actor IN ('user', 'model')) AS other
      FROM record_versions WHERE record_id IN (SELECT value FROM json_each(?1)) GROUP BY record_id) g
    JOIN record_versions v ON v.id = g.first WHERE NOT g.other AND ${MADE}`)
    .all(JSON.stringify(files.map((file) => file.id))) as { id: string }[]).map((row) => row.id));
  const people = namesOf(store)();
  const versions = store.db.query(`SELECT id, data, deleted, actor, ${MADE} AS made, fields IS NULL AND base_version IS NULL AS bare FROM record_versions v WHERE record_id = ? ORDER BY id`);
  return new Set(files.filter((file) => file.reason === 'mind_edited' || (!plain.has(file.id) && edited(versions.all(file.id) as Version[], file, people))).map((file) => file.id));
}

/**
 * Records that count as the person's own without an edit: they linked it by hand or from a chat, accepted or named a link,
 * wrote, checked or answered a fact about it, or named it in a text of theirs. Only links that Lumen made by itself, and
 * nobody changed since, do not count.
 */
function touched(store: Store, ids: string): string[] {
  const ours = '(SELECT value FROM json_each(?1))';
  const own = "l.status = 'active' AND NOT (l.origin = 'suggestion' AND coalesce(l.origin_ref, '') = 'autopilot' AND l.updated_at = l.created_at)";
  return (store.db.query(`
    SELECT l.source_id AS id FROM record_relationships l WHERE ${own} AND l.source_id IN ${ours}
    UNION SELECT l.target_id FROM record_relationships l WHERE ${own} AND l.target_id IN ${ours}
    UNION SELECT l.target_id FROM links l JOIN records s ON s.id = l.source_id AND s.deleted = 0
      WHERE l.target_id IN ${ours} AND l.source_id != l.target_id AND NOT EXISTS (SELECT 1 FROM mind_files f WHERE f.record_id = l.source_id)
    UNION SELECT record_id FROM facts WHERE record_id IN ${ours} AND (actor = 'user' OR checked_at IS NOT NULL OR state = 'refused'
      OR (state NOT IN ('suggested', 'declined') AND updated_at != learned_at AND (state = 'current' OR field IS NULL)))`).all(ids) as { id: string }[]).map((row) => row.id);
}

/** Records that another file's record names, and somebody edited that one, so the words may be theirs. */
function named(store: Store, ids: string) {
  const rows = store.db.query(`SELECT DISTINCT l.target_id AS target, ${FILE} JOIN links l ON l.source_id = r.id
    WHERE r.deleted = 0 AND l.source_id != l.target_id AND l.target_id IN (SELECT value FROM json_each(?1))`).all(ids) as (FileOf & { target: string })[];
  const theirs = editedOf(store, [...new Map(rows.map((row) => [row.id, row])).values()]);
  return rows.filter((row) => theirs.has(row.id)).map((row) => row.target);
}

/** Every live record of a source, or each of `only`, as one that goes or one that stays. */
export function sorted(store: Store, id: string, only?: readonly string[]) {
  const files = store.db.query(`SELECT ${FILE} JOIN collections c ON c.id = r.collection_id
    WHERE f.source_id = ? AND r.deleted = 0 AND c.deleted = 0 ${only ? 'AND f.record_id IN (SELECT value FROM json_each(?))' : ''} GROUP BY r.id ORDER BY f.path`)
    .all(id, ...(only ? [JSON.stringify(only)] : [])) as FileOf[];
  const all = files.map((file) => file.id);
  const ids = JSON.stringify(all);
  const kept = new Set([...touched(store, ids), ...named(store, ids), ...editedOf(store, files), ...broughtBack(store, id, all)]);
  return { goes: files.filter((file) => !kept.has(file.id)).map((file) => file.id), stays: files.filter((file) => kept.has(file.id)).map((file) => file.id) };
}

/** Counts without changing anything. Call it again in the transaction that deletes, and compare the tokens. */
export function planRemoval(store: Store, id: string, reading: boolean, only?: readonly string[]): RemovalPlan & { goes: string[] } {
  const { goes, stays } = sorted(store, id, only);
  const { links } = linksOf(store, new Set(goes));
  return {
    goes, deleted: goes.length, links, kept: stays.length, reading,
    keeps: stays.slice(0, SHOWN).flatMap((record) => store.links.describe(record) ?? []),
    token: hash(JSON.stringify([id, [...goes].sort(), [...stays].sort(), links])),
  };
}

/** Deletes them the way a person deletes records, so each can also be brought back by itself. Says which entries of the histories that wrote. */
export function deleteAll(store: Store, ids: readonly string[]): { versions: number[]; links: Span } {
  const history = new HistoryStore(store);
  const before = store.links.lastVersion();
  const versions: number[] = [];
  for (let next = 0; next < ids.length; next += LIMITS.bulk) versions.push(...history.deleteWithUndo(ids.slice(next, next + LIMITS.bulk)).undo.map(({ version }) => version));
  return { versions, links: { from: before + 1, to: store.links.lastVersion() } };
}
