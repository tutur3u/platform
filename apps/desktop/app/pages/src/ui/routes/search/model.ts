import {
  type AppId,
  APP_IDS,
  isAppId,
  type OpenId,
} from '../../../../../src/shared/apps/list';
import { isAvailable } from '../../../../../src/shared/apps/native-availability';
import { findTiles } from '../../../../../src/shared/apps/search';
import type { AppLanguage } from '../../../../../src/shared/apps/words';
import { hasDueTime } from '../../../../../src/page/dates';
import type { BoxFound } from '../../../../../src/shared/search/found';
import {
  groupByApp,
  opensEntry,
} from '../../../../../src/shared/search/groups';

/** How many apps stand above what was found. Alone, all of them do. */
const APPS_ABOVE = 4;

export type Row =
  | { id: string; app: OpenId; found: null }
  | {
      id: string;
      app: AppId;
      found: BoxFound;
      /** The app can't show one entry yet, so only the app opens. */
      onlyApp: boolean;
    };
export type Section = { app: AppId | null; rows: Row[] };

/** The apps kept in the sidebar first, in their order, and then the others. */
export function appsFirst(pins: readonly AppId[]): AppId[] {
  const kept = [...new Set(pins)].filter(isAppId);
  return [...kept, ...APP_IDS.filter((app) => !kept.includes(app))].filter(
    isAvailable
  );
}

/** Everything the box shows, from the top. The order of the groups never changes. */
export function sectionsFor(
  typed: string,
  found: readonly BoxFound[],
  pins: readonly AppId[],
  language: AppLanguage
): Section[] {
  const isEmpty = typed.trim() === '';
  const apps: OpenId[] = isEmpty
    ? appsFirst(pins)
    : [
        ...new Set(
          findTiles(typed, language)
            .map(({ app }) => app)
            .filter(isAvailable)
        ),
      ].slice(0, APPS_ABOVE);
  const rows = apps.map((app): Row => ({ id: `app-${app}`, app, found: null }));
  const own = isEmpty ? [] : groupByApp(found);
  return [
    ...(rows.length > 0 ? [{ app: null, rows }] : []),
    ...own.map(({ app, found: mine }) => ({
      app,
      rows: mine.map((one): Row => ({
        id: `${one.kind}-${one.id}`,
        app,
        found: one,
        onlyApp: !opensEntry(app),
      })),
    })),
  ];
}

/** A row that somebody chose with the keys stays chosen while it is there. */
export function chosenRow(
  rows: readonly Row[],
  now: string,
  wasMoved: boolean
): string {
  if (wasMoved && rows.some(({ id }) => id === now)) return now;
  return rows[0]?.id ?? '';
}

/** When an event starts, or when an open task is due. */
export function whenOf(
  { at, isDone, kind }: BoxFound,
  language: AppLanguage,
  now: Date
): string {
  if (at === null || isDone) return '';
  // A date without a time belongs to this Mac's own day, not to that of London.
  const day = new Date(typeof at === 'string' ? `${at}T00:00:00` : at);
  if (Number.isNaN(day.getTime())) return '';
  const hasTime =
    typeof at === 'number' && (kind === 'event' || hasDueTime(at));
  return new Intl.DateTimeFormat(language === 'vi' ? 'vi-VN' : 'en-GB', {
    day: 'numeric',
    month: 'short',
    ...(day.getFullYear() !== now.getFullYear() && { year: 'numeric' }),
    ...(hasTime && { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
  }).format(day);
}
