/**
 * Every Tuturuuu app, once: the bar, the menu, the Apps page and the sign-in
 * page read this list. It holds no address, because a page may only name an app.
 */

/**
 * - `mac`: opens on this Mac without an account.
 * - `web`: works on the website without an account.
 * - `account`: needs an account.
 */
export type Needs = 'mac' | 'web' | 'account';

const APPS = {
  tasks: 'mac',
  habits: 'mac',
  vision: 'mac',
  calendar: 'mac',
  notes: 'account',
  lumen: 'mac',
  chat: 'account',
  meet: 'account',
  mail: 'account',
  drive: 'account',
  docs: 'account',
  contacts: 'account',
  finance: 'account',
  forms: 'account',
  sheets: 'account',
  slides: 'account',
  whiteboards: 'account',
  track: 'mac',
  ai: 'account',
  learn: 'account',
  teach: 'account',
  lms: 'account',
  colab: 'account',
  cms: 'account',
  inventory: 'account',
  storefront: 'web',
  pay: 'account',
  shortener: 'account',
  git: 'web',
  tools: 'web',
  worlds: 'account',
} as const satisfies Record<string, Needs>;

export type AppId = keyof typeof APPS;

/** In the order of the Apps page. */
export const APP_IDS = Object.keys(APPS) as AppId[];

export const isAppId = (value: unknown): value is AppId =>
  typeof value === 'string' && Object.hasOwn(APPS, value);

export const needsOf = (app: AppId): Needs => APPS[app];

/**
 * Apps that always open their own page on this Mac when available. Once
 * that page is built, it is the only one: for the bar and the Apps page too.
 * The pages of Tasks and Worlds lead on to the website's.
 */
const ONLY_HERE: readonly string[] = [
  'tasks',
  'habits',
  'vision',
  'track',
  'tools',
  'lms',
  'worlds',
] satisfies AppId[];

export const isOnlyHere = (app: string): boolean => ONLY_HERE.includes(app);

/** Apps that the website doesn't have. Without their page here there are none. */
const NOT_ONLINE: readonly string[] = ['habits', 'vision'] satisfies AppId[];

/**
 * Apps that open only with their page on this Mac. Track and Tasks are also on
 * the website, but their pages here are what leads there.
 */
export const needsOwnPage = (app: string): boolean =>
  app === 'track' || app === 'tasks' || NOT_ONLINE.includes(app);

/**
 * Apps whose page here only shows what is published online. It keeps nothing on
 * this Mac.
 */
const ONLY_SHOWS: readonly string[] = ['worlds'] satisfies AppId[];

export const onlyShows = (app: string): boolean => ONLY_SHOWS.includes(app);

/**
 * Apps whose page here only leads to the website. It keeps nothing on this Mac.
 */
const ONLY_LEADS_ONLINE: readonly string[] = ['storefront'] satisfies AppId[];

export const onlyLeadsOnline = (app: string): boolean =>
  ONLY_LEADS_ONLINE.includes(app);

/** Whether an app's page here only leads to or shows what is online. */
export const isOnlineHere = (app: string): boolean =>
  onlyLeadsOnline(app) || onlyShows(app);

/** Apps whose page is only for a workspace. This Mac shows its planner. */
const ONLY_PLACED: readonly string[] = ['calendar'] satisfies AppId[];

export const isOnlyPlaced = (app: string): boolean => ONLY_PLACED.includes(app);

/**
 * Whether the bar opens the page on this Mac, if the app has one. A page that
 * leads online comes first with an account too: the website has no such page.
 */
export const isOwn = (app: string, signedIn: boolean): boolean =>
  !isOnlyPlaced(app) && (!signedIn || isOnlyHere(app) || onlyLeadsOnline(app));

/**
 * Apps whose page here is another app than the website's with this name. Both
 * have a tile of their own, and the one of this Mac has a name of its own.
 */
const ANOTHER_HERE: readonly string[] = [] satisfies AppId[];

export const isAnotherHere = (app: string): boolean =>
  ANOTHER_HERE.includes(app);

/**
 * Whether its page here keeps what is made in it on this Mac, and belongs to no
 * account, whatever place is chosen. Habits has a list for each place, and Lumen
 * is no page of its own here.
 */
export const keepsHere = (app: string): boolean =>
  app === 'vision' ||
  app === 'tasks' ||
  (isAppId(app) &&
    app !== 'lumen' &&
    app !== 'chat' &&
    !isOnlyHere(app) &&
    !isOnlineHere(app) &&
    !isAnotherHere(app));

/**
 * Apps of this Mac that were tried in a finished app with the network off: add
 * something, restart, find it again. Only these are said to work on this Mac.
 * An app comes in here together with the log of that try.
 */
export const TRIED_OFFLINE: readonly AppId[] = [];

/**
 * Apps that are becoming a part of another one. They have no place of their own
 * on the Apps page or in the bar. Whoever looks for one finds its new home, and
 * from there its page on the website, until the home can do the same.
 */
const PARTS = {
  mira: 'lumen',
  nova: 'chat',
  research: 'lumen',
  wiki: 'docs',
  rewise: 'lumen',
  parley: 'meet',
  hive: 'worlds',
  mind: 'worlds',
  lettin: 'docs',
} as const satisfies Record<string, AppId>;

export type PartId = keyof typeof PARTS;
export const PART_IDS = Object.keys(PARTS) as PartId[];
export const isPartId = (value: unknown): value is PartId =>
  typeof value === 'string' && Object.hasOwn(PARTS, value);
export const homeOf = (part: PartId): AppId => PARTS[part];

/** What a person can open. Every part needs an account. */
export type OpenId = AppId | PartId;

/** The groups of the Apps page, from what works anywhere to what needs most. */
export const NEEDS: readonly Needs[] = ['mac', 'web', 'account'];
