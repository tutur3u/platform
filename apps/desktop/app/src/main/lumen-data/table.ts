import { extname } from 'node:path';
import { Failed, shaped } from '../engine/calls.ts';
import { backupsOf } from '../lumen-settings/values.ts';
import { exactly, only, words } from '../pages/check.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import { suggestedName, writeBeside } from '../pages/save-file.ts';
import { addFiles, TOLD } from './add-files.ts';
import { isWholeExport } from './export-file.ts';
import { exportName, mayBackUp, mayExport } from './words.ts';
import { type DataHost, type Work, work } from './work.ts';

const KB = 1_024;
const MB = 1_024 * KB;
/** The engine reads and copies all of it before it answers. */
const LONG_MS = 5 * 60_000;
/** A larger project is refused before anything is written. */
const EXPORT_BYTES = 256 * MB;
/** The engine deletes older ones when it makes another. */
const BACKUPS_KEPT = 5;

const exported = only({ content: words(EXPORT_BYTES) });
const nothing = exactly({});

/** Fixed words for what the disk said. Its own would name a folder. */
function diskCode(error: unknown): string {
  const { code } = (error ?? {}) as { code?: string };
  if (code === 'ENOSPC' || code === 'EDQUOT') return 'disk_full';
  return 'not_saved';
}

/**
 * Writes the project that is open to one file at a place that the person chose
 * in the window of the system. The page learns only that it was saved.
 */
async function exportProject(host: DataHost, now: Work): Promise<null> {
  const { project, still } = now;
  if (!(await host.ask(mayExport(host.language, project.name))))
    throw new Failed('cancelled');
  still();
  const name = exportName(project.name, new Date());
  const path = await host.choose(suggestedName(name, 'json'), ['json']);
  still();
  if (path === null) throw new Failed('cancelled');
  // Adding the ending here could replace a file that nobody agreed to.
  if (extname(path).toLowerCase() !== '.json') throw new Failed('wrong_ending');
  const answer = await now.get('/api/data/export', {
    takes: EXPORT_BYTES,
    within: LONG_MS,
  });
  const content = shaped(() => exported(answer).content as string);
  if (!isWholeExport(content)) throw new Failed('bad_answer');
  try {
    // Whole beside the place first, so a full disk leaves what was there.
    await writeBeside(path, content, { mode: 0o600, still });
  } catch (error) {
    if (error instanceof Failed) throw error;
    throw new Failed(diskCode(error));
  }
  return null;
}

/** When the backups were made, the oldest first. */
async function backupTimes(now: Work): Promise<number[]> {
  const answer = await now.get('/api/backups', { takes: 256 * KB });
  const { backups } = shaped(() => backupsOf(answer));
  return (backups as { createdAt: number }[])
    .map(({ createdAt }) => createdAt)
    .sort((a, b) => a - b);
}

/** The engine copies its database, checks the copy, and only then keeps it. */
async function backUp(host: DataHost, now: Work): Promise<null> {
  const before = await backupTimes(now);
  // The new one stays, and the newest of these beside it.
  const goes = Math.max(0, before.length + 1 - BACKUPS_KEPT);
  // Asked each time: others made after the last look could push out more.
  if (!(await host.ask(mayBackUp(host.language, before, goes))))
    throw new Failed('cancelled');
  now.still();
  await now.change(
    { method: 'POST', path: '/api/backups', body: {} },
    { takes: 4 * KB, within: LONG_MS },
    async () => {
      // The engine deletes by the list of that moment, not by the one shown.
      if (String(await backupTimes(now)) !== String(before))
        throw new Failed('changed');
    }
  );
  // It counts only once it is in the list.
  const isThere = (await backupTimes(now)).some((at) => !before.includes(at));
  if (!isThere) throw new Failed('bad_answer');
  return null;
}

const RUN = {
  'lumenData.export': exportProject,
  'lumenData.backup': backUp,
  'lumenData.addFiles': addFiles,
} as const;
const NAMES = Object.keys(RUN) as (keyof typeof RUN)[];

/**
 * What Settings may do with the project that is open. A page sends a name and
 * nothing else: no project, no path and no address. A new name needs a security
 * review.
 */
export const createLumenData = (host: DataHost): OwnTable => ({
  names: NAMES,
  afterClick: NAMES,
  // Only one at a time, because each may ask the person something.
  asks: NAMES,
  async run(given, value, isCurrent, page) {
    const name = NAMES.find((known) => known === given);
    try {
      nothing(value);
    } catch {
      return { ok: true, value: { code: 'invalid_request' } };
    }
    if (!name) return { ok: true, value: { code: 'invalid_request' } };
    const answer = await work(host, page, isCurrent, (now) =>
      RUN[name](host, now)
    );
    const isTold = 'value' in answer && answer.value === TOLD;
    return { ok: true, value: isTold ? { code: TOLD } : answer };
  },
});
