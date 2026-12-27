import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BUNDLE_ID } from '../config.ts';

/** The app for a trial opens a copy of somebody's Lumen and nothing else. */
export const IS_TRIAL: boolean = BUNDLE_ID.endsWith('.trial');

/** What the tool that makes a copy has switched off and looked at again. */
const OFF = ['background', 'cloud', 'elsewhere', 'folders', 'meaning', 'web'];

/** The note beside the data. Null: none. False: one that nobody can read. */
function noteIn(folder: string): Record<string, unknown> | null | false {
  const file = join(folder, 'data', 'copied.json');
  try {
    if (!existsSync(file)) return null;
    const note: unknown = JSON.parse(readFileSync(file, 'utf8'));
    return typeof note === 'object' && !Array.isArray(note) && note !== null
      ? (note as Record<string, unknown>)
      : false;
  } catch {
    return false;
  }
}

/** When the copy for a trial was made. Null if this is no complete one. */
export function trialTime(folder: string): number | null {
  const note = noteIn(folder);
  if (!note || note.trial !== true) return null;
  if (JSON.stringify(note.off) !== JSON.stringify(OFF)) return null;
  const { at } = note;
  if (typeof at !== 'number' || at <= 0) return null;
  return Number.isNaN(new Date(at).getTime()) ? null : at;
}

/**
 * Whether the engine may start on this folder. A trial needs a complete copy.
 * The other app never opens a copy that was made for a trial.
 */
export function mayOpen(folder: string, isTrial = IS_TRIAL): boolean {
  if (isTrial) return trialTime(folder) !== null;
  const note = noteIn(folder);
  return note === null || (note && !('trial' in note) && !('off' in note));
}
