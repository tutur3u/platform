import { appSymbol, hasLogo, type LogoApp } from './app-logos.ts';
import { placeOf } from './app-place.ts';
import { APP_ORIGIN } from './config.ts';
import type { Screen } from './this-mac/calls.ts';
import { languageOf, type Strings } from './strings.ts';
import { isFirstPartyUrl } from './url-policy.ts';

export const BAR_WIDTH = 72;

/** The web apps this app can open by name, in the order of the Go menu. */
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

/** Those with a button in the bar, in its order. The others open by a link. */
export const PINNED_APPS = [
  'platform',
  'tasks',
  'calendar',
  'apps',
] as const satisfies readonly BarApp[];

export const isPinned = (app: string): boolean =>
  (PINNED_APPS as readonly string[]).includes(app);

/** The bar can only name an app; the address is made here. */
export function isBarApp(value: unknown): value is BarApp {
  return (BAR_APPS as readonly unknown[]).includes(value);
}

/** The app's own items: Lumen, This Mac for a signed-in person, the sign-in. */
const OWN_ITEMS = ['lumen', 'mac', 'user'] as const;
export type BarItem = BarApp | (typeof OWN_ITEMS)[number];

export const isBarItem = (value: unknown): value is BarItem =>
  (OWN_ITEMS as readonly unknown[]).includes(value) || isBarApp(value);

/** Places that are no app of their own: shapes from Lucide 1.61.0 (ISC). */
const ICONS = {
  apps: '<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>',
  mac: '<rect x="4" y="5" width="16" height="11" rx="2"/><path d="M2 20h20"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
} satisfies Record<Exclude<BarItem, LogoApp>, string>;

const picture = (item: BarItem) =>
  hasLogo(item)
    ? appSymbol(item)
    : `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[item]}</svg>`;

/** Signed out, these three show what is on this Mac. */
export const OWN_SCREENS: Partial<Record<BarApp, Screen>> = {
  platform: 'home',
  tasks: 'tasks',
  calendar: 'calendar',
};

/** The same addresses as the web app switcher, in the workspace now open. */
export function barAddress(app: BarApp, openWorkspace: string | null): string {
  const workspace = encodeURIComponent(openWorkspace ?? 'personal');
  const path = {
    platform: `/${workspace}`,
    tasks: `/tasks/${workspace}/tasks`,
    mail: `/mail/${workspace}/inbox`,
    meet: '/meet/personal/meetings',
    apps: '/apps',
  }[app as string];
  return `${APP_ORIGIN}${path ?? `/${app}/${workspace}`}?source=sidebar-apps`;
}

/** The app to mark, or null on a page without the bar, such as sign-in. */
export function barAppAt(url: string): string | null {
  return placeOf(url)?.app ?? null;
}

/**
 * What the app draws beside this page, as a list with spaces between. The web
 * apps read it to leave out what would show twice. It is about looks only.
 */
export function drawnBeside(url: string, hasLumen: boolean): string {
  const words = [];
  if (barAppAt(url)) words.push('apps');
  // Not drawn beside it: the page may offer Lumen, because it can open here.
  if (hasLumen && isFirstPartyUrl(url)) words.push('lab');
  return words.join(' ');
}

/** A page without any script or request; its preload answers the clicks. */
export function barPageUrl(
  text: Strings,
  locale: string,
  hasLumen: boolean
): string {
  const button = (item: BarItem, name: string, kind = '') =>
    `<button type="button" data-app="${item}" class="${kind}">${picture(item)}<span>${name}</span></button>`;
  const buttons = [
    button('mac', text.mac, 'in'),
    '<hr class="in">',
    ...PINNED_APPS.map((app) => {
      const own = button(app, text[app], app === 'apps' ? 'low' : '');
      // Last of those that need no account.
      return app === 'calendar' && hasLumen
        ? own + button('lumen', text.lumen)
        : own;
    }),
    button('user', text.signIn, 'out'),
  ].join('');
  const html = `<!doctype html>
<html lang="${languageOf(locale)}">
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${text.apps}</title>
<style>
:root { --ink: 246 239 244; --page: #1d1a22; }
* { box-sizing: border-box; }
body { margin: 0; height: 100vh; background: var(--page); color: rgb(var(--ink)); font: 500 11px/14px system-ui; user-select: none; -webkit-user-select: none; cursor: default; }
nav { height: 100%; padding: 8px 6px; display: flex; flex-direction: column; gap: 2px; overflow-y: auto; scrollbar-width: none; border-right: 1px solid rgb(var(--ink) / .12); }
button { all: unset; flex: none; display: grid; justify-items: center; gap: 4px; padding: 7px 2px 5px; border-radius: 10px; color: rgb(var(--ink) / .72); }
.low { margin-top: auto; }
hr { width: 100%; margin: 4px 0; border: 0; border-top: 1px solid rgb(var(--ink) / .12); flex: none; }
:root[data-signed-in=no] .in, :root[data-signed-in=yes] .out { display: none; }
button:hover { background: rgb(var(--ink) / .06); color: rgb(var(--ink)); }
button[aria-current] { background: rgb(var(--ink) / .12); color: rgb(var(--ink)); }
button[aria-busy=true] svg { animation: wait 1s ease-in-out .15s infinite alternate; }
@keyframes wait { to { opacity: .35; } }
button:focus-visible { outline: 2px solid rgb(var(--ink) / .7); outline-offset: -2px; }
svg { width: 22px; height: 22px; fill: none; stroke: currentColor; stroke-width: 2.75; stroke-linecap: round; stroke-linejoin: round; color: rgb(var(--ink)); opacity: .72; }
button:hover svg, button[aria-current] svg { opacity: 1; }
:lang(vi) nav { padding-inline: 3px; }
:lang(vi) button { padding-inline: 1px; }
span { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
<nav aria-label="${text.apps}">${buttons}</nav>
</html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

/** Light or dark writing, whichever reads better on the page's colour. */
export function inkOn(colour: string): string {
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((at) =>
    Number.parseInt(colour.slice(at, at + 2), 16)
  );
  const brightness = (red * 299 + green * 587 + blue * 114) / 1000;
  return brightness > 140 ? '38 33 43' : '246 239 244';
}
