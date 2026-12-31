import {
  type About,
  type Build,
  type Change,
  KINDS,
} from '../../../../../src/shared/news/entries.ts';
import { dateLocale } from '../../lib/dates.ts';

const two = (value: number) => `${value}`.padStart(2, '0');
/** The day on this computer's clock, not the one in the time itself. */
export const localDay = (time: Date) =>
  `${time.getFullYear()}-${two(time.getMonth() + 1)}-${two(time.getDate())}`;

/** Only what changed in one app. A build without any of it goes. */
export function onlyAbout(builds: readonly Build[], about: About | null) {
  if (!about) return builds;
  return builds.flatMap((build) => {
    const changes = build.changes.filter((change) => change.about === about);
    return changes.length ? [{ ...build, changes }] : [];
  });
}

/**
 * The changes of each app together, in the order in which the apps first come.
 * Within an app, what is new comes before what is better and what is fixed.
 */
export function byApp(changes: readonly Change[]): [About, Change[]][] {
  const apps = new Map<About, Change[]>();
  for (const { about } of changes) if (!apps.has(about)) apps.set(about, []);
  for (const kind of KINDS)
    for (const change of changes)
      if (change.kind === kind) apps.get(change.about)?.push(change);
  return [...apps];
}

/** "Today", "Yesterday", or the date, with the year if it is another one. */
export function dayTitle(
  day: string,
  now: Date,
  language: 'en' | 'vi',
  words: { today: string; yesterday: string }
): string {
  if (day === localDay(now)) return words.today;
  const before = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (day === localDay(before)) return words.yesterday;
  const isThisYear = day.startsWith(`${now.getFullYear()}-`);
  return new Date(`${day}T12:00:00`).toLocaleDateString(dateLocale(language), {
    day: 'numeric',
    month: 'long',
    ...(!isThisYear && { year: 'numeric' }),
  });
}

export const timeOf = (at: string, language: 'en' | 'vi') =>
  new Date(at).toLocaleTimeString(dateLocale(language), {
    hour: '2-digit',
    minute: '2-digit',
  });
