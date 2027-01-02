import type { Build } from './news/entries.ts';

/**
 * The next public version of Tuturuuu. Every other build says that it is on the
 * way to it. Raise it in the change that records a new public version: a test
 * stops when it isn't higher than that one.
 */
export const NEXT = '1.1.3';

/** On the way to that version, on 31 December 2026, the first build of that day. */
const LONG = /^\d+\.\d+\.\d+\.\d{6}\.\d{4}$/u;
/** A Nightly has its day and its number of that day in the last part. */
const NIGHTLY =
  /^\d+\.\d+\.(2\d(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01]))(\d{2})$/u;

export const isLong = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= 32 && LONG.test(value);

/**
 * How people read a version. A build says it itself, and the name of a Nightly
 * holds it. Anything else, such as a public version, stays as it is. Nothing
 * compares it: updates look at `version` and at the number of the build.
 */
export function shownVersion({
  version,
  shown,
}: Pick<Build, 'version' | 'shown'>): string {
  if (isLong(shown)) return shown;
  const [, day, count] = NIGHTLY.exec(version) ?? [];
  return day ? `${NEXT}.${day}.00${count}` : version;
}

/** The day in Vietnam, as 261231. A build belongs to the day it was made. */
export const dayOf = (at: Date) =>
  new Date(at.getTime() + 7 * 3_600_000)
    .toISOString()
    .slice(2, 10)
    .replaceAll('-', '');

/** For a build on the way to the next version. `count` starts each day at 0. */
export function longVersion(day: string, count: number): string {
  const long = `${NEXT}.${day}.${`${count}`.padStart(4, '0')}`;
  if (!Number.isInteger(count) || count < 0 || !isLong(long))
    throw new Error(`Not a build of one day: ${day}, ${count}`);
  return long;
}
