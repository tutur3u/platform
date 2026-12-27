import { createHash } from 'node:crypto';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { BAR_APPS, type BarApp, barAddress, isBarApp } from './app-bar.ts';
import { type AppPlace, mayLoadAhead } from './app-place.ts';

/** Above this, all counts are halved, so recent habits weigh more. */
const MOST = 100;
const MOST_WORKSPACES = 20;

// Local history must never cause the team chat website to preload.
type Counts = Map<BarApp | 'lumen' | 'research', number>;

/**
 * Counts how often each app of the bar is opened in a workspace, to load the
 * most used ones first. It holds app names, workspace addresses, numbers and a
 * one-way mark of the person. Signing out deletes it, and so does another
 * person, also when the earlier one signed out while the app was closed.
 */
export class AppUse {
  readonly #path: string;
  /** The workspace used last comes last. */
  readonly #workspaces = new Map<string, Counts>();
  #last = '';
  /** Whose counts these are. Null for nobody, or a file without a mark. */
  #owner: string | null = null;

  constructor(path: string) {
    this.#path = path;
    try {
      const saved: unknown = JSON.parse(readFileSync(path, 'utf8'));
      const { owner, workspaces } = (saved ?? {}) as Record<string, unknown>;
      if (typeof owner !== 'string') return;
      this.#owner = owner;
      for (const [workspace, apps] of Object.entries(workspaces ?? {})) {
        const counts: Counts = new Map();
        for (const [app, count] of Object.entries(apps ?? {}))
          if (
            (isBarApp(app) || app === 'lumen' || app === 'research') &&
            Number.isSafeInteger(count) &&
            Number(count) > 0
          )
            counts.set(app, Math.min(Number(count), MOST));
        this.#workspaces.set(workspace, counts);
      }
    } catch {
      // The first start, or a damaged file: the order of the bar will do.
    }
  }

  /** Null when signed out. Call it before anything loads for this person. */
  belongsTo(person: string | null): void {
    const owner = person && createHash('sha256').update(person).digest('hex');
    if (owner !== null && owner === this.#owner) return;
    this.#clear();
    this.#owner = owner;
  }

  opened(app: BarApp | 'lumen', workspace: string | null): void {
    const name = workspace ?? 'personal';
    const visit = JSON.stringify([app, name]);
    if (visit === this.#last) return;
    this.#last = visit;
    const counts: Counts = this.#workspaces.get(name) ?? new Map();
    this.#workspaces.delete(name);
    this.#workspaces.set(name, counts);
    const count = (counts.get(app) ?? 0) + 1;
    counts.set(app, count);
    if (count > MOST)
      for (const [other, value] of counts)
        counts.set(other, Math.ceil(value / 2));
    const [oldest] = this.#workspaces.keys();
    if (oldest !== undefined && this.#workspaces.size > MOST_WORKSPACES)
      this.#workspaces.delete(oldest);
    // Before the sign-in is known, nobody can say whose visit this was.
    if (this.#owner === null) return;
    const workspaces = Object.fromEntries(
      [...this.#workspaces].map(([id, apps]) => [id, Object.fromEntries(apps)])
    );
    const saved = { owner: this.#owner, workspaces };
    this.#save(() =>
      writeFileSync(this.#path, JSON.stringify(saved), { mode: 0o600 })
    );
  }

  visited(app: string, workspace: string | null): boolean {
    return isBarApp(app) && this.#count(app, workspace) > 0;
  }

  /** Old names are one local destination, after pins in the search box. */
  recentLumen(workspace: string | null): boolean {
    const counts = this.#workspaces.get(workspace ?? 'personal');
    return !!(counts?.has('lumen') || counts?.has('research'));
  }

  /** Every app, the most used first, otherwise in the order of the bar. */
  mostUsed(workspace: string | null): BarApp[] {
    return [...BAR_APPS].sort(
      (a, b) => this.#count(b, workspace) - this.#count(a, workspace)
    );
  }

  /** Where they open, in the same order. */
  addresses(workspace: string | null): string[] {
    return this.mostUsed(workspace).map((app) => barAddress(app, workspace));
  }

  /** Whether this page may load before anyone asks for it. */
  mayLoadAhead(place: AppPlace): boolean {
    return mayLoadAhead(place, this.visited(place.app, place.workspace));
  }

  #clear(): void {
    this.#workspaces.clear();
    this.#last = '';
    this.#save(() => rmSync(this.#path, { force: true }));
  }

  #count(app: BarApp, workspace: string | null): number {
    return this.#workspaces.get(workspace ?? 'personal')?.get(app) ?? 0;
  }

  /** Only the order of loading depends on it, so a full disk is no problem. */
  #save(write: () => void): void {
    try {
      write();
    } catch {
      console.warn('[apps] The order of apps could not be saved');
    }
  }
}
