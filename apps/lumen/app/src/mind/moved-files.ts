import type { Database } from 'bun:sqlite';
import { createHash } from 'node:crypto';
import { basename, extname } from 'node:path';
import { LIMITS } from '../domain/fields';
import { redactStoredText } from '../secrets/redact';
import type { FoundFile, Look } from './files';
import { cutOf, shareOf } from './read-share';
import type { FileState } from './types';

/** What Lumen remembers of a file it looked at. */
export type FileRow = { path: string; size: number; mtime: number; text_hash: string | null; record_id: string | null; state: FileState; reason: string | null; /** When its text was read. */ updated_at: number };
export const COLUMNS = 'path, size, mtime, text_hash, record_id, state, reason, updated_at';
/** Further back than the time of any file. A file that is read once more has its time moved by this, so that it stays known. */
const AGAIN = 1_000_000_000_000_000;
export const againAt = (mtime: number) => mtime - AGAIN;
/** For a query of `mind_files`: moves the time of those that were not marked before. */
export const MARK_AGAIN = `mtime = CASE WHEN mtime < -${AGAIN / 2} THEN mtime ELSE mtime - ${AGAIN} END`;
/** The time the file had when it was read, whether or not it is read once more. -1 when that is not known. */
export const timeOf = (mtime: number) => mtime < -AGAIN / 2 ? mtime + AGAIN : mtime;
/** Whether a file is read once more although nothing about it changed. */
export const readsAgain = (mtime: number) => mtime === -1 || mtime < -AGAIN / 2;

/** A new file that was read and may be one that Lumen knows from another place. `write` makes a record of it. */
export interface Held<Result> { file: FoundFile; textHash: string; reason: string | null; /** The text is all there is in the file, so the same text is the same file. */ exact: boolean; /** The same as an older version read it: without what is only seen in it, or without the line about what was left out. */ plain?: AsKept; write: () => Result }
/** What became of one file that was read. */
export interface Outcome { state: 'done' | 'skipped' | 'failed' | 'undone'; reason: string | null; created: boolean; changed: boolean; moved?: true; /** Known before. */ still?: true; recordId: string | null }
/** What became of a list of files. */
export interface Pass { read: number; cut: number; /** Everything was gone through. */ whole: boolean; /** The time for pictures was over first. */ left?: boolean }
type Read = Pick<Held<unknown>, 'file' | 'textHash' | 'reason' | 'exact' | 'plain'>;
type AsKept = { textHash: string; reason: string | null };
/** What is remembered of a text that a record is made of. */
export function asKept(whole: string): AsKept {
  const text = redactStoredText(whole).trim();
  return { textHash: createHash('sha256').update(text.slice(0, LIMITS.longtext).trim()).digest('hex'), reason: cutOf(text) };
}
/** What there is of one size: the new files that are opened to be compared, and what Lumen knows already. */
export interface SameSize { added: FoundFile[]; gone: FileRow[]; here: FileRow[] }

/** More new files of one size than this are not kept open to be compared. They become records of their own. */
const TOGETHER = 50;
/**
 * Its record was made from exactly this file, which was still there at the last look. One that has been gone for longer may be
 * an earlier copy of the same template. Where the person changed the text, a newer file may have been passed over.
 */
const known = ({ record_id, text_hash, state, reason }: FileRow) => Boolean(record_id && text_hash)
  && state === 'done' && (reason === null || Boolean(shareOf(reason)));

/**
 * New files that could be ones that are gone, as they have the same size. Only after a look that saw everything: where a
 * folder stayed closed, is too deep or changed meanwhile, a file that seems to be gone may be there, or a second copy.
 */
export function movedGroups(look: Look, truncated: boolean, rows: ReadonlyMap<string, FileRow>, files: readonly FoundFile[], changed: readonly FoundFile[]) {
  const groups = new Map<number, SameSize>();
  if (truncated || look.locked.length || look.deep.length || look.changing) return { groups, order: changed };
  const found = new Set(files.map(({ path }) => path));
  const opened = new Set(changed);
  const added = Map.groupBy(files.filter(({ path }) => !rows.has(path)), ({ size }) => size);
  const before = Map.groupBy(rows.values(), ({ size }) => size);
  for (const [size, group] of added) {
    const same = before.get(size) ?? [];
    const gone = same.filter(({ path }) => !found.has(path));
    // One that stays closed because of its name could be the same file, and nobody can tell.
    if (group.length <= TOGETHER && gone.some(known) && group.every((file) => opened.has(file))) groups.set(size, { added: group, gone, here: same.filter(({ path }) => found.has(path)) });
  }
  const compared = new Set([...groups.values()].flatMap((group) => group.added));
  // Those of one size follow each other, so that no more than these are kept open.
  return { groups, order: groups.size ? [...changed.filter((file) => !compared.has(file)), ...compared] : changed };
}

const WORD = /\p{L}[\p{L}\p{M}]*|\p{N}+/gu;
const nameOf = (path: string) => basename(path, extname(path)).normalize('NFC').toLowerCase();
/**
 * Whether the new name is the old one and more, such as "plan backup" or "old plan". Then the file may have been set aside, to
 * go on under the old name. The record stays with the old name, and the file set aside is a new one.
 */
export function setAside(from: string, to: string) {
  const [old, now] = [nameOf(from), nameOf(to)];
  if (old === now) return false;
  const [short, long] = [old, now].map((name) => ` ${(name.match(WORD) ?? []).join(' ')} `) as [string, string];
  return now.startsWith(old) || now.endsWith(old) || long.includes(short);
}

/** Zips and some disks and programs keep times in whole seconds, or give all files the same. Many files can share one of those. */
const coarse = (mtime: number) => mtime % 1_000 === 0;

/** Whether both hold all of their file, or both only the beginning. Two lengths have to be the same, and an earlier version did not count every file to its end. */
function cutAlike(before: string | null, now: string | null) {
  if (before === now) return true;
  const [old, share] = [shareOf(before), shareOf(now)];
  return Boolean(old && share) && (old!.total === null || share!.total === null);
}

/**
 * The file that this one was before, when there is no doubt: the same size, time and text, and only one of each. Where the
 * text is not all there is, as with pictures, a key that was taken out or a long file, only the time tells files apart, so it
 * has to be a time that no other file is likely to have. In any doubt it is a new file: a wrong record is worse than a new one.
 * A PDF that was read before its scanned pages could be is known by the text without them, and an Excel file by the text without Lumen's line above it.
 */
export function wasBefore(held: Read, read: readonly Read[], { added, gone, here }: SameSize) {
  // One of them could not be read, so it may be the same file.
  const same = (hash: string | null | undefined) => Boolean(hash) && (hash === held.textHash || hash === held.plain?.textHash);
  if (read.length !== added.length || read.some((other) => other !== held && (same(other.textHash) || same(other.plain?.textHash)))) return null;
  if (here.some((row) => same(row.text_hash))) return null;
  if (!held.exact && coarse(held.file.mtime)) return null;
  // One whose text is not known any more may be the same too, and so may one that has been gone for longer.
  const [before, ...others] = gone.filter((row) => same(row.text_hash) || !row.text_hash || row.reason === 'mind_edited');
  return before && !others.length && known(before) && same(before.text_hash) && timeOf(before.mtime) === held.file.mtime
    && cutAlike(before.reason, (before.text_hash === held.textHash ? held : held.plain!).reason)
    && !setAside(before.path, held.file.path) ? before : null;
}

/**
 * Whether an older version of the record brought its title or path back, and Lumen itself had written that. It may name an
 * earlier place then. What the person typed stays theirs, also when it is the name that the file once had.
 */
export function broughtBack(db: Database, record: string, field: 'title' | 'path') {
  const versions = db.query(`SELECT id, actor, kind, base_version AS base, json_extract(data, '$.${field}') AS value FROM record_versions WHERE record_id = ? AND deleted = 0 ORDER BY id`)
    .all(record) as { id: number; actor: string; kind: string; base: number | null; value: unknown }[];
  let at = versions.length - 1;
  for (let back = false; at >= 0; back = true) {
    while (at && versions[at - 1]!.value === versions[at]!.value) at -= 1;
    const { actor, kind, base } = versions[at]!;
    // Where the history was tidied up, nobody can tell who wrote what its first version holds. Later ones changed it themselves.
    if (kind !== 'restore') return back && actor === 'import' && (at > 0 || (kind !== 'baseline' && base === null));
    const from = versions.findIndex((version) => version.id === base);
    if (from >= at) return false;
    at = from;
  }
  return false;
}
