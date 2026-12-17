/**
 * Which cited commits each app's live version contains, so merged work turns
 * Live by itself after a release.
 *
 * The test is git ancestry, never a comparison of dates: a commit rebased
 * late can carry a newer time than a version that does not contain it. The
 * build asks git about every version it observed. The Worker's refresh asks
 * the same question of the commit ledger it already stores, for versions
 * released after the build. Neither reads GitHub for it.
 *
 * Containment is a fixed fact about a commit, so the two answers combine;
 * which version an app serves comes from the tech stack probes. Anything
 * unknown stays out of the answer and the item keeps waiting. Pure and
 * portable.
 */
import {
  EXPECTED_WEB_FAMILIES,
  type StackAppLive,
  type StackObservation,
} from '../tech-stack.ts';
import type { HostFact } from './model.ts';

/**
 * Live commit to the cited commits it does not contain. A commit absent from
 * `behind` was not checked; it never counts as containing anything.
 */
export type Delivery = {
  /** The build whose cited commits were checked. */
  head: string;
  behind: Record<string, string[]>;
};

/** What one app serves now. */
export type Serving = {
  platform: HostFact['platform'];
  /** Every commit the app serves; Web serves one per gateway family. */
  commits: string[];
  /** What Web's public-auth family serves, null while it is unread. */
  publicAuth?: string | null;
  /** The oldest of their times on main, null while one is unknown. */
  commitAt: string | null;
  /** The app answers at its tuturuuu.com path. */
  atPath: boolean;
  /** When this was read. */
  checkedAt: string;
};

const SHA = /^[a-f0-9]{40}$/;
const MAX_VERSIONS = 64;
const MAX_WALK = 50_000;

/** A strict read: malformed or foreign input is no delivery evidence. */
export function parseDelivery(
  value: unknown,
  head: string | null,
  cited: ReadonlySet<string>
): Delivery | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (Object.keys(raw).sort().join(',') !== 'behind,head') return null;
  // Another build may have cited other commits, so its answer says nothing
  // about this build's.
  if (!head || raw.head !== head) return null;
  if (!raw.behind || typeof raw.behind !== 'object') return null;
  const entries = Object.entries(raw.behind as Record<string, unknown>);
  if (entries.length > MAX_VERSIONS) return null;
  for (const [sha, commits] of entries)
    if (
      !SHA.test(sha) ||
      !Array.isArray(commits) ||
      commits.some((commit) => !cited.has(commit))
    )
      return null;
  return { head, behind: raw.behind as Record<string, string[]> };
}

/** Every commit the observed apps serve, once. */
export function servedCommits(stack: StackObservation | null): string[] {
  const shas = (stack?.apps ?? []).flatMap((app) => [
    app.commit,
    ...(app.families ?? []).map((family) => family.commit),
  ]);
  return [...new Set(shas)]
    .filter((sha): sha is string => sha !== null && SHA.test(sha))
    .slice(0, MAX_VERSIONS);
}

/**
 * The delivery of versions the build never saw, from the ledger's parent
 * links. A walk that meets the build's own commit contains everything the
 * build cites; one that meets a version the build checked inherits its
 * answer. A version the ledger lacks is left out, and so is one whose history
 * runs past the ledger before every cited commit was found.
 */
export function walkDelivery(
  shas: readonly string[],
  cited: readonly string[],
  parentsBySha: ReadonlyMap<string, readonly string[]>,
  build: Delivery
): Delivery {
  const behind: Delivery['behind'] = {};
  for (const sha of shas.slice(0, MAX_VERSIONS)) {
    if (Object.hasOwn(build.behind, sha) || Object.hasOwn(behind, sha))
      continue;
    if (sha !== build.head && !parentsBySha.has(sha)) continue;
    const missing = new Set(cited);
    let complete = true;
    const seen = new Set<string>();
    const pending = [sha];
    while (pending.length && missing.size && seen.size < MAX_WALK) {
      const next = pending.pop() as string;
      if (seen.has(next)) continue;
      seen.add(next);
      missing.delete(next);
      if (next === build.head) {
        missing.clear();
        break;
      }
      const known = Object.hasOwn(build.behind, next)
        ? new Set(build.behind[next])
        : null;
      if (known) {
        for (const commit of missing)
          if (!known.has(commit)) missing.delete(commit);
        continue;
      }
      const parents = parentsBySha.get(next);
      if (!parents) complete = false;
      else pending.push(...parents);
    }
    if (missing.size && (!complete || pending.length)) continue;
    behind[sha] = [...missing];
  }
  return { head: build.head, behind };
}

/** The earliest time, null while one is unknown. */
export function oldest(times: readonly (string | null)[]) {
  if (!times.length || times.includes(null)) return null;
  return [...(times as string[])].sort()[0] ?? null;
}

function serve(app: StackAppLive): Pick<Serving, 'commits' | 'commitAt'> {
  // Web is as new as its oldest family, and unknown while one is unread.
  const versions =
    app.id === 'web'
      ? EXPECTED_WEB_FAMILIES.map((name) =>
          app.families?.find((family) => family.family === name)
        )
      : [app];
  if (versions.some((version) => !version?.commit))
    return { commits: [], commitAt: null };
  return {
    commits: [...new Set(versions.map((version) => version?.commit as string))],
    commitAt: oldest(versions.map((version) => version?.commitAt ?? null)),
  };
}

/**
 * What every app serves, from the newest tech stack observation that names
 * it. An older one never fills in for an app the newest could not read: the
 * app may have been rolled back or moved since.
 */
export function servingIndex(
  stacks: readonly (StackObservation | null)[]
): Map<string, Serving> {
  const newest = stacks
    .filter(
      (stack): stack is StackObservation =>
        stack?.mode === 'probed' && Boolean(stack.checkedAt)
    )
    .sort(
      (a, b) =>
        Date.parse(b.checkedAt as string) - Date.parse(a.checkedAt as string)
    );
  const index = new Map<string, Serving>();
  for (const stack of newest)
    for (const app of stack.apps)
      if (!index.has(app.id))
        index.set(app.id, {
          ...serve(app),
          ...(app.id === 'web' && {
            publicAuth:
              app.families?.find(({ family }) => family === 'public-auth')
                ?.commit ?? null,
          }),
          checkedAt: stack.checkedAt as string,
          platform: app.platform === 'unreachable' ? 'unknown' : app.platform,
          atPath: app.platform !== 'unreachable' && app.endpoint === 'target',
        });
  return index;
}
