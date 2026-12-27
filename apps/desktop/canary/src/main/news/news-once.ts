import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import {
  type Build,
  buildsHere,
  CHANNEL,
  partsOf,
} from '../../shared/news/entries.ts';

export const NEWS_PLACE = '/settings/whats-new';

/** Remembers on this Mac which build somebody saw last, by its time. */
export class NewsOnce {
  readonly #path: string;
  readonly #builds: readonly Build[];
  readonly #changed: () => void;
  #last = '';

  /** `changed`: `hasNews` is another one now. */
  constructor(
    path: string,
    builds: readonly Build[] = buildsHere(),
    changed: () => void = () => {}
  ) {
    this.#path = path;
    this.#builds = builds;
    this.#changed = changed;
    try {
      const saved: unknown = JSON.parse(readFileSync(path, 'utf8'));
      if (typeof saved === 'object' && saved && 'build' in saved)
        if (typeof saved.build === 'string') this.#last = saved.build;
    } catch {
      // Nobody saw any here yet, or the file is damaged.
    }
  }

  /** The builds that nobody has seen here. An older app has none. */
  get #unseen(): Build[] {
    return this.#builds.filter(
      ({ at, changes }) => at > this.#last && changes.length > 0
    );
  }

  get hasNews(): boolean {
    return this.#unseen.length > 0;
  }

  /**
   * Somebody has just started here for the first time, so for them nothing is
   * new. The app for trying things out says there what it is.
   */
  welcome(channel = CHANNEL): string | null {
    this.seen();
    return channel === 'dev' ? NEWS_PLACE : null;
  }

  /**
   * The page to open by itself, or null. It counts as seen from here on. Only
   * a large card is worth it: anything smaller waits until somebody looks.
   */
  next(): string | null {
    if (!this.#unseen.some((build) => partsOf(build).cards.length > 0))
      return null;
    this.seen();
    return NEWS_PLACE;
  }

  /** The page is open, whichever way led there. */
  seen(): void {
    const newest = this.#builds[0];
    if (!newest || !this.hasNews) return;
    this.#last = newest.at;
    try {
      // Written beside it first, so a crash cannot leave half a file.
      const next = `${this.#path}.new`;
      writeFileSync(next, JSON.stringify({ build: newest.at }), {
        mode: 0o600,
      });
      renameSync(next, this.#path);
    } catch {
      console.warn('[news] It could not be noted that this was shown');
    }
    this.#changed();
  }
}
