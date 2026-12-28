import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import {
  isLab,
  type Lab,
  LABS,
  LABS_HERE,
  type LabsState,
} from '../../shared/labs.ts';
import type { OwnTable } from '../pages/own-calls.ts';

/** Remembers on this Mac which experiments are on. No account and no network. */
export class LabsFile {
  readonly #path: string;
  readonly #here: readonly Lab[];
  readonly #changed: () => void;
  #chosen: LabsState;

  constructor(
    path: string,
    changed: () => void = () => {},
    here: readonly Lab[] = LABS_HERE
  ) {
    this.#path = path;
    this.#here = here;
    this.#changed = changed;
    let saved: unknown;
    try {
      saved = JSON.parse(readFileSync(path, 'utf8'));
    } catch {
      // Nobody chose one yet, or the file is damaged: they are all off.
    }
    const file = (
      typeof saved === 'object' && saved !== null ? saved : {}
    ) as Record<string, unknown>;
    // Only a clear yes turns one on.
    this.#chosen = Object.fromEntries(
      LABS.map((lab) => [lab, file[lab] === true])
    ) as LabsState;
  }

  /** One that this build doesn't have is off, whatever was chosen before. */
  isOn(lab: Lab): boolean {
    return this.#here.includes(lab) && this.#chosen[lab];
  }

  get state(): LabsState {
    return Object.fromEntries(
      LABS.map((lab) => [lab, this.isOn(lab)])
    ) as LabsState;
  }

  /** False if this build doesn't have it. */
  turn(lab: Lab, on: boolean): boolean {
    if (!this.#here.includes(lab)) return false;
    if (this.#chosen[lab] === on) return true;
    this.#chosen = { ...this.#chosen, [lab]: on };
    try {
      // Written beside it first, so a crash cannot leave half a file.
      const beside = `${this.#path}.new`;
      writeFileSync(beside, JSON.stringify(this.#chosen), { mode: 0o600 });
      renameSync(beside, this.#path);
    } catch {
      console.warn('[labs] The choice could not be saved');
    }
    this.#changed();
    return true;
  }
}

/** Exactly one experiment and whether it is on, or null. */
function wanted(value: unknown): { lab: Lab | 'computer'; on: boolean } | null {
  if (typeof value !== 'object' || value === null) return null;
  if (Object.keys(value).sort().join() !== 'lab,on') return null;
  const { lab, on } = value as Record<'lab' | 'on', unknown>;
  return (lab === 'computer' || isLab(lab)) && typeof on === 'boolean'
    ? { lab, on }
    : null;
}

/** What the page Labs in Settings may ask for. */
export const labsTable = (
  labs: LabsFile,
  computer?: { readonly enabled: boolean; turn(on: boolean): boolean } | null
): OwnTable => ({
  names: ['labs.state', 'labs.set'],
  run(name, value) {
    if (name === 'labs.state') {
      const state = labs.state;
      return {
        ok: true,
        value: computer ? { ...state, computer: computer.enabled } : state,
      };
    }
    const given = wanted(value);
    // A page may expose the native menu. It can never start the helper.
    const accepted =
      given?.lab === 'computer'
        ? computer?.turn(given.on)
        : given && labs.turn(given.lab, given.on);
    return accepted
      ? { ok: true, value: null }
      : { ok: false, why: 'not-allowed' };
  },
});
