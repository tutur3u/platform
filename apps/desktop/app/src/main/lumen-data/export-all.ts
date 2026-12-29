import { dirname, extname } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { Failed, shaped } from '../engine/calls.ts';
import { suggestedName, writeBeside } from '../pages/save-file.ts';
import { followArchive } from './archive.ts';
import { diskCode, isOfDisk } from './disk.ts';
import { exportName, mayExportAll } from './words.ts';
import type { DataHost, Work } from './work.ts';

const MB = 1_024 * 1_024;
/** The disk is never filled to its end, because macOS itself needs some. */
export const SPARE_BYTES = 256 * MB;
/** The engine counts in small steps, and says so while it isn't done. */
const LOOKS = 4;
const LOOK_AGAIN_MS = 500;

/** What stopped it on the way. Of anything else, only that it didn’t work. */
const KNOWN = ['disk_full', 'cancelled'];
const PARTS = ['originals', 'media', 'records'] as const;

/** What the engine counted. Null: it is still counting. */
function sizeIn(answer: unknown): number | null {
  const { count } = answer as { count?: { types: Record<string, unknown> } };
  if (count === undefined) return null;
  return PARTS.reduce((sum, part) => {
    const bytes = count.types[part];
    if (!Number.isSafeInteger(bytes) || (bytes as number) < 0)
      throw new Error('No size');
    return sum + (bytes as number);
  }, 0);
}

/** About how large the file gets. Null if the engine can't say. */
async function expectedSize(now: Work): Promise<number | null> {
  for (let look = 1; ; look += 1) {
    let answer: unknown;
    try {
      answer = await now.get('/api/activity/storage', { takes: 4 * MB });
    } catch (error) {
      // It only couldn't count. That is no reason to keep the data from anyone.
      if (error instanceof Failed && error.status > 0) return null;
      throw error;
    }
    const size = shaped(() => sizeIn(answer));
    if (size !== null || look === LOOKS) return size;
    await pause(LOOK_AGAIN_MS);
    now.still();
  }
}

/**
 * Writes the records, the original files and their text to one TAR file at a
 * place that the person chose. It can be far larger than the memory, so it goes
 * to the disk as it comes. The place keeps what it had until all of it is there.
 */
export async function exportAll(host: DataHost, now: Work): Promise<null> {
  const { project, still } = now;
  const size = await expectedSize(now);
  if (!(await host.ask(mayExportAll(host.language, project.name, size))))
    throw new Failed('cancelled');
  still();
  const name = exportName(project.name, new Date());
  const path = await host.choose(suggestedName(name, 'tar'), ['tar']);
  still();
  if (path === null) throw new Failed('cancelled');
  // Adding the ending here could replace a file that nobody agreed to.
  if (extname(path).toLowerCase() !== '.tar')
    throw new Failed('wrong_ending_tar');
  const free = await host.free(dirname(path));
  still();
  // Some disks don't say. Then a full one stops it on the way.
  const room = free === null ? Number.POSITIVE_INFINITY : free - SPARE_BYTES;
  if ((size ?? 0) > room) throw new Failed('disk_full');
  try {
    await writeBeside(
      path,
      async (file) => {
        const archive = followArchive();
        await now.read('/api/data/research-export', async (part) => {
          archive.push(part);
          if (archive.size > room) throw new Failed('disk_full');
          await file.writeFile(part);
        });
        archive.end();
      },
      { mode: 0o600, still }
    );
  } catch (error) {
    if (isOfDisk(error)) throw new Failed(diskCode(error));
    const isKnown = error instanceof Failed && KNOWN.includes(error.message);
    if (isKnown) throw error;
    throw new Failed('not_exported');
  }
  return null;
}
