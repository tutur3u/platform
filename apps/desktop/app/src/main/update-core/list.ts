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

const isTarget = (to: unknown): to is string =>
  typeof to === 'string' &&
  to.length > 0 &&
  to.length <= 1024 &&
  !/[\0-\x1f\\]/.test(to) &&
  to.split('/').every((part) => part !== '' && part !== '.');

/** Where macOS ends up, also through other links. It never leaves the app. */
function follow(from: string, links: ReadonlyMap<string, string>): void {
  const here = from.split('/').slice(0, -1);
  const left = links.get(sameName(from))!.split('/');
  // As many links as macOS itself follows.
  let most = 32;
  while (left.length > 0) {
    const part = left.shift()!;
    if (part === '..') {
      must(here.length > 0);
      here.pop();
      continue;
    }
    here.push(part);
    const next = links.get(sameName(here.join('/')));
    if (next === undefined) continue;
    must(--most > 0);
    here.pop();
    left.unshift(...next.split('/'));
  }
}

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
  const links = new Map<string, string>();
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
      must(has(entry, 'is path to') && isTarget(entry.to));
      links.set(name, entry.to);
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
  for (const entry of list.entries)
    if (entry.is === 'link') follow(entry.path, links);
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
