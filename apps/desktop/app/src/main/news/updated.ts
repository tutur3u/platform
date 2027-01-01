import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { type Build, buildsHere } from '../../shared/news/entries.ts';
import { shownVersion } from '../../shared/version.ts';

/** A new version has to stand this long before it counts as one that works. */
export const STANDS_MS = 3_000;
/** How often it looks whether somebody can see it. */
export const LOOK_MS = 500;

/** The parts of the version, and the build for two with the same version. */
type Rank = readonly number[];
const isRank = (value: unknown): value is Rank =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.length <= 16 &&
  value.every((one) => typeof one === 'number' && Number.isFinite(one));

function rankOf(version: string, build: number | null): Rank {
  const parts = (version.match(/\d+/gu) ?? []).slice(0, 6).map(Number);
  while (parts.length < 6) parts.push(0);
  return [...parts, build ?? 0];
}
function isAbove(one: Rank, other: Rank): boolean {
  for (let at = 0; at < Math.max(one.length, other.length); at += 1) {
    const ahead = (one[at] ?? 0) - (other[at] ?? 0);
    if (ahead !== 0) return ahead > 0;
  }
  return false;
}

/**
 * Remembers the highest version of this app that ran on this Mac, however it
 * came here. Each channel has a folder of its own, and so a file of its own. It
 * says nothing about what somebody has read: `NewsOnce` does.
 */
export class UpdatedOnce {
  readonly #path: string;
  readonly #rank: Rank;
  /** Null: no version has ever noted itself here. */
  #highest: Rank | null = null;
  #isDamaged = false;
  /** As people read it. */
  readonly version: string;

  constructor(
    path: string,
    version: string,
    builds: readonly Build[] = buildsHere()
  ) {
    const [first] = builds;
    // Never the number of an older build from the list.
    const build = first?.version === version ? first : null;
    this.version = shownVersion({ version, shown: build?.shown });
    this.#rank = rankOf(version, build?.number ?? null);
    this.#path = path;
    try {
      const saved: unknown = JSON.parse(readFileSync(path, 'utf8'));
      const highest =
        typeof saved === 'object' && saved && 'highest' in saved
          ? saved.highest
          : null;
      if (isRank(highest)) this.#highest = highest;
      else this.#isDamaged = true;
    } catch (error) {
      this.#isDamaged = (error as NodeJS.ErrnoException).code !== 'ENOENT';
    }
  }

  /**
   * False for a first installation, the same version, and a way back to an older
   * one. Without a file, somebody who has used the app comes from a version that
   * didn't note itself. A file that can't be read says nothing.
   */
  isUpdate(isNewcomer: boolean): boolean {
    if (isNewcomer || this.#isDamaged) this.note();
    return !this.#highest || isAbove(this.#rank, this.#highest);
  }

  /** It counts as told. An older version takes nothing back. */
  note(): void {
    if (!this.#isDamaged && this.#highest)
      if (!isAbove(this.#rank, this.#highest)) return;
    this.#isDamaged = false;
    this.#highest = this.#rank;
    try {
      const beside = `${this.#path}.new`;
      writeFileSync(beside, JSON.stringify({ highest: this.#rank }), {
        mode: 0o600,
      });
      renameSync(beside, this.#path);
    } catch {
      console.warn('[news] The version that runs could not be noted');
    }
  }
}

/**
 * Tells of the update as soon as somebody can see it. `tell` says whether there
 * was room for it. Gives back how to stop.
 */
export function tellUpdate(
  once: UpdatedOnce,
  isNewcomer: boolean,
  { isSeen, tell }: { isSeen(): boolean; tell(version: string): boolean }
): () => void {
  if (!once.isUpdate(isNewcomer)) return () => {};
  let stood = 0;
  const look = setInterval(() => {
    stood = isSeen() ? stood + LOOK_MS : 0;
    if (stood < STANDS_MS) return;
    // Another window may have told it meanwhile.
    if (!once.isUpdate(false)) return clearInterval(look);
    if (!tell(once.version)) return;
    clearInterval(look);
    once.note();
  }, LOOK_MS);
  look.unref();
  return () => clearInterval(look);
}
