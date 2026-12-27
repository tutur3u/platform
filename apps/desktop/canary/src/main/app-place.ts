import { APP_ORIGIN, MEET_ORIGIN } from './config.ts';
import { isFirstPartyUrl } from './url-policy.ts';

/** First path segments on tuturuuu.com that belong to an app of their own. */
export const APEX_APPS: ReadonlySet<string> = new Set([
  'admin',
  'ai',
  'apps',
  'calendar',
  'chat',
  'cms',
  'contacts',
  'docs',
  'drive',
  'external',
  'finance',
  'forms',
  'git',
  'hive',
  'inventory',
  'learn',
  'lettin',
  'mail',
  'meet',
  'mind',
  'nova',
  'parley',
  'pay',
  'playground',
  'sheets',
  'slides',
  'storefront',
  'tasks',
  'teach',
  'tools',
  'track',
  'whiteboards',
  'wiki',
  'workspace',
  'worlds',
]);

/** Apps without a mount of their own, at the root of tuturuuu.com. */
const ROOT_APPS = new Set(['colab', 'lms', 'mira', 'research']);

/** Apps that are pages of a workspace, by their name in its address. */
const WORKSPACE_APPS: ReadonlyMap<string | undefined, string> = new Map([
  ['notes', 'notes'],
  ['link-shortener', 'shortener'],
]);

/** Steps of a sign-in or sign-out. Nobody returns to one of these. */
const PASSING_PAGES = new Set([
  'login',
  'logout',
  'verify-token',
  'signup',
  'sso',
  'add-account',
  'reset-password',
  'onboarding',
  'no-access',
  'api',
  'auth',
]);

/** Apps whose addresses name something else first: a room, an owner, a shop. */
const APPS_WITHOUT_WORKSPACE = new Set([
  'apps',
  'colab',
  'external',
  'git',
  'hive',
  'lms',
  'marketing',
  'meet',
  'mira',
  'nova',
  'parley',
  'playground',
  'research',
  'storefront',
  'tools',
  'worlds',
]);

/** First path segments of single pages, where other apps name a workspace. */
const SINGLE_PAGES = new Set(
  `about acceptable-use account auth-error blog branding careers changelog cite
  colab community-guidelines contact contact-link contributors creators
  dashboard design documents download embed f facebook-mockup games home
  integrations invite legal lms meet-together mira models not-available
  not-whitelisted parent-invite parent-links p partners pitch play portfolio
  pricing privacy products qr-generator research s saved security settings
  share shared shortener socials solutions spaces store task-link-preview
  terms u ui users visualizations women-in-tech workshops world worlds
  ~offline`.split(/\s+/)
);

export type AppPlace = {
  app: string;
  /** Null when the address does not name one. */
  workspace: string | null;
  /** One exact page is meant: one below the app's first page, or a box over it. */
  deep: boolean;
};

/** The app and workspace an address shows, or null for a passing page. */
export function placeOf(raw: string): AppPlace | null {
  if (!isFirstPartyUrl(raw)) return null;
  const url = new URL(raw);
  const path = url.pathname.split('/').filter(Boolean);
  if (path[0] === 'en' || path[0] === 'vi') path.shift();
  let app = 'platform';
  if (url.origin === MEET_ORIGIN) app = 'meet';
  else if (url.origin !== APP_ORIGIN) app = url.hostname.split('.')[0] ?? '';
  else if (
    path[0] !== undefined &&
    (APEX_APPS.has(path[0]) || ROOT_APPS.has(path[0]))
  )
    app = path.shift() ?? app;
  const [first = null, ...rest] = path;
  // The bare front page is the public site.
  if (app === 'platform' && first === null) return null;
  if (first !== null && PASSING_PAGES.has(first)) return null;
  const single =
    first !== null &&
    (APPS_WITHOUT_WORKSPACE.has(app) || SINGLE_PAGES.has(first));
  const inWorkspace =
    app === 'platform' && !single ? WORKSPACE_APPS.get(rest[0]) : undefined;
  if (inWorkspace) {
    app = inWorkspace;
    rest.shift();
  }
  return {
    app,
    workspace: single ? null : first,
    deep:
      (single || rest.length > 0 || url.searchParams.has('settingsDialog')) &&
      !isLauncherLink(raw),
  };
}

/**
 * True for the first page of a workspace. Settings and other pages that belong
 * to no app share its place, `platform`, but they are not Home.
 */
export function isHome(raw: string): boolean {
  const place = placeOf(raw);
  if (place?.app !== 'platform' || place.workspace === null) return false;
  const path = new URL(raw).pathname.replace(/^\/(en|vi)(?=\/)/, '');
  return path.split('/').filter(Boolean).length === 1;
}

/** The same for an open page, unless it is stuck or on its way elsewhere. */
export const isAtHome = (page: { url(): string; isSettled(): boolean }) =>
  isHome(page.url()) && page.isSettled();

/** The app launcher and the sidebar mark their links; they mean "the app". */
export function isLauncherLink(raw: string): boolean {
  return (
    isFirstPartyUrl(raw) &&
    new URL(raw).searchParams.get('source') === 'sidebar-apps'
  );
}

/** Leaving Meet must end the call, so its page never stays in the background. */
export function mayStayOpen(app: string): boolean {
  return app !== 'meet';
}

/** Loading one of these only reads, also the first time. */
const LOAD_AHEAD = new Set(['drive', 'docs', 'finance', 'forms', 'apps']);
/**
 * The first visit sets something up, so a person makes it: a mailbox, an
 * encryption key, a workspace's subscription, a missing link to a profile.
 * Chat asks the server for new messages, so only for someone who uses it.
 */
const LOAD_AHEAD_ONCE_VISITED = new Set([
  'platform',
  'calendar',
  'chat',
  'contacts',
  'mail',
]);

/**
 * Whether an app may load before anyone asks for it. Chat marks messages as
 * read only while its page is visible. Tasks shows colleagues on a shared board
 * that the person is there. Meet opens the microphone.
 */
export function mayLoadAhead(
  { app, workspace }: AppPlace,
  visited: boolean
): boolean {
  if (LOAD_AHEAD.has(app)) return true;
  if (app === 'tasks') return visited && workspace === 'personal';
  return visited && LOAD_AHEAD_ONCE_VISITED.has(app);
}

let placeNews = () => {};
/** Hears when the person chooses this Mac in the sidebar, or no longer does. */
export function onPlaceNews(run: () => void): void {
  placeNews = run;
}

/** For the window, which asks it after each change of its bar. */
export function placeTeller(isHere: () => boolean): () => void {
  let wasHere = false;
  return () => {
    if (isHere() === wasHere) return;
    wasHere = !wasHere;
    placeNews();
  };
}
