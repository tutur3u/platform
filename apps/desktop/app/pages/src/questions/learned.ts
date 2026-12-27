import type { FindingKind } from './types';

/**
 * What a person does with the questions says which kinds help them. Only kinds are counted, and days for a finding under its
 * hash, never words or names. It stays in the project on this computer, no request holds any of it, and an erase empties it.
 * While learning from chats is off nothing is counted, and turning it off empties what was.
 */
export interface Learned {
  /** How often an offered question of each kind was asked. */
  asked?: Partial<Record<FindingKind, number>>;
  /** How often one of each kind was taken away. */
  away?: Partial<Record<FindingKind, number>>;
  /** For the key of a finding: on how many days its question was shown, and the last of them. */
  passed?: Record<string, [days: number, last: string]>;
}
/** So many more asked than taken away, or the other way round, say something about a kind. */
const CLEAR = 2;
/** After so many days without being asked, a question gives its place to another. */
const DAYS = 3;
const KEPT = 100;

/** 1 for a kind the person asks about, -1 for one they take away, and 0 while nothing is clear. */
export function liking({ asked = {}, away = {} }: Learned) {
  const sum = (kind: FindingKind) => (asked[kind] ?? 0) - (away[kind] ?? 0);
  return (kind: FindingKind) => sum(kind) >= CLEAR ? 1 : sum(kind) <= -CLEAR ? -1 : 0;
}

export const passedBy = ({ passed = {} }: Learned, keys: readonly string[]) => keys.some((key) => (passed[key]?.[0] ?? 0) >= DAYS);

/** The days with today, or nothing when today is counted already. */
export function shownOn({ passed = {} }: Learned, keys: readonly string[], today: string): Learned['passed'] | undefined {
  const fresh = keys.filter((key) => passed[key]?.[1] !== today);
  if (!fresh.length) return undefined;
  const now = Object.fromEntries(fresh.map((key) => [key, [(passed[key]?.[0] ?? 0) + 1, today] as [number, string]]));
  return Object.fromEntries(Object.entries({ ...passed, ...now }).sort(([, a], [, b]) => b[1].localeCompare(a[1])).slice(0, KEPT));
}

/** The counts with these kinds once more, or once less when it is taken back. */
export const countOnce = (counts: NonNullable<Learned['asked']> = {}, kinds: readonly FindingKind[], by: 1 | -1 = 1): NonNullable<Learned['asked']> =>
  ({ ...counts, ...Object.fromEntries([...new Set(kinds)].map((kind) => [kind, Math.max(0, (counts[kind] ?? 0) + by)])) });
