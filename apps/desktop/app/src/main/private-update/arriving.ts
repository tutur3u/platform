import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Meter } from '../update-core/meter.ts';

const LOOK_MS = 500;
/** Here the reader of GitHub says where git keeps what it loads. */
export const PLACE = 'place';
const FOLDER = /^\/private\/tmp\/canary-[a-zA-Z0-9_-]{1,64}$/;

/**
 * The bytes that git has loaded so far, also of a piece that is not whole yet.
 * Git writes each piece to a file of its own while it comes. Only the sizes are
 * read. Null: nobody can tell now.
 */
export function arrivedIn(dir: string, folder = FOLDER): number | null {
  try {
    const file = join(dir, PLACE);
    const info = lstatSync(file);
    if (!info.isFile() || info.size > 128) return null;
    const place = readFileSync(file, 'utf8');
    if (!folder.test(place)) return null;
    const packs = join(place, 'repo/objects/pack');
    return readdirSync(packs)
      .filter((name) => /^tmp_pack_|\.pack$/.test(name))
      .reduce((sum, name) => sum + lstatSync(join(packs, name)).size, 0);
  } catch {
    // It has not begun, it is over, or git has just renamed the file.
    return null;
  }
}

/** Looks twice a second while a piece comes. The result ends that. */
export function watchArriving(
  dir: string,
  meter: Meter,
  read: (dir: string) => number | null = arrivedIn
): () => void {
  const timer = setInterval(() => {
    const bytes = read(dir);
    if (bytes !== null) meter.arrived(bytes);
  }, LOOK_MS);
  timer.unref();
  return () => clearInterval(timer);
}
