import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { type Build, buildsHere } from '../../shared/news/entries.ts';
import { shownVersion } from '../../shared/version.ts';

/** A new version has to stand this long before it counts as one that works. */
export const STANDS_MS = 3_000;
/** How often it looks whether somebody can see it. */
export const LOOK_MS = 500;
/** After a version that isn't proven yet, or a notice that never showed. */
export const AGAIN_MS = 10_000;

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
  #isSaved = true;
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
    this.#isSaved = false;
    this.save();
  }

  /** Writes what the disk did not take before. */
  save(): void {
    if (this.#isSaved) return;
    try {
      const beside = `${this.#path}.new`;
      writeFileSync(beside, JSON.stringify({ highest: this.#highest }), {
        mode: 0o600,
      });
      renameSync(beside, this.#path);
      this.#isSaved = true;
    } catch {
      console.warn('[news] The version that runs could not be noted');
    }
  }
}

/** What became of the word about an update, for as long as it is on its way. */
export type Word = {
  /**
   * `coming`: nobody can see it yet. `answered`: closed or followed by the
   * person. `gone`: it never showed, or something else took its place.
   */
  readonly is: 'coming' | 'shown' | 'answered' | 'gone';
};

type Teller = {
  /** The window is in front of somebody, and nothing lies over it. */
  isSeen(): boolean;
  /** This version runs as it should, and no updater may still take it back. */
  isProven(): Promise<boolean>;
  /** Null: there is no room for it now. `moved` runs when the word has moved on. */
  tell(version: string, moved: () => void): Word | null;
};

/**
 * Tells of the update as soon as somebody can see it, and notes it only once it
 * was really there. Gives back how to stop.
 */
export function tellUpdate(
  once: UpdatedOnce,
  isNewcomer: boolean,
  { isSeen, isProven, tell }: Teller
): () => void {
  if (!once.isUpdate(isNewcomer)) return () => {};
  let stood = 0;
  let isAsking = false;
  let isOver = false;
  let word: Word | null = null;
  const stop = () => {
    isOver = true;
    clearInterval(look);
  };
  /** True as long as a word is on its way. */
  const follow = (): boolean => {
    if (isOver || !word) return false;
    if (word.is === 'answered' || (word.is === 'shown' && isSeen())) {
      once.note();
      stop();
    } else if (word.is === 'gone') {
      word = null;
      stood = STANDS_MS - AGAIN_MS;
      return false;
    }
    return true;
  };
  const begin = async () => {
    isAsking = true;
    const isGood = await isProven().catch(() => false);
    isAsking = false;
    if (isOver) return;
    if (isGood && isSeen()) word = tell(once.version, follow);
    if (!isGood || !word) stood = STANDS_MS - AGAIN_MS;
  };
  const look = setInterval(() => {
    if (follow() || isOver || isAsking) return;
    // Another window may have told it meanwhile.
    if (!once.isUpdate(false)) return stop();
    stood = isSeen() ? stood + LOOK_MS : Math.min(stood, 0);
    if (stood >= STANDS_MS) void begin();
  }, LOOK_MS);
  look.unref();
  return stop;
}
