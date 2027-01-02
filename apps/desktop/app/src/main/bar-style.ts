import { TOP_ROOM } from './window-top.ts';

/** See `top-room.ts`. */
const ROOM = `var(--top-room, ${TOP_ROOM}px)`;

/**
 * The look of the app's sidebar. Its colours, font and size come from the
 * theme, under the names that the shared design uses. All lengths are in rem,
 * so the sidebar grows with the text size.
 */
export const BAR_STYLE = `
:root { font-size: var(--text-size); }
* { box-sizing: border-box; }
:root:not([data-library]) nav, :root[data-signed-in=yes] .guest, :root[data-signed-in=no] .member,
:root[data-pins=in] .out, :root[data-pins=out] .in,
:root:not([data-offline=yes]) .offline, :root[data-library=online] .here, :root[data-library=mac] .online,
:root[data-folded=yes] .logo, :root[data-folded=no] .logo ~ svg,
:root[data-folded=yes] .more { display: none !important; }
body { margin: 0; height: 100vh; background: var(--side-picture, none) var(--sidebar-background); color: var(--sidebar-foreground); font: 500 .75rem/1rem var(--font), system-ui; user-select: none; -webkit-user-select: none; cursor: default; }
nav { height: 100%; padding: 0 .75rem .75rem; display: flex; flex-direction: column; gap: .5rem; border-right: 1px solid var(--sidebar-border); }
/* The traffic lights and the drag edge reserve physical pixels at every text size and zoom. */
.strip { flex: none; display: flex; align-items: center; height: ${ROOM}; justify-content: flex-end; margin: 0 -.75rem -.5rem; padding: 0 .75rem 0 80px; app-region: drag; }
.strip button { app-region: no-drag; }
button:enabled:not([aria-disabled=true]) { cursor: var(--control-cursor, pointer); }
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
button[aria-busy=true] :is(svg, img) { animation: wait 1s ease-in-out .15s infinite alternate; }
@keyframes wait { to { opacity: .35; } }
@media (prefers-reduced-motion: reduce) { button[aria-busy=true] :is(svg, img) { animation: none; opacity: .5; } }
.workspace { display: flex; flex: none; align-items: center; gap: .25rem; padding-bottom: .5rem; border-bottom: 1px solid var(--sidebar-border); }
.library { flex: 1; min-width: 0; box-sizing: border-box; max-width: 100%; height: 2.5rem; gap: .375rem; padding: 0 .5rem; font-size: .8125rem; font-weight: 700; }
.library img { flex: none; width: 1.25rem; height: 1.25rem; }
.library .more { width: .875rem; height: .875rem; }
.fold { justify-content: center; width: 32px; height: 32px; }
.fold svg { width: 20px; height: 20px; }
.search { justify-content: center; width: 2rem; height: 2rem; }
:root[data-folded=yes] .workspace { flex-direction: column; }
.search svg { width: 1rem; height: 1rem; }
.apps { flex: 0 1 auto; min-height: 0; overflow-y: auto; scrollbar-width: none; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: .125rem; }
.apps button { display: grid; justify-items: center; gap: .25rem; padding: .5rem .125rem .375rem; }
.apps svg { height: 1.5rem; }
.pins { display: contents; }
.logo svg { display: block; width: 1.5rem; stroke: none; }
.logo .tile { padding: .3125rem; border-radius: .4375rem; background: var(--sidebar-accent); stroke: currentColor; }
.foot { margin-top: auto; flex: none; display: grid; grid-template-columns: minmax(0, 1fr); gap: .125rem; padding-top: .5rem; border-top: 1px solid var(--sidebar-border); }
.foot button { gap: .625rem; height: 2rem; padding: 0 .75rem; font-size: .875rem; }
.foot .offline { background: var(--sidebar-accent); color: var(--sidebar-accent-foreground); }
.offline svg { color: inherit; }
.foot p { margin: 0; padding: .125rem .75rem .25rem; font-size: .75rem; line-height: 1rem; color: var(--side-muted); }
/* As high as the way to the sign-in. The number has its room before there is one. */
.foot { grid-auto-flow: row dense; }
:root:not([data-update=none]) .foot { grid-template-columns: minmax(0, 1fr) auto; }
:root:not([data-update=none]) .foot > * { grid-column: 1 / -1; }
:root:not([data-update=none]) .foot > :is(button.guest, .member) { grid-column: 1; }
:root:not([data-update=none]) .foot .up { display: grid; grid-column: 2; place-content: center; place-items: center; width: 2rem; height: 2rem; align-self: center; justify-self: center; padding: 0; border-radius: 9999px; }
/* Nothing to update: gone, above every rule for the buttons of the foot. */
:root:is(:not([data-update]), [data-update=none]) .foot .up { display: none; }
.up > * { grid-area: 1 / 1; }
.up > svg:first-child { width: 1.75rem; height: 1.75rem; transform: rotate(-90deg); fill: none; stroke: var(--sidebar-border); stroke-width: 3; }
.up .ring { stroke: var(--sidebar-foreground); stroke-linecap: round; stroke-dasharray: var(--share, 25) 100; }
.up > svg:nth-child(n + 2) { width: .875rem; height: .875rem; }
.up > svg:nth-child(3), :root[data-update=failed] .up > svg:nth-child(2) { display: none; }
:root[data-update=failed] .up > svg:nth-child(3) { display: block; color: var(--sidebar-foreground); }
:root[data-update=failed] .up .ring { display: none; }
:root[data-update=busy] .up > svg:first-child { animation: up-turn 1.2s linear infinite; animation-play-state: var(--turn, paused); }
@keyframes up-turn { from { transform: rotate(-90deg); } to { transform: rotate(270deg); } }
@media (prefers-reduced-motion: reduce) { .up > svg:first-child { animation: none !important; } }
.member span { flex: 1; }
.face { flex: none; overflow: hidden; display: grid; place-items: center; width: 1.5rem; height: 1.5rem; margin-inline: -.125rem; border-radius: 50%; background: var(--sidebar-accent); color: var(--sidebar-accent-foreground); font-size: .625rem; font-weight: 700; }
.face em { font-style: normal; }
.face svg { width: 1rem; height: 1rem; color: inherit; }
.face img { width: 1.5rem; height: 1.5rem; object-fit: cover; }
.face img:not([src]), .face:has(img[src]) > :not(img) { display: none; }
.face em:empty, .face em:not(:empty) + svg { display: none; }
.member b { flex: none; min-width: 2rem; padding: 0 .375rem; border-radius: .5rem; background: var(--sidebar-accent); color: var(--sidebar-accent-foreground); font-size: .75rem; text-align: center; }
.member b:empty { visibility: hidden; }
:root[data-folded=yes] nav { padding-inline: 4px; border-right-color: transparent; }
:root[data-folded=yes] nav::after { content: ''; position: fixed; inset: ${ROOM} 0 0 auto; border-right: 1px solid var(--sidebar-border); pointer-events: none; }
:root[data-folded=yes] .strip::before { content: ''; position: fixed; inset: 0 0 auto; height: ${ROOM}; background: var(--background); box-shadow: inset 0 calc(-1 * var(--top-line, 1px)) var(--border); pointer-events: none; }
/* The recovery button sits below the Mac controls if the title view fails. */
:root[data-folded=yes] .strip { margin-inline: -4px; justify-content: center; padding: 0; }
:root[data-folded=yes]:not([data-outside=yes]) .strip { height: calc(${ROOM} + 40px); padding-top: ${ROOM}; }
/* Only the visible control belongs in keyboard and accessibility navigation. */
:root[data-folded=yes][data-outside=yes] .fold { visibility: hidden; pointer-events: none; }
:root[data-folded=yes] .search svg { width: 1.25rem; height: 1.25rem; }
:root[data-folded=yes] .library { flex: none; width: min(3rem, 56px); padding: 0; justify-content: center; }
:root[data-folded=yes] .foot { justify-items: center; }
:root[data-folded=yes] .apps { display: flex; flex-direction: column; align-items: center; }
:root[data-folded=yes] .pins { flex: 0 1 auto; min-height: 0; overflow-y: auto; scrollbar-width: none; display: grid; gap: .125rem; scroll-padding-block: 1.5rem; mask: linear-gradient(transparent, #000 var(--above), #000 calc(100% - var(--more)), transparent); animation: more linear both; animation-timeline: scroll(self); }
@property --above { syntax: '<length>'; inherits: false; initial-value: 0px; }
@property --more { syntax: '<length>'; inherits: false; initial-value: 0px; }
/* Fades out at each end for as long as there is more. The padding keeps an app that Tab reaches clear of that. */
@keyframes more { 0%, 90% { --more: 1.5rem; } 10%, 100% { --above: 1.5rem; } }
:root[data-folded=yes] :is(.apps button, .foot button) { flex: none; display: grid; place-items: center; width: min(3rem, 56px); height: 2.5rem; padding: 0; }
:root[data-folded=yes] .apps svg { height: 1.25rem; }
:root[data-folded=yes] button span { position: absolute; width: 1px; height: 1px; clip-path: inset(50%); }
:root[data-folded=yes] .foot p { position: absolute; width: 1px; height: 1px; clip-path: inset(50%); }
:root[data-folded=yes]:not([data-update=none]) .foot { grid-template-columns: minmax(0, 1fr); }
:root[data-folded=yes]:not([data-update=none]) .foot > * { grid-column: 1; }
:root[data-folded=yes] .member { position: relative; }
:root[data-folded=yes] .member b { position: absolute; top: 0; right: 0; min-width: 1rem; padding: 0 .25rem; border: 1px solid var(--sidebar-background); font-size: .625rem; line-height: .875rem; }

.grip { position: fixed; inset: 0 0 0 auto; width: 7px; cursor: col-resize; touch-action: none; app-region: no-drag; }
.grip:is(:hover,:focus-visible,:active) { box-shadow: inset -3px 0 var(--sidebar-ring); }
:root[data-folded=yes] .grip { display: none; }
button:focus-visible { outline: 2px solid var(--sidebar-ring); outline-offset: -2px; }`;
