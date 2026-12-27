import { TOP_ROOM } from './window-top.ts';

/**
 * The look of the app's sidebar. Its colours, font and size come from the
 * theme, under the names that the shared design uses. All lengths are in rem,
 * so the sidebar grows with the text size.
 */
export const BAR_STYLE = `
:root { font-size: var(--text-size); }
* { box-sizing: border-box; }
:root:not([data-library]) nav, :root[data-signed-in=yes] :is(.guest, [data-app=settings]), :root[data-signed-in=no] .member,
:root[data-library=online] .out, :root[data-library=mac] .in,
:root[data-library=online] .here, :root[data-library=mac] .online,
:root[data-folded=yes] .logo, :root[data-folded=no] .logo ~ svg,
:root[data-folded=yes] .more { display: none !important; }
body { margin: 0; height: 100vh; background: var(--side-picture, none) var(--sidebar-background); color: var(--sidebar-foreground); font: 500 .75rem/1rem var(--font), system-ui; user-select: none; -webkit-user-select: none; cursor: default; }
nav { height: 100%; padding: 0 .75rem .75rem; display: flex; flex-direction: column; gap: .5rem; border-right: 1px solid var(--sidebar-border); }
/* The buttons of the window stand here, and it moves the window. With large text its own button stays below the edge of the window. */
.strip { flex: none; display: flex; align-items: center; justify-content: flex-end; min-height: ${TOP_ROOM}px; margin: 0 -.75rem -.5rem; padding: max(0px, 2rem - 35px) .75rem 0; app-region: drag; }
.strip button { app-region: no-drag; }
button { all: unset; flex: none; display: flex; align-items: center; border-radius: .5rem; }
button:hover { background: color-mix(in srgb, var(--sidebar-foreground) 6%, transparent); }
button[aria-current] { background: var(--sidebar-accent); color: var(--sidebar-accent-foreground); }
button:focus-visible { outline: none; background-image: linear-gradient(var(--here), var(--here)); --here: color-mix(in srgb, var(--sidebar-foreground) 14%, transparent); }
@media (prefers-contrast: more), (forced-colors: active) { button:focus-visible { outline: 2px solid var(--sidebar-ring); outline-offset: -2px; } }
svg { flex: none; width: 1.25rem; height: 1.25rem; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; color: var(--side-muted); }
/* The symbols for app lists are definitions, not a row in the sidebar. */
nav > svg[hidden] { display: none; }
button:hover svg, button[aria-current] svg { color: inherit; }
button span { min-width: 0; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
button[aria-busy=true] svg { animation: wait 1s ease-in-out .15s infinite alternate; }
@keyframes wait { to { opacity: .35; } }
@media (prefers-reduced-motion: reduce) { button[aria-busy=true] svg { animation: none; opacity: .5; } }
.library { min-width: 0; height: 2.5rem; gap: .375rem; padding: 0 .5rem; border: 1px solid var(--sidebar-border); font-size: .8125rem; font-weight: 700; }
.library span { flex: 1; }
.library .more { width: .875rem; height: .875rem; }
.fold { justify-content: center; width: 2rem; height: 2rem; }
/* Split one navigation gap around Search so enabling it adds only its height. */
.search { height: 2rem; margin-block: -.25rem; gap: .625rem; padding: 0 .75rem; font-size: .875rem; }
.search kbd { flex: 0 0 2rem; text-align: end; }
.apps { flex: 0 1 auto; min-height: 0; overflow-y: auto; scrollbar-width: none; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: .125rem; }
.apps button { display: grid; justify-items: center; gap: .25rem; padding: .5rem .125rem .375rem; }
.apps svg { height: 1.5rem; }
.pins { display: contents; }
.logo svg { display: block; width: 1.5rem; stroke: none; }
.logo .tile { padding: .3125rem; border-radius: .4375rem; background: var(--sidebar-accent); stroke: currentColor; }
.foot { margin-top: auto; flex: none; display: grid; grid-template-columns: minmax(0, 1fr); gap: .125rem; padding-top: .5rem; border-top: 1px solid var(--sidebar-border); }
.foot button { gap: .625rem; height: 2rem; padding: 0 .75rem; font-size: .875rem; }
/* As high as the way to the sign-in. The number has its room before there is one. */
.member span { flex: 1; }
.face { flex: none; overflow: hidden; display: grid; place-items: center; width: 1.5rem; height: 1.5rem; margin-inline: -.125rem; border-radius: 50%; background: var(--sidebar-accent); color: var(--sidebar-accent-foreground); font-size: .625rem; font-weight: 700; }
.face em { font-style: normal; }
.face svg { width: 1rem; height: 1rem; color: inherit; }
.face img { width: 1.5rem; height: 1.5rem; object-fit: cover; }
.face img:not([src]), .face:has(img[src]) > :not(img) { display: none; }
.face em:empty, .face em:not(:empty) + svg { display: none; }
.member b { flex: none; min-width: 2rem; padding: 0 .375rem; border-radius: .5rem; background: var(--sidebar-accent); color: var(--sidebar-accent-foreground); font-size: .75rem; text-align: center; }
.member b:empty { visibility: hidden; }
kbd { margin-left: auto; font: inherit; font-size: .75rem; color: var(--side-muted); }
:root[data-folded=yes] nav { padding-inline: 1rem; }
:root[data-folded=yes] .strip { justify-content: center; margin: 0 -1rem; padding: ${TOP_ROOM}px 1rem 0; }
:root[data-folded=yes][data-full=yes] .strip { padding-top: .75rem; }
:root[data-folded=yes] .apps { display: flex; flex-direction: column; }
:root[data-folded=yes] .pins { flex: 0 1 auto; min-height: 0; overflow-y: auto; scrollbar-width: none; display: grid; gap: .125rem; scroll-padding-block: 1.5rem; mask: linear-gradient(transparent, #000 var(--above), #000 calc(100% - var(--more)), transparent); animation: more linear both; animation-timeline: scroll(self); }
@property --above { syntax: '<length>'; inherits: false; initial-value: 0px; }
@property --more { syntax: '<length>'; inherits: false; initial-value: 0px; }
/* Fades out at each end for as long as there is more. The padding keeps an app that Tab reaches clear of that. */
@keyframes more { 0%, 90% { --more: 1.5rem; } 10%, 100% { --above: 1.5rem; } }
:root[data-folded=yes] :is(.library, .fold, .search, .apps button, .foot button) { flex: none; display: grid; place-items: center; width: 3rem; height: 2.5rem; padding: 0; }
:root[data-folded=yes] .apps svg { height: 1.25rem; }
:root[data-folded=yes] button span { position: absolute; width: 1px; height: 1px; clip-path: inset(50%); }
:root[data-folded=yes] .member { position: relative; }
:root[data-folded=yes] .member b { position: absolute; top: 0; right: 0; min-width: 1rem; padding: 0 .25rem; border: 1px solid var(--sidebar-background); font-size: .625rem; line-height: .875rem; }
:root[data-folded=yes] kbd { display: none; }
.strip [data-press=auto] { justify-content: center; width: 2rem; height: 2rem; }
.strip [aria-pressed=true] { background: var(--sidebar-accent); }
.grip { position: fixed; inset: 0 0 0 auto; width: 7px; cursor: col-resize; touch-action: none; app-region: no-drag; }
.grip:is(:hover,:focus-visible,:active) { box-shadow: inset -3px 0 var(--sidebar-ring); }
:root[data-folded=yes] :is(.grip, [data-press=auto]) { display: none; }
.hint { position: fixed; z-index: 1; inset-inline: 2px; padding: .25rem; text-align: center; overflow-wrap: anywhere; background: var(--sidebar-foreground); color: var(--sidebar-background); border-radius: .375rem; pointer-events: none; max-height: 45vh; overflow: hidden; }
button:focus-visible { outline: 2px solid var(--sidebar-ring); outline-offset: -2px; }`;
