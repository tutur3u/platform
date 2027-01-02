import { createHash } from 'node:crypto';
import { lstat, readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  type FigureCheck,
  STAGE_CALLS,
  STAGE_CHECK,
} from '../../shared/mira-stage.ts';
import type { OwnTable } from '../pages/own-calls.ts';

/** The one file that is taken, down to the last byte. */
export type Known = { size: number; sha256: string };

/** An early version of Mira’s own cat, made by Tuturuuu. It comes with the app. */
export const PLACEHOLDER: Known = {
  size: 1_703_260,
  sha256: 'e55db545f60226c236371e8c4c146f15e6f567ab40a680e6f0f7c58086c25a33',
};

const COMES_ALONG = fileURLToPath(
  new URL('../../../assets/mira-stage/cat.vrm', import.meta.url)
);

type Found =
  | { is: 'ready'; bytes: Uint8Array }
  | { is: Exclude<FigureCheck, 'ready'> };

const DAMAGED: Found = { is: 'damaged' };

/** Reads the file, and gives its bytes only if they are exactly the known ones. */
export async function readFigure(path: string, known: Known): Promise<Found> {
  try {
    // Neither the folder nor the file may be a link to somewhere else, and nothing but a file is opened.
    if (!(await lstat(dirname(path))).isDirectory()) return DAMAGED;
    const info = await lstat(path);
    if (!info.isFile() || info.size !== known.size) return DAMAGED;
    const bytes = await readFile(path);
    // The bytes that are handed on are the ones that were checked.
    const sum = createHash('sha256').update(bytes).digest('hex');
    return sum === known.sha256
      ? { is: 'ready', bytes: new Uint8Array(bytes) }
      : DAMAGED;
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    return code === 'ENOENT' ? { is: 'missing' } : DAMAGED;
  }
}

/** The page names no file, so it can read no other one. */
export function stageTable(host: {
  /** The one place where the file may be. Missing for the one that comes with the app. */
  path?: string;
  isOn(): boolean;
  known?: Known;
}): OwnTable {
  const { path = COMES_ALONG, known = PLACEHOLDER } = host;
  return {
    names: [...STAGE_CALLS, STAGE_CHECK],
    async run(name, _value, isCurrent) {
      if (name === 'miraStage.on') return { ok: true, value: host.isOn() };
      if (!host.isOn()) return { ok: false, why: 'not-allowed' };
      const found = await readFigure(path, known);
      if (!isCurrent() || !host.isOn()) return { ok: false, why: 'failed' };
      if (name === STAGE_CHECK) return { ok: true, value: found.is };
      return { ok: true, value: found.is === 'ready' ? found.bytes : null };
    },
  };
}
