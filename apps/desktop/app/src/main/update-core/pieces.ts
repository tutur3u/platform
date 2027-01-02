import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { type FileHandle, open, readdir } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * Cuts a file where its own content says so. An inserted line then moves only
 * the cuts around it, and two builds share nearly all of their pieces. The store
 * and the app must cut in the same places, so none of these numbers may change
 * without another `schema` of the list.
 */
const SMALLEST = 16 * 1024;
export const LARGEST = 256 * 1024;
/** One place in 65,536 is a cut. */
const MASK = 0xffff0000;
const WINDOW = 32;
const READ = 4 * 1024 * 1024;

const GEAR = new Uint32Array(256);
for (let i = 0, x = 123456789; i < 256; i++) {
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  GEAR[i] = x >>> 0;
}

export const sha256 = (bytes: Uint8Array): string =>
  createHash('sha256').update(bytes).digest('hex');

/** Where the piece that begins at `from` ends. 0: more bytes are needed. */
export function cut(bytes: Uint8Array, from: number, isLast: boolean): number {
  const end = Math.min(bytes.length, from + LARGEST);
  let hash = 0;
  // Only the last 32 bytes count in this hash, so the ones before are skipped.
  for (let i = from + SMALLEST - WINDOW; i < end; i++) {
    hash = ((hash << 1) + GEAR[bytes[i]!]!) >>> 0;
    if (i - from + 1 >= SMALLEST && (hash & MASK) === 0) return i + 1;
  }
  if (end - from === LARGEST || isLast) return end;
  return 0;
}

/** Each view is valid only until the next one is asked for. */
export async function* piecesOf(
  file: FileHandle
): AsyncGenerator<{ at: number; bytes: Buffer }> {
  const buffer = Buffer.allocUnsafe(READ + LARGEST);
  let held = 0;
  let at = 0;
  for (;;) {
    const { bytesRead } = await file.read(buffer, held, READ, null);
    const isLast = bytesRead === 0;
    held += bytesRead;
    const filled = buffer.subarray(0, held);
    let from = 0;
    while (from < held) {
      const to = cut(filled, from, isLast);
      if (to === 0) break;
      yield { at: at + from, bytes: filled.subarray(from, to) };
      from = to;
    }
    if (isLast) return;
    buffer.copyWithin(0, from, held);
    held -= from;
    at += from;
  }
}

export type Place = { path: string; at: number; size: number };
export type Index = {
  /** Where a piece is in this app. */
  places: Map<string, Place>;
  /** The checksums of each file, in order. */
  files: Map<string, string>;
};
export const inOrder = (hashes: readonly string[]): string => hashes.join(' ');

/** What the app on this Mac already has. Links are left out. */
export async function indexOf(
  app: string,
  active: () => void = () => {}
): Promise<Index> {
  const index: Index = { places: new Map(), files: new Map() };
  const walk = async (folder: string): Promise<void> => {
    const entries = await readdir(join(app, folder), { withFileTypes: true });
    for (const entry of entries) {
      const path = folder ? `${folder}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await walk(path);
      if (!entry.isFile()) continue;
      const file = await open(
        join(app, path),
        constants.O_RDONLY | constants.O_NOFOLLOW
      );
      try {
        const hashes: string[] = [];
        for await (const { at, bytes } of piecesOf(file)) {
          active();
          const hash = sha256(bytes);
          hashes.push(hash);
          if (!index.places.has(hash))
            index.places.set(hash, { path, at, size: bytes.length });
        }
        index.files.set(path, inOrder(hashes));
      } finally {
        await file.close();
      }
    }
  };
  await walk('');
  return index;
}
