import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import {
  UPDATE_TIMES,
  type UpdateChoice,
  type UpdateWhen,
} from '../../shared/updates.ts';

type Kept = UpdateChoice & { checkedAt: number | null };
/** What the app does before anybody has chosen: macOS installs it on quit. */
const FIRST: Kept = { auto: true, when: 'quit', checkedAt: null };
/** A file that can't be understood allows nothing by itself. */
const NOTHING: Kept = { auto: false, when: 'idle', checkedAt: null };

const isWhen = (value: unknown): value is UpdateWhen =>
  UPDATE_TIMES.some((one) => one === value);

function readKept(path: string, now: number): Kept {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? FIRST : NOTHING;
  }
  try {
    const { auto, when, checkedAt } = JSON.parse(text);
    if (typeof auto !== 'boolean' || !isWhen(when)) return NOTHING;
    const isTime =
      Number.isSafeInteger(checkedAt) && checkedAt > 0 && checkedAt <= now;
    return { auto, when, checkedAt: isTime ? checkedAt : null };
  } catch {
    return NOTHING;
  }
}

/** The choice for the public updater and its last good check, in one file. */
export class ChoiceFile {
  readonly #path: string;
  #kept: Kept;

  constructor(path: string, now = Date.now()) {
    this.#path = path;
    this.#kept = readKept(path, now);
  }

  get now(): Readonly<Kept> {
    return this.#kept;
  }

  /** Throws if it could not be written, and then the old choice stays. */
  choose({ auto, when }: UpdateChoice): void {
    this.#write({ ...this.#kept, auto, when });
  }

  /** Counts for this run even if the disk is full. */
  checked(at: number): void {
    const next = { ...this.#kept, checkedAt: at };
    try {
      this.#write(next);
    } catch {
      this.#kept = next;
      console.warn('[updates] The time of the check could not be saved');
    }
  }

  #write(next: Kept): void {
    // Written beside it first, so a crash cannot leave half a file.
    const beside = `${this.#path}.new`;
    writeFileSync(beside, JSON.stringify(next), { mode: 0o600 });
    renameSync(beside, this.#path);
    this.#kept = next;
  }
}
