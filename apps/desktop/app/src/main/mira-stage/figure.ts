import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { type FileHandle, lstat, open } from 'node:fs/promises';
import { dirname } from 'node:path';
import {
  type FigureCheck,
  STAGE_CALLS,
  STAGE_CHECK,
} from '../../shared/mira-stage.ts';
import type { OwnTable } from '../pages/own-calls.ts';

/** The one file that is taken, down to the last byte. */
export type Known = { size: number; sha256: string };

/**
 * An early version of Mira’s own cat, made by Tuturuuu. The file never comes
 * with the app.
 */
export const PLACEHOLDER: Known = {
  size: 1_703_260,
  sha256: 'e55db545f60226c236371e8c4c146f15e6f567ab40a680e6f0f7c58086c25a33',
};

type Found =
  | { is: 'ready'; bytes: Uint8Array }
  | { is: Exclude<FigureCheck, 'ready'> };

const DAMAGED: Found = { is: 'damaged' };

async function readKnown(file: FileHandle, known: Known): Promise<Found> {
  const info = await file.stat();
  if (!info.isFile() || info.size !== known.size) return DAMAGED;
  const bytes = new Uint8Array(known.size);
  let at = 0;
  while (at < bytes.length) {
    const { bytesRead } = await file.read(bytes, at, bytes.length - at, at);
    if (bytesRead === 0) return DAMAGED;
    at += bytesRead;
  }
  // The bytes that are handed on are the ones that were checked.
  const sum = createHash('sha256').update(bytes).digest('hex');
  return sum === known.sha256 ? { is: 'ready', bytes } : DAMAGED;
}

/** Reads the file, and gives its bytes only if they are exactly the known ones. */
export async function readFigure(path: string, known: Known): Promise<Found> {
  let file: FileHandle;
  try {
    // Neither the folder nor the file may be a link to somewhere else, and a pipe in its place can't hold the app up.
    if (!(await lstat(dirname(path))).isDirectory()) return DAMAGED;
    file = await open(
      path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
    );
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    return code === 'ENOENT' ? { is: 'missing' } : DAMAGED;
  }
  try {
    return await readKnown(file, known);
  } catch {
    return DAMAGED;
  } finally {
    await file.close().catch(() => {});
  }
}

/** The page names no file, so it can read no other one. */
export function stageTable(host: {
  /** The one place where the file may be. */
  path: string;
  isOn(): boolean;
  known?: Known;
}): OwnTable {
  const { path, known = PLACEHOLDER } = host;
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
