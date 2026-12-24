import { placeOf } from './app-place.ts';
import { APP_ORIGIN } from './config.ts';
import type { Screen } from './this-mac/calls.ts';
import { languageOf, type Strings } from './strings.ts';
import { isFirstPartyUrl } from './url-policy.ts';

export const BAR_WIDTH = 72;

/** Shapes from Lucide 1.61.0 (ISC licence), the icon set of the web apps. */
const ICONS = {
  platform:
    '<path d="M3 10a2 2 0 0 1 .7-1.5l7-6a2 2 0 0 1 2.6 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M15 21v-8H9v8"/>',
  tasks: '<circle cx="12" cy="12" r="10"/><path d="m16 9-5.5 5.5L8 12"/>',
  calendar:
    '<path d="M8 2v3M16 2v3M3 9h18"/><rect x="3" y="3" width="18" height="18" rx="2"/>',
  chat: '<path d="M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z"/>',
  meet: '<path d="m16 13 5.223 3.482a.5.5 0 0 0 .777-.416V7.87a.5.5 0 0 0-.752-.432L16 10.5"/><rect x="2" y="6" width="14" height="12" rx="2"/>',
  mail: '<path d="m22 7-8.991 5.727a2 2 0 0 1-2.009 0L2 7"/><rect x="2" y="4" width="20" height="16" rx="2"/>',
  drive:
    '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  docs: '<path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z"/><path d="M14 2v5a1 1 0 0 0 1 1h5M10 9H8M16 13H8M16 17H8"/>',
  contacts:
    '<path d="M15 13a3 3 0 1 0-6 0"/><path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20"/><circle cx="12" cy="8" r="2"/>',
  finance:
    '<path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/>',
  forms:
    '<rect width="8" height="4" x="8" y="2" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2M12 11h4M12 16h4M8 11h.01M8 16h.01"/>',
  apps: '<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>',
} as const;

export type BarApp = keyof typeof ICONS;
export const BAR_APPS = Object.keys(ICONS) as BarApp[];

/** The bar can only name an app; the address is made here. */
export function isBarApp(value: unknown): value is BarApp {
  return typeof value === 'string' && Object.hasOwn(ICONS, value);
}

/** The app's own items: Lumen, This Mac for a signed-in person, the sign-in. */
const OWN_ICONS = {
  lumen:
    '<path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5M9 18h6M10 22h4"/>',
  mac: '<rect x="4" y="5" width="16" height="11" rx="2"/><path d="M2 20h20"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
} as const;
export type BarItem = BarApp | keyof typeof OWN_ICONS;

export const isBarItem = (value: unknown): value is BarItem =>
  (typeof value === 'string' && Object.hasOwn(OWN_ICONS, value)) ||
  isBarApp(value);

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
    `<button type="button" data-app="${item}" class="${kind}"><svg viewBox="0 0 24 24" aria-hidden="true">${{ ...ICONS, ...OWN_ICONS }[item]}</svg><span>${name}</span></button>`;
  const buttons = [
    button('mac', text.mac, 'in'),
    '<hr class="in">',
    ...BAR_APPS.map((app) => {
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
button { all: unset; flex: none; display: grid; justify-items: center; gap: 4px; padding: 8px 2px 6px; border-radius: 10px; color: rgb(var(--ink) / .72); }
.low { margin-top: auto; }
hr { width: 100%; margin: 4px 0; border: 0; border-top: 1px solid rgb(var(--ink) / .12); flex: none; }
:root[data-signed-in=no] .in, :root[data-signed-in=yes] .out { display: none; }
button:hover { background: rgb(var(--ink) / .06); color: rgb(var(--ink)); }
button[aria-current] { background: rgb(var(--ink) / .12); color: rgb(var(--ink)); }
button[aria-busy=true] svg { animation: wait 1s ease-in-out .15s infinite alternate; }
@keyframes wait { to { opacity: .35; } }
button:focus-visible { outline: 2px solid rgb(var(--ink) / .7); outline-offset: -2px; }
svg { width: 20px; height: 20px; fill: none; stroke: currentColor; stroke-width: 1.75; stroke-linecap: round; stroke-linejoin: round; }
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
