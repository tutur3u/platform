import { isHidden } from './native-availability.ts';
import {
  APP_IDS,
  isAnotherHere,
  isPartId,
  type OpenId,
  PART_IDS,
} from './list.ts';
import { tileInfo } from './tile-info.ts';
import {
  type AppLanguage,
  appAbout,
  appBrief,
  appName,
  briefHere,
  nameHere,
} from './words.ts';

/** The website's list of apps has another name for this one. */
const ALSO: Partial<Record<OpenId, string>> = { docs: 'Documents' };
/** Words that find an app beside its name: the EduFest hall is inside Worlds. */
const INSIDE: Partial<Record<OpenId, string>> = {
  // Its old name, still that of the engine below it, and what became a part.
  lumen: 'Lumen Rewise',
  track: 'Time Tracker Pomodoro Theo dõi thời gian Chấm giờ',
  worlds: 'EduFest booths Gian hàng',
};

/** Without capitals and accents, so "lich" finds "Lịch". */
export const plain = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replaceAll('đ', 'd')
    .trim();

/** How well an app fits: 0 is best, null is not at all. */
function fit(
  app: OpenId,
  wanted: string,
  language: AppLanguage,
  isHere = false
) {
  if (
    app === 'lumen' &&
    [
      'ask lumen',
      'hoi lumen',
      'ask mira',
      'hoi mira',
      'ask a model',
      'hoi mo hinh ai',
      'chat',
      'research',
      'nghien cuu',
    ].includes(wanted)
  )
    return 1;
  const other = language === 'en' ? 'vi' : 'en';
  const nameOf = isHere ? nameHere : appName;
  const name = plain(nameOf(app, language));
  const otherName = plain(nameOf(app, other));
  // An exact name in either language comes before another app's alias.
  if (name.startsWith(wanted) || otherName === wanted) return 0;
  if (name.split(/\s+/).some((word) => word.startsWith(wanted))) return 1;
  // Many people know the English name of an app in another language.
  if (otherName.startsWith(wanted)) return 2;
  if (plain(ALSO[app] ?? '').startsWith(wanted)) return 2;
  const inside = plain(INSIDE[app] ?? '').split(' ');
  const isAt = (part: string) => inside.some((word) => word.startsWith(part));
  if (wanted && wanted.split(/\s+/).every(isAt)) return 2;
  // Parts appear under their home app. Only match their name or full label.
  if (isPartId(app)) {
    const part = tileInfo(app, false);
    return part && plain(part[language]) === wanted ? 4 : null;
  }
  const about = isHere
    ? briefHere(app, language)
    : `${appBrief(app, language)} ${appAbout(app, language)}`;
  const parts = wanted.split(/\s+/);
  const matches = (text: string) => {
    const words = plain(text).split(/[^\p{L}\p{N}]+/u);
    return parts.every((part) => words.some((word) => word.startsWith(part)));
  };
  if (matches(`${name} ${about}`)) return 3;
  // Preserve the order of previous matches, even for a new shared keyword.
  const info = tileInfo(app, isHere);
  // A complete tile label may contain punctuation between its words.
  if (info && plain(info[language]) === wanted) return 4;
  return info && matches(`${name} ${info[language]}`) ? 4 : null;
}

/** What was found: an app, or the other app with its name on this Mac. */
export type FoundApp = { app: OpenId; isHere: boolean };

/** The same as `findApps`, and the pages here that are apps of their own. */
export function findTiles(typed: string, language: AppLanguage): FoundApp[] {
  const wanted = plain(typed);
  const all = APP_IDS.filter((app) => !isHidden(app)).flatMap((app) => [
    { app, isHere: false },
    ...(isAnotherHere(app) ? [{ app, isHere: true }] : []),
  ]);
  const parts = PART_IDS.map((app) => ({ app, isHere: false }));
  return [...all, ...parts]
    .flatMap(({ app, isHere }) => {
      const place = fit(app, wanted, language, isHere);
      return place === null ? [] : [{ app, isHere, place }];
    })
    .sort((a, b) => a.place - b.place)
    .map(({ app, isHere }) => ({ app, isHere }));
}

/**
 * Best matches first. Parts match by name or full label.
 * Every app when nothing is typed.
 */
export function findApps(typed: string, language: AppLanguage): OpenId[] {
  if (!plain(typed)) return APP_IDS.filter((app) => !isHidden(app));
  return findTiles(typed, language).flatMap(({ app, isHere }) =>
    isHere ? [] : [app]
  );
}
