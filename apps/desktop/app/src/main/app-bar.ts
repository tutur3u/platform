import { isAvailable } from '../shared/apps/native-availability.ts';
import {
  type AppId,
  isAppId,
  isOnlineHere,
  isOnlyHere,
} from '../shared/apps/list.ts';
import { pinsIn } from '../shared/apps/bar.ts';
import { appLogo, appSymbol, hasLogo, logoOf } from '../shared/apps/logos.ts';
import type { Pins } from '../shared/apps/pins.ts';
import { type AppRows, USUAL_APP_ROWS } from '../shared/apps/rows.ts';
import { appName, nameHere } from '../shared/apps/words.ts';
import { appAddress } from './apps/address.ts';
import { isAtHome, placeOf } from './app-place.ts';
import { iconShapes } from '../page/icons.ts';
import { BAR_STYLE } from './bar-style.ts';
import { SIDE_STYLE } from './side/style.ts';
import { APP_ORIGIN } from './config.ts';
import type { Screen } from './this-mac/calls.ts';
import { languageOf, type Strings } from './strings.ts';
import { isFirstPartyUrl } from './url-policy.ts';

/**
 * The web apps that the menu names, in its order. The sidebar has the same as
 * long as nobody can pin any.
 */
export const BAR_APPS = [
  'platform',
  'tasks',
  'calendar',
  'chat',
  'meet',
  'mail',
  'drive',
  'docs',
  'contacts',
  'finance',
  'forms',
  'apps',
] as const;
export type BarApp = (typeof BAR_APPS)[number];

/** The bar can only name an app; the address is made here. */
export function isBarApp(value: unknown): value is BarApp {
  return (BAR_APPS as readonly unknown[]).includes(value);
}

/** The app's own: Lumen, This Mac when signed in, Settings, the sign-in. */
const OWN_ITEMS = ['lumen', 'mac', 'settings', 'user'] as const;
export type BarItem = BarApp | AppId | (typeof OWN_ITEMS)[number];

export const isBarItem = (value: unknown): value is BarItem =>
  (OWN_ITEMS as readonly unknown[]).includes(value) ||
  isBarApp(value) ||
  isAppId(value);

/** Everything in the bar that has a page on the website. */
export type WebItem = BarApp | Exclude<AppId, 'lumen'>;
export const isWebItem = (value: unknown): value is WebItem =>
  isBarApp(value) || (isAppId(value) && value !== 'lumen');

/**
 * Places that are no app of their own: shapes from Lucide 1.61.0 (ISC).
 * `web` stands for any other app without a logo.
 */
const ICONS = {
  arrowUp: '<path d="m5 12 7-7 7 7"/><path d="M12 19V5"/>',
  warning:
    '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4M12 17h.01"/>',
  web: '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
  apps: '<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>',
  offline:
    '<path d="m2 2 20 20"/><path d="M5.782 5.782A7 7 0 0 0 9 19h8.5a4.5 4.5 0 0 0 1.307-.193"/><path d="M21.532 16.5A4.5 4.5 0 0 0 17.5 10h-1.79A7.008 7.008 0 0 0 10 5.07"/>',
  more: '<path d="m7 15 5 5 5-5"/><path d="m7 9 5-5 5 5"/>',
  fold: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  mac: '<rect x="4" y="5" width="16" height="11" rx="2"/><path d="M2 20h20"/>',
  settings:
    '<path d="M14 17H5"/><path d="M19 7h-9"/><circle cx="17" cy="17" r="3"/><circle cx="7" cy="7" r="3"/>',
  back: '<path d="m15 18-6-6 6-6"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
};
const hasIcon = (item: BarItem): item is BarItem & keyof typeof ICONS =>
  Object.hasOwn(ICONS, item);

const icon = (name: keyof typeof ICONS, kind = '') =>
  `<svg viewBox="0 0 24 24" aria-hidden="true"${kind && ` class="${kind}"`}>${ICONS[name]}</svg>`;

/** Folds the sidebar, and opens it from the page beside it. */
export const EXPAND_ICON = icon('fold');

/** Colour in the grid of the open sidebar. False draws plain shapes there too. */
const HAS_COLOUR = true;

/** The logo for the open sidebar, and the plain shape for the folded one. */
const picture = (item: BarItem, place: string) => {
  const logo = logoOf(item);
  const name = hasIcon(item) ? item : 'web';
  const plain = hasLogo(logo) ? appSymbol(logo) : icon(name);
  // A place of its own has no logo, and looks the same in both.
  if (!HAS_COLOUR || item === 'apps') return plain;
  const colour = hasLogo(logo) ? appLogo(logo, place) : icon(name, 'tile');
  return `<i class="logo">${colour}</i>${plain}`;
};

/** Signed out, these two show what is on this Mac. Tasks has a page of its own. */
export const OWN_SCREENS: Partial<Record<BarItem, Screen>> = {
  platform: 'home',
  calendar: 'calendar',
};

// Settings resolves an unavailable app page to General, including in offline builds.
export function settingsForApp(item: string | null): string {
  if (item === 'lumen') return '/settings/chat-display';
  return isAppId(item) || item === 'notifications'
    ? `/settings/${item}`
    : '/settings';
}

/** What the bar marks for a page of this app, by the page's own name. */
export const markOf = (page: string | null): string | null =>
  page === 'home' ? 'platform' : page === 'chat' ? 'lumen' : page;

/** The only place that the sidebar names. */
export type Saves = 'mac';

/**
 * Whether the app that the bar marks saves on this Mac. `isOwnPage`: its page
 * comes from this app and not from the website. Null: it saves elsewhere, or has
 * nothing to save.
 */
export function savesOf(item: string | null, isOwnPage: boolean): Saves | null {
  if (item === 'lumen') return 'mac';
  if (item === null || isOnlyHere(item)) return null;
  // A page of ours that only offers the sign-in is one of "apps".
  if (['apps', 'settings', 'user', 'notifications'].includes(item)) return null;
  return isOwnPage && !isOnlineHere(item) ? 'mac' : null;
}

/** The same addresses as the web app switcher, in the workspace now open. */
export function barAddress(app: WebItem, openWorkspace: string | null): string {
  if (app !== 'platform' && app !== 'apps')
    return appAddress(app, openWorkspace);
  const workspace = encodeURIComponent(openWorkspace ?? 'personal');
  return `${APP_ORIGIN}/${app === 'apps' ? app : workspace}?source=sidebar-apps`;
}

/** The app to mark, or null on a page without the bar, such as sign-in. */
export function barAppAt(url: string): string | null {
  return placeOf(url)?.app ?? null;
}

/** Whether this page is what a click on the item asks for. */
export const isOpenIn = (
  page: { url(): string; isSettled(): boolean },
  item: string
): boolean =>
  item === 'platform' ? isAtHome(page) : barAppAt(page.url()) === item;

/** Their pages have a switcher of the libraries, which our preload can hide. */
const WITH_SWITCHER = new Set(['tasks', 'calendar']);

/**
 * What the app draws beside this page, as a list with spaces between. The web
 * apps read it to leave out what would show twice. It is about looks only.
 * `isNamed`: the sidebar shows the library with this word by its name.
 */
export function drawnBeside(
  url: string,
  hasLumenUI: boolean,
  isNamed: (word: string) => boolean = () => false
): string {
  const words = [];
  const place = placeOf(url);
  if (place) words.push('apps');
  if (
    place?.workspace &&
    WITH_SWITCHER.has(place.app) &&
    isNamed(place.workspace)
  )
    words.push('library');
  // The website may offer the lab link only if this window can open it.
  if (hasLumenUI && isFirstPartyUrl(url)) words.push('lab');
  return words.join(' ');
}

/**
 * The sidebar: which library is open, the apps, and at the foot Settings and
 * the sign-in, or whoever is signed in. A page
 * without any script or request; its preload answers the clicks. The classes say
 * where an app shows: `in` with the account chosen, `out` with this Mac.
 */
export function barPageUrl(
  text: Strings,
  locale: string,
  hasLumenUI: boolean,
  hasPages = false,
  /** The apps that the person keeps in the sidebar. */
  pins?: Pins,
  rows: AppRows = USUAL_APP_ROWS,
  /** The app has its search over all apps. */
  hasSearch = false
): string {
  const button = (item: BarItem, name: string, kind = '') =>
    `<button type="button" data-app="${item}" class="${kind}">${picture(item, kind)}<span>${name}</span></button>`;
  // Filter before counting rows. Keep both saved lists intact for other windows.
  const pinned = (side: keyof Pins) =>
    (pins?.[side] ?? [])
      .filter(isAvailable)
      .filter((app) => app !== 'lumen' || hasLumenUI)
      .slice(0, pinsIn(rows))
      .map((app) =>
        button(
          app,
          (side === 'out' ? nameHere : appName)(app, languageOf(locale)),
          side
        )
      );
  const all = BAR_APPS.flatMap((app) => {
    if (app === 'platform' || app === 'apps') return [];
    const own = button(app, text[app]);
    // Last of those that need no account.
    return app === 'calendar' && hasLumenUI
      ? [own, button('lumen', text.lumen)]
      : [own];
  });
  const apps = [
    button('platform', text.platform),
    '<div class="pins">',
    ...(pins ? [...pinned('out'), ...pinned('in')] : all),
    '</div>',
    button('apps', text.apps),
  ].join('');
  const buttons = [
    `<div class="strip"><button type="button" data-press="fold" class="fold" aria-label="${text.sidebar}">${EXPAND_ICON}</button></div>`,
    '<div class="workspace">',
    `<button type="button" data-press="library" class="library" aria-haspopup="menu" aria-description="${text.library}">`,
    `<img class="online" alt="" draggable="false">${icon('mac', 'here')}<span class="online" dir="auto">${text.online}</span><span class="here">${text.mac}</span>${icon('more', 'more')}</button>`,
    hasSearch
      ? `<button type="button" data-press="search" class="search" aria-label="${text.search}" aria-haspopup="dialog" aria-keyshortcuts="Meta+K">${icon('search')}</button>`
      : '',
    '</div>',
    hasPages
      ? [
          '<div class="side" hidden><div class="side-top">',
          `<button type="button" data-press="back">${icon('back')}<span>${text.back}</span></button>`,
          `<button type="button" class="side-apps" aria-expanded="false" aria-label="${text.apps}">${icon('apps')}</button></div>`,
          '<div class="side-nav"></div><div class="side-do"></div><div class="side-list"></div><p class="said" role="status"></p></div>',
          iconShapes(),
        ].join('')
      : '',
    `<div class="apps">${apps}</div>`,
    '<div class="foot">',
    `<button type="button" data-press="offline" class="offline" aria-haspopup="dialog">${icon('offline')}<span>${text.offlineMode}</span></button>`,
    hasPages
      ? `<button type="button" data-app="settings">${icon('settings')}<span>${text.settings}</span></button>`
      : '',
    // Before the sign-in and the profile, so that it takes their row's end.
    `<button type="button" data-press="update" class="up"><svg viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="16"/><circle class="ring" cx="18" cy="18" r="16" pathLength="100"/></svg>${icon('arrowUp')}${icon('warning')}</button>`,
    `<button type="button" data-app="user" class="guest" aria-describedby="stays" data-hint="${text.signIn}. ${text.signInStays}">${icon('user')}<span>${text.signIn}</span></button>`,
    `<p id="stays" class="guest">${text.signInStays}</p>`,
    `<button type="button" data-profile class="member" aria-haspopup="menu" aria-label="${text.you}" data-you="${text.you}" data-unread="${text.unread}"><i class="face"><em></em>${icon('user')}<img alt=""></i><span dir="auto"></span><b></b></button></div>`,
    // Says that a version is ready or that one failed.
    '<p class="said" role="status"></p>',
  ].join('');
  const html = `<!doctype html>
<html lang="${languageOf(locale)}">
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:">
<title>Tuturuuu</title>
<style>${BAR_STYLE}${SIDE_STYLE}
</style>
<nav aria-label="Tuturuuu">${buttons}</nav>
<div class="grip" tabindex="0" role="separator" aria-orientation="vertical" aria-label="${text.resizeSidebar}" aria-valuemin="224" aria-valuemax="420" aria-valuenow="256"></div>
</html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}
