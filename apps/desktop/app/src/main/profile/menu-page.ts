import type { AppLanguage } from '../../shared/apps/words.ts';
import { profileWords } from '../../shared/profile/words.ts';
import { MODES, type Mode } from '../../shared/theme/look.ts';

/** The entries that open something. The addresses are made in `profile.ts`. */
const ENTRIES = [
  'workspace',
  'publicProfile',
  'settings',
  'news',
  'notifications',
  'plan',
  'accounts',
  'signOut',
] as const;
type Entry = (typeof ENTRIES)[number];
/** How wide the sidebar is. */
const WIDTHS = ['open', 'folded'] as const;
export type Width = (typeof WIDTHS)[number];

/** All that the menu can ask for. The last two are choices with a mark. */
export type Choice = Entry | `sidebar-${Width}` | `theme-${Mode}`;
const CHOICES: readonly Choice[] = [
  ...ENTRIES,
  ...WIDTHS.map((width) => `sidebar-${width}` as const),
  ...MODES.map((mode) => `theme-${mode}` as const),
];
export const isChoice = (value: unknown): value is Choice =>
  (CHOICES as readonly unknown[]).includes(value);
/** Null for anything but a theme. */
export const modeIn = (choice: Choice): Mode | null =>
  MODES.find((mode) => choice === `theme-${mode}`) ?? null;

/** What the menu opens in the app itself. An app without its own pages has none. */
export type MenuParts = { news: boolean; settings: boolean };

/** Shapes from Lucide 1.61.0 (ISC). */
const ICONS = {
  online: '<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/>',
  mac: '<rect x="4" y="5" width="16" height="11" rx="2"/><path d="M2 20h20"/>',
  more: '<path d="m7 15 5 5 5-5"/><path d="m7 9 5-5 5 5"/>',
  publicProfile:
    '<circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a16 16 0 0 0 0 20M12 2a16 16 0 0 1 0 20"/>',
  settings:
    '<path d="M14 17H5"/><path d="M19 7h-9"/><circle cx="17" cy="17" r="3"/><circle cx="7" cy="7" r="3"/>',
  news: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13"/><path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5A4.8 8 0 0 1 12 8a4.8 8 0 0 1 4.5-5 2.5 2.5 0 0 1 0 5"/>',
  sidebar:
    '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/>',
  'sidebar-open':
    '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/><path d="m14 9 3 3-3 3"/>',
  'sidebar-folded':
    '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/><path d="m16 15-3-3 3-3"/>',
  theme:
    '<circle cx="12" cy="12" r="10"/><path d="M12 18a6 6 0 0 0 0-12v12z"/>',
  'theme-system':
    '<rect width="20" height="14" x="2" y="3" rx="2"/><path d="M8 21h8"/><path d="M12 17v4"/>',
  'theme-light':
    '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
  'theme-dark':
    '<path d="M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401"/>',
  notifications:
    '<path d="M10.268 21a2 2 0 0 0 3.464 0"/><path d="M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326"/>',
  plan: '<rect width="20" height="14" x="2" y="5" rx="2"/><path d="M2 10h20"/>',
  accounts:
    '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  signOut:
    '<path d="m16 17 5-5-5-5"/><path d="M21 12H9"/><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
};
const icon = (name: keyof typeof ICONS, kind = '') =>
  `<svg viewBox="0 0 24 24" aria-hidden="true"${kind && ` class="${kind}"`}>${ICONS[name]}</svg>`;

/**
 * The menu over the whole window, so that a click beside it closes it. It has
 * no script and no request, and names nobody: its preload fills that in.
 */
export function menuPageUrl(language: AppLanguage, has: MenuParts): string {
  const t = profileWords(language);
  const item = (choice: Exclude<Entry, 'workspace'>, end = '', more = '') =>
    `<button type="button" role="menuitem" tabindex="-1" data-choice="${choice}"${more}>${icon(choice)}<span>${t[choice]}</span>${end}</button>`;
  /** Its name and picture come from the preload, as the sidebar shows them. */
  const workspace = `<button type="button" role="menuitem" tabindex="-1" data-choice="workspace" aria-haspopup="menu" aria-description="${t.workspace}"><i>${icon('online', 'online')}${icon('mac', 'here')}</i><span class="place" dir="auto"></span>${icon('more')}</button>`;
  const choices = (kind: 'sidebar' | 'theme', all: readonly (Width | Mode)[]) =>
    `<div class="row" role="group" aria-label="${t[kind]}">${icon(kind)}<span>${t[kind]}</span><div>${all
      .map((one) => {
        const name = `${kind}-${one}` as keyof typeof ICONS;
        return `<button type="button" role="menuitemradio" tabindex="-1" data-choice="${name}" aria-checked="false" aria-label="${t[one]}" title="${t[one]}">${icon(name)}</button>`;
      })
      .join('')}</div></div>`;
  const line = '<hr role="separator">';
  const items = [
    workspace,
    line,
    item('publicProfile'),
    has.settings
      ? item(
          'settings',
          '<kbd aria-hidden="true">⌘,</kbd>',
          ' aria-keyshortcuts="Meta+,"'
        )
      : '',
    has.news ? item('news') : '',
    line,
    choices('sidebar', WIDTHS),
    choices('theme', MODES),
    line,
    item('notifications', '<b class="n" hidden></b>'),
    item('plan'),
    item('accounts'),
    `<div class="last">${line}${item('signOut')}</div>`,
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
main { position: absolute; left: var(--left, 12px); bottom: var(--bottom, 12px); width: 290px; max-width: calc(100vw - var(--left, 12px) - 8px); max-height: calc(100vh - var(--bottom, 12px) - 8px); overflow-y: auto; scrollbar-width: thin; scrollbar-color: var(--mute) transparent; scroll-padding-block: 6px 52px; padding: 6px 6px 0; border: 1px solid var(--field); border-radius: 12px; background: var(--card); box-shadow: 0 18px 44px -10px light-dark(rgb(38 33 43 / .32), rgb(0 0 0 / .7)); }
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
[role=menuitem], .row { display: grid; grid-template-columns: 32px minmax(0, 1fr) auto; align-items: center; gap: 8px; width: 100%; height: 32px; padding: 0 8px; }
.row div { display: flex; gap: 2px; margin-right: -4px; }
.row button { display: grid; place-items: center; width: 30px; height: 26px; }
button:hover, button:focus, [aria-checked=true] { background: var(--soft); }
button:hover svg, button:focus svg, [aria-checked=true] svg { color: var(--ink); }
[aria-checked=true] { box-shadow: inset 0 0 0 1px var(--field); }
/* In a row of choices the chosen one is filled too: the edge says where the keyboard is. */
[role=menuitemradio]:focus-visible { box-shadow: inset 0 0 0 1px var(--ink); }
@media (prefers-contrast: more) { button:focus { outline: 2px solid var(--ring); outline-offset: -2px; } }
svg { width: 16px; height: 16px; justify-self: center; fill: none; stroke: currentColor; stroke-width: 1.9; stroke-linecap: round; stroke-linejoin: round; color: var(--mute); }
i { display: grid; justify-self: center; }
:root[data-here=yes] .online, :root:not([data-here=yes]) .here { display: none; }
.n { min-width: 18px; padding: 0 5px; border-radius: 9px; background: var(--ring); color: var(--on); font-size: 11px; line-height: 18px; font-weight: 800; text-align: center; }
kbd { padding: 0 4px; font: inherit; font-size: 12px; color: var(--mute); }
hr { margin: 6px 0; border: 0; border-top: 1px solid var(--line); }
/* The way out stays in sight, however low the window is. */
.last { position: sticky; bottom: 0; padding-bottom: 6px; background: var(--card); }
.last hr { margin-top: 0; }
.last::before { content: ''; display: block; height: 6px; }
[hidden] { display: none !important; }
</style>
<main hidden><div class="who"><span class="me" aria-hidden="true"><i class="none">${icon('user')}</i><span class="initials"></span><img alt=""></span><div><b class="name" dir="auto"></b><small class="email" dir="ltr"></small></div></div>
<div role="menu" aria-label="${t.account}">${items}</div></main>
</html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}
