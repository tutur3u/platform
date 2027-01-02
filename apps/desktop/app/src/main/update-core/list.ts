import { promisify } from 'node:util';
import { brotliDecompress } from 'node:zlib';
import { posix } from 'node:path';
import { isHash, must, type Offer, UpdateFailed } from './offer.ts';
import { LARGEST, sha256 } from './pieces.ts';

const unpack = promisify(brotliDecompress);
const TEXT_LIMIT = 32 * 1024 * 1024;
const MOST_ENTRIES = 20_000;
/** Far above the size of any of our apps. */
const APP_LIMIT = 2 * 1024 ** 3;

export type Piece = [hash: string, size: number];
export type Entry =
  | { path: string; is: 'folder' }
  | { path: string; is: 'link'; to: string }
  | { path: string; is: 'file'; runs: boolean; pieces: Piece[] };
export type FileList = { schema: 1; entries: Entry[] };

const isPath = (path: unknown): path is string =>
  typeof path === 'string' &&
  path.length > 0 &&
  path.length <= 1024 &&
  !/[\0-\x1f\\]/.test(path) &&
  path.split('/').every((part) => part !== '' && part !== '.' && part !== '..');

/** A link stays inside of the app, also step by step. */
const isInside = (from: string, to: unknown): to is string => {
  if (typeof to !== 'string' || !to || to.length > 1024) return false;
  if (/[\0-\x1f\\]/.test(to) || to.startsWith('/')) return false;
  let depth = from.split('/').length - 1;
  for (const part of to.split('/')) {
    if (part === '' || part === '.') return false;
    depth += part === '..' ? -1 : 1;
    if (depth < 0) return false;
  }
  return true;
};

/** A Mac takes these two for the same name. */
const sameName = (path: string) =>
  path.normalize('NFD').toLowerCase().normalize('NFD');

const has = (value: object, fields: string) =>
  Object.keys(value).sort().join(' ') === fields;

/** Throws unless each entry can only end up inside of the one app folder. */
export function checkList(value: unknown): FileList {
  const list = value as FileList;
  must(list && typeof list === 'object' && has(list, 'entries schema'));
  must(list.schema === 1 && Array.isArray(list.entries));
  must(list.entries.length > 0 && list.entries.length <= MOST_ENTRIES);
  const names = new Set<string>();
  const folders = new Set(['.']);
  let total = 0;
  for (const entry of list.entries) {
    must(entry && typeof entry === 'object' && isPath(entry.path));
    const name = sameName(entry.path);
    must(!names.has(name));
    names.add(name);
    // Only a real folder holds something, so nothing is written through a link.
    must(folders.has(posix.dirname(entry.path)));
    if (entry.is === 'folder') {
      must(has(entry, 'is path'));
      folders.add(entry.path);
    } else if (entry.is === 'link') {
      must(has(entry, 'is path to') && isInside(entry.path, entry.to));
    } else {
      must(entry.is === 'file' && has(entry, 'is path pieces runs'));
      must(typeof entry.runs === 'boolean' && Array.isArray(entry.pieces));
      for (const piece of entry.pieces) {
        must(Array.isArray(piece) && piece.length === 2 && isHash(piece[0]));
        const size = piece[1];
        must(Number.isSafeInteger(size) && size > 0 && size <= LARGEST);
        total += size;
        must(total <= APP_LIMIT);
      }
    }
  }
  return list;
}

/** The list that the signed offer names, and no other. */
export async function readList(
  packed: Buffer,
  { list }: Pick<Offer, 'list'>
): Promise<FileList> {
  must(packed.length === list.size && sha256(packed) === list.sha256);
  let value: unknown;
  try {
    const text = await unpack(packed, { maxOutputLength: TEXT_LIMIT });
    value = JSON.parse(text.toString('utf8'));
  } catch {
    throw new UpdateFailed('refused');
  }
  return checkList(value);
}
