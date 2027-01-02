import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const VERSION = 'apps/desktop/app/src/shared/version.ts';

/** What people read as the version, by the rule of the source in `folder`. */
export async function longVersion(folder, day, count) {
  if (!/^\d{1,4}$/u.test(count ?? '')) throw new Error('Expected a count');
  const version = await import(pathToFileURL(join(folder, VERSION)).href);
  return version.longVersion(day, Number(count));
}

/** The day in Vietnam of a time such as 2026-12-31T17:30:00Z, as 270101. */
export function dayOf(at) {
  const time = Date.parse(at);
  if (!Number.isFinite(time)) throw new Error('Expected the time of a run');
  const day = new Date(time + 7 * 3_600_000).toISOString().slice(2, 10);
  return day.replaceAll('-', '');
}
