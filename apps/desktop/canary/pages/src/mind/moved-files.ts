import type { Database } from 'bun:sqlite';
import { basename, extname } from 'node:path';
import type { FoundFile, Look } from './files';
import { shareOf } from './read-share';
import type { FileState } from './types';

/** What Lumen remembers of a file it looked at. */
export type FileRow = { path: string; size: number; mtime: number; text_hash: string | null; record_id: string | null; state: FileState; reason: string | null; /** When its text was read. */ updated_at: number };
/** A new file that was read and may be one that Lumen knows from another place. `write` makes a record of it. */
export interface Held<Result> { file: FoundFile; textHash: string; reason: string | null; /** The text is all there is in the file, so the same text is the same file. */ exact: boolean; write: () => Result }
type Read = Pick<Held<unknown>, 'file' | 'textHash' | 'reason' | 'exact'>;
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

/**
 * The file that this one was before, when there is no doubt: the same size, time and text, and only one of each. Where the
 * text is not all there is, as with pictures, a key that was taken out or a long file, only the time tells files apart, so it
 * has to be a time that no other file is likely to have. In any doubt it is a new file: a wrong record is worse than a new one.
 */
export function wasBefore(held: Read, read: readonly Read[], { added, gone, here }: SameSize) {
  // One of them could not be read, so it may be the same file.
  if (read.length !== added.length || read.some((other) => other !== held && other.textHash === held.textHash)) return null;
  if (here.some((row) => row.text_hash === held.textHash)) return null;
  if (!held.exact && coarse(held.file.mtime)) return null;
  // One whose text is not known any more may be the same too, and so may one that has been gone for longer.
  const [before, ...others] = gone.filter((row) => row.text_hash === held.textHash || !row.text_hash || row.reason === 'mind_edited');
  return before && !others.length && known(before) && before.text_hash === held.textHash && before.mtime === held.file.mtime && before.reason === held.reason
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
