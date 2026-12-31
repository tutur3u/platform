import type { AppLanguage } from '../../shared/apps/words.ts';
import { profileWords } from '../../shared/profile/words.ts';

/** All that the menu can ask for. What each one opens is in `profile.ts`. */
const CHOICES = [
  'profile',
  'offline',
  'notifications',
  'news',
  'settings',
  // Only in an app without Settings, which has them on its pages.
  'plan',
  'accounts',
  'signOut',
] as const;
export type Choice = (typeof CHOICES)[number];
export const isChoice = (value: unknown): value is Choice =>
  (CHOICES as readonly unknown[]).includes(value);

/** Its card is this wide, and stays this far from the edges of the window. */
export const CARD_WIDTH = 290;
export const CARD_EDGE = 8;

/** What the menu opens in the app itself. An app without its own pages has none. */
export type MenuParts = {
  news: boolean;
  settings: boolean;
  /** It waits for an update, and the app is still online. */
  offline?: boolean | 'waits';
};

/** Shapes from Lucide 1.61.0 (ISC). */
const ICONS = {
  offline:
    '<path d="m2 2 20 20"/><path d="M5.782 5.782A7 7 0 0 0 9 19h8.5a4.5 4.5 0 0 0 1.307-.193"/><path d="M21.532 16.5A4.5 4.5 0 0 0 17.5 10h-1.79A7.008 7.008 0 0 0 10 5.07"/>',
  settings:
    '<path d="M14 17H5"/><path d="M19 7h-9"/><circle cx="17" cy="17" r="3"/><circle cx="7" cy="7" r="3"/>',
  news: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13"/><path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5A4.8 8 0 0 1 12 8a4.8 8 0 0 1 4.5-5 2.5 2.5 0 0 1 0 5"/>',
  notifications:
    '<path d="M10.268 21a2 2 0 0 0 3.464 0"/><path d="M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326"/>',
  plan: '<rect width="20" height="14" x="2" y="5" rx="2"/><path d="M2 10h20"/>',
  accounts:
    '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  signOut:
    '<path d="m16 17 5-5-5-5"/><path d="M21 12H9"/><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/>',
  profile: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
};
const icon = (name: Choice) =>
  `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;

/**
 * The menu over the whole window, so that a click beside it closes it. It has
 * no script and no request, and names nobody: its preload fills that in.
 */
export function menuPageUrl(language: AppLanguage, has: MenuParts): string {
  const t = profileWords(language);
  const item = (choice: Choice, end = '', more = '') =>
    `<button type="button" role="menuitem" tabindex="-1" data-choice="${choice}"${more}>${icon(choice)}<span>${t[choice]}</span>${end}</button>`;
  const items = [
    item('profile'),
    item('notifications', '<b class="n" hidden></b>'),
    has.news
      ? item(
          'news',
          `<b class="new" role="img" aria-label="${t.unseen}" hidden></b>`
        )
      : '',
    has.offline
      ? `<button type="button" role="menuitemcheckbox" tabindex="-1" data-choice="offline" aria-checked="false">${icon('offline')}<span>${has.offline === 'waits' ? t.offlineWaits : t.offline}</span><i class="switch"></i></button>`
      : '',
    has.settings
      ? item(
          'settings',
          '<kbd aria-hidden="true">⌘,</kbd>',
          ' aria-keyshortcuts="Meta+,"'
        )
      : `${item('plan')}${item('accounts')}${item('signOut')}`,
  ].join('');
  const html = `<!doctype html>
<html lang="${language}">
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:">
<title>${t.account}</title>
<style>
:root { color-scheme: light dark; --card: light-dark(#ffffff, #211d26); --soft: light-dark(#fff1ee, #2f2935); --line: light-dark(#f0e1dd, #3a3241); --field: light-dark(#dcc8c3, #544a5c); --ink: light-dark(#26212b, #f6eff4); --mute: light-dark(#6b6170, #b3a8b5); --ring: light-dark(#2a55a8, #b5cdff); --on: light-dark(#fffbfa, #18151c); }
* { box-sizing: border-box; }
html, body { height: 100%; margin: 0; background: transparent; }
body { font: 600 14px/20px 'Nunito Variable', system-ui; color: var(--ink); user-select: none; -webkit-user-select: none; cursor: default; -webkit-font-smoothing: antialiased; }
main { position: absolute; left: var(--left, 12px); bottom: var(--bottom, 12px); width: ${CARD_WIDTH}px; max-width: calc(100vw - var(--left, 12px) - ${CARD_EDGE}px); max-height: calc(100vh - var(--bottom, 12px) - ${CARD_EDGE}px); overflow-y: auto; scrollbar-width: thin; scrollbar-color: var(--mute) transparent; scroll-padding-block: 6px; padding: 6px; border: 1px solid var(--field); border-radius: 12px; background: var(--card); box-shadow: 0 18px 44px -10px light-dark(rgb(38 33 43 / .32), rgb(0 0 0 / .7)); }
.who { display: grid; grid-template-columns: 40px minmax(0, 1fr); gap: 10px; align-items: center; padding: 8px 8px 12px; border-bottom: 1px solid var(--line); margin-bottom: 6px; }
.me { width: 40px; height: 40px; border-radius: 50%; overflow: hidden; display: grid; place-items: center; background: light-dark(#d4f2ee, #17332f); color: light-dark(#17675e, #93e0d5); font-weight: 800; }
.me img { width: 40px; height: 40px; object-fit: cover; }
.me img:not([src]), .me:has(img[src]) > :not(img) { display: none; }
.who > div { display: grid; grid-template-columns: minmax(0, 1fr); align-content: center; height: 36px; }
.who [hidden] { display: none; }
.who b { display: block; font-size: 15px; font-weight: 800; }
.who small { display: block; font-size: 12px; line-height: 16px; color: var(--mute); }
.who b, .who small, span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
button { all: unset; box-sizing: border-box; border-radius: 7px; }
[role=menuitem], [role=menuitemcheckbox] { display: grid; grid-template-columns: 32px minmax(0, 1fr) auto; align-items: center; gap: 8px; width: 100%; height: 32px; padding: 0 8px; }
button:hover, button:focus { background: var(--soft); }
button:hover svg, button:focus svg { color: var(--ink); }
.switch { width: 30px; height: 18px; padding: 2px; border-radius: 9px; justify-items: start; background: var(--field); }
.switch::before { content: ''; width: 14px; height: 14px; border-radius: 50%; background: var(--card); }
[aria-checked=true] .switch { justify-items: end; background: var(--ring); }
@media (prefers-contrast: more) { button:focus { outline: 2px solid var(--ring); outline-offset: -2px; } }
svg { width: 16px; height: 16px; justify-self: center; fill: none; stroke: currentColor; stroke-width: 1.9; stroke-linecap: round; stroke-linejoin: round; color: var(--mute); }
i { display: grid; justify-self: center; }
.n { min-width: 18px; padding: 0 5px; border-radius: 9px; background: var(--ring); color: var(--on); font-size: 11px; line-height: 18px; font-weight: 800; text-align: center; }
.new { width: 8px; height: 8px; margin: 0 5px; border-radius: 50%; background: var(--ring); }
kbd { padding: 0 4px; font: inherit; font-size: 12px; color: var(--mute); }
[hidden] { display: none !important; }
</style>
<main hidden><div class="who"><span class="me" aria-hidden="true"><i class="none">${icon('profile')}</i><span class="initials"></span><img alt=""></span><div><b class="name" dir="auto"></b><small class="email" dir="ltr"></small></div></div>
<div role="menu" aria-label="${t.account}">${items}</div></main>
</html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}
