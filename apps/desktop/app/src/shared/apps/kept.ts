import {
  APP_IDS,
  type AppId,
  needsOwnPage,
  isOnlyHere,
  needsOf,
  onlyLeadsOnline,
  onlyShows,
  TRIED_OFFLINE,
} from './list.ts';

/**
 * - `synced`: saved in the account and on this Mac.
 * - `mac`: opens on this Mac, and saves nothing in the account.
 * - `internet`: opens only online.
 */
export type KeptLabel = 'synced' | 'mac' | 'internet';

/** What is said of a place, one short sentence each. */
export type KeptWord =
  | 'account'
  | 'needsAccount'
  | 'web'
  | 'here'
  | 'inLumen'
  | 'nothing'
  | 'shows'
  | 'offline'
  | 'questions';

export type KeptPlace = { label: KeptLabel; says: readonly KeptWord[] };

export type KeptLine = {
  app: AppId;
  /** The account or the website first, then this Mac. */
  places: readonly KeptPlace[];
};

export type KeptFacts = {
  /** Null until it is known. */
  signedIn: boolean | null;
  /** Lumen's own screens can be opened here. */
  hasLumen: boolean;
  /** Its engine is here, so Chat and its data are on this Mac. */
  hasEngine: boolean;
  /** The apps with a page of their own here. */
  own: readonly AppId[];
};

/**
 * The places where an app opens, after the same rules that open it. With an
 * account, an app can have two: what is chosen in the sidebar decides which one
 * opens, and each keeps what was added there. Nothing syncs, so no line says
 * so. An app that syncs one day needs a fact of its own for that, not a guess
 * from its name.
 */
export function keptOf(
  app: AppId,
  { signedIn, hasLumen, hasEngine, own }: KeptFacts
): KeptLine | null {
  // Chat keeps its chats with the engine, whether Lumen has screens or not.
  const inLumen = app === 'lumen' || app === 'chat';
  // A page that only leads online keeps nothing here.
  const hasPage =
    own.includes(app) && !onlyLeadsOnline(app) && (!inLumen || hasEngine);
  const onMac = (word: KeptWord): KeptPlace => ({
    label: 'mac',
    says: [
      word,
      // Said only of an app that was tried with the network off.
      ...(TRIED_OFFLINE.includes(app) ? (['offline'] as const) : []),
      ...(inLumen ? (['questions'] as const) : []),
    ],
  });
  const online = (word: KeptWord): KeptPlace => ({
    label: 'internet',
    says: [word],
  });
  if (needsOwnPage(app))
    return hasPage ? { app, places: [onMac('here')] } : null;
  if (app === 'lumen')
    return hasLumen || hasPage ? { app, places: [onMac('here')] } : null;
  if (hasPage && isOnlyHere(app))
    return {
      app,
      places: [onlyShows(app) ? online('shows') : onMac('nothing')],
    };
  if (signedIn === null) return null;
  const needs = needsOf(app);
  const here = !(hasPage || needs === 'mac')
    ? []
    : onlyShows(app)
      ? [online('shows')]
      : [onMac(app === 'chat' ? 'inLumen' : 'here')];
  if (signedIn)
    return {
      app,
      places: [online(needs === 'web' ? 'web' : 'account'), ...here],
    };
  return {
    app,
    places: here.length
      ? here
      : [online(needs === 'web' ? 'web' : 'needsAccount')],
  };
}

const isOnMac = ({ places }: KeptLine) =>
  places.some(({ label }) => label !== 'internet');

/** One line for each app, those on this Mac first. */
export function keptLines(facts: KeptFacts): KeptLine[] {
  const lines = APP_IDS.flatMap((app) => keptOf(app, facts) ?? []);
  return [...lines.filter(isOnMac), ...lines.filter((line) => !isOnMac(line))];
}
