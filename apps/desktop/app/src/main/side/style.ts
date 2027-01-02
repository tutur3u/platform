/**
 * The look of the sidebar while an app shows its list there. It stands in the
 * sidebar's own page, after `BAR_STYLE`, whose names it shares.
 */
export const SIDE_STYLE = `
:root[data-side=yes]:not([data-picker=yes]) .apps { display: none; }
:root[data-picker=yes] .side { flex: none; }
:root[data-picker=yes] .side > :not(.side-top) { display: none; }
.said { position: absolute; width: 1px; height: 1px; margin: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.side { flex: 1; min-height: 0; display: flex; flex-direction: column; font-size: .875rem; line-height: 1.25rem; }
.side[hidden] { display: none; }
.side svg { width: 1rem; height: 1rem; }
.side button { box-sizing: border-box; min-height: 2rem; gap: .625rem; padding: 0 .625rem; border-radius: .625rem; }
.side-top { flex: none; display: flex; align-items: center; gap: .25rem; padding-bottom: .5rem; margin-bottom: .5rem; border-bottom: 1px solid var(--sidebar-border); }
.side-top [data-press=back] { flex: 1; min-width: 0; }
.side .side-apps { justify-content: center; width: 2rem; padding: 0; }
/* Back leads to the same apps, and the folded sidebar has room for one of the two. */
:root[data-folded=yes] .side button.side-apps { display: none; }
.side-nav:not(:empty) { flex: none; display: grid; grid-template-columns: minmax(0, 1fr); gap: .125rem; padding-bottom: .5rem; margin-bottom: .5rem; border-bottom: 1px solid var(--sidebar-border); }
:root[data-folded=yes] .side-nav { width: 2rem; }
.side:has(.side-nav:not(:empty)) { overflow-y: auto; scrollbar-width: none; }
.side-nav:not(:empty) ~ .side-list { min-height: 3rem; }
.side-do { flex: none; display: grid; grid-template-columns: minmax(0, 1fr); gap: .125rem; }
.side-find { display: flex; align-items: center; gap: .625rem; height: 2rem; padding: 0 .625rem; border-radius: .625rem; }
.side-find:focus-within { background: color-mix(in srgb, var(--sidebar-foreground) 6%, transparent); }
.side-find input { all: unset; flex: 1; min-width: 0; font: inherit; cursor: text; user-select: text; -webkit-user-select: text; }
.side-find input::placeholder { color: inherit; opacity: 1; }
.side-find input:focus::placeholder { color: var(--side-muted); }
.side-find input::-webkit-search-cancel-button { display: none; }
@media (prefers-contrast: more), (forced-colors: active) { .side-find:focus-within { outline: 2px solid var(--sidebar-ring); outline-offset: -2px; } }
/* Only what the app gives scrolls. A row out of sight costs nothing. */
.side-list { flex: 1; min-height: 0; margin: 0 -.75rem; padding: 0 .75rem .5rem; overflow-y: auto; overscroll-behavior: contain; scrollbar-width: none; }
.side-list > * { box-sizing: border-box; width: 100%; margin-top: .125rem; content-visibility: auto; contain-intrinsic-size: auto 2rem; }
.side-list > .side-name { min-height: 1.5rem; margin-top: 1rem; padding: 0 .625rem .25rem; color: var(--side-muted); font-size: .75rem; line-height: 1rem; display: flex; align-items: center; gap: .375rem; }
.side-row > .words { flex: 1; min-width: 0; display: grid; max-width: none; }
.side-row.two { padding-block: .375rem; }
.side-row .words > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.side-row .line { color: var(--side-muted); font-size: .75rem; line-height: 1rem; }
.side-row.new .words > span:first-child { font-weight: 600; }
.side-row > .initials { flex: none; display: grid; place-items: center; width: 1rem; height: 1rem; border-radius: .25rem; background: var(--sidebar-accent); font-size: .5625rem; font-style: normal; font-weight: 700; }
/* A calendar's or a priority's colour. Middle shades, to be seen on light and dark. */
.side-row > .hue { flex: none; box-sizing: border-box; width: 1rem; height: 1rem; border: .25rem solid transparent; border-radius: 50%; background: currentColor padding-box; }
.side-row > .hue[data-colour=blue] { color: #3b82f6; }
.side-row > .hue[data-colour=green] { color: #22a35a; }
.side-row > .hue[data-colour=orange] { color: #e8740c; }
.side-row > .hue[data-colour=purple] { color: #9b5cf0; }
.side-row > .hue[data-colour=red] { color: #e5484d; }
.side-row > .hue[data-colour=gray] { color: #8b8d98; }
@media (forced-colors: active) { .side-row > .hue { forced-color-adjust: none; } }
.side-end { flex: none; display: flex; align-items: center; gap: .375rem; margin-left: auto; color: var(--side-muted); font-size: .75rem; }
.side-end .mark { width: .5rem; height: .5rem; border-radius: 50%; background: currentColor; }
.side-end .mark[data-mark=new] { background: var(--sidebar-primary); }
.side-end .mark[data-mark=busy] { background: none; border: 2px solid currentColor; animation: wait 1s ease-in-out infinite alternate; }
.side-end .mark[data-mark=pinned] { border-radius: 1px; rotate: 45deg; }
.side-end .mark[data-mark=failed] { width: auto; height: auto; background: none; color: inherit; font-weight: 700; }
.side-end .mark[data-mark=failed]::before { content: '!'; }
.side .turn { display: grid; place-items: center; width: 1rem; height: 1.5rem; margin-left: -.25rem; }
.side .turn svg { width: .75rem; height: .75rem; }
.side [aria-expanded=true] .turn svg { rotate: 90deg; }
/* The way to the menu for a mouse. The keyboard has a key for it. */
.side .dots { display: none; flex: none; place-items: center; width: 1.25rem; height: 1.5rem; margin-right: -.25rem; font-style: normal; color: var(--side-muted); }
.side :is(button:hover, button:focus-visible) .dots { display: grid; }
.side :is(button:hover, button:focus-visible):has(.dots) .side-end { display: none; }
.side-note { margin: 0; padding: .5rem .625rem; color: var(--side-muted); font-size: .8125rem; white-space: normal; }
.side-quiet { height: 1.25rem; margin: .375rem .625rem; border-radius: .375rem; background: color-mix(in srgb, var(--sidebar-foreground) 6%, transparent); }
.side button[aria-disabled=true] { opacity: .5; }
:root[data-folded=yes] .side { align-items: center; }
:root[data-folded=yes] .side-top { flex-direction: column; gap: .125rem; }
:root[data-folded=yes] .side button { display: grid; place-items: center; width: 2rem; padding: 0 !important; }
:root[data-folded=yes] .side :is(.side-find, .side-name, .side-note, .side-quiet, .side-end, .dots, .turn, .bare) { display: none; }
:root[data-folded=yes] .side-row > .words { position: absolute; width: 1px; height: 1px; clip-path: inset(50%); }
:root[data-folded=yes] .side-list { width: 3rem; padding-inline: .5rem; margin: 0; }`;
