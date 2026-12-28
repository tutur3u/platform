import type { WebContents } from 'electron';
import { isFirstPartyUrl } from './url-policy.ts';
import { DRAG_EDGE } from './window-top.ts';

const FIELD = `input:not([type='checkbox'], [type='radio'], [type='range'], [type='color'], [type='file']), textarea, [contenteditable='true']`;
const BOX = `:is([type='checkbox'], [type='radio']):focus-visible`;
/** Parts that take the focus from a script only, such as an open dialog. */
const BY_SCRIPT = `[tabindex='-1']:not(button, a, [role^='menuitem'], [role='option'], [role='tab'], [role='radio'], [role='treeitem'], [role='gridcell'])`;

const NO_RING = `{ --tw-ring-shadow: 0 0 #0000 !important; --tw-ring-offset-shadow: 0 0 #0000 !important; }`;
/** Filled from edge to edge, so a part keeps its own background, picture and shadow. */
const tint = (share: number) =>
  `{ box-shadow: inset 0 0 0 100vmax color-mix(in srgb, currentColor ${share}%, transparent), var(--tw-shadow, 0 0 #0000) !important; }`;

/**
 * How a page of the website shows the place of the keyboard in this app: a
 * quiet tint over the part itself, as the app's own pages do, and never a ring.
 * In a browser the website keeps its rings. It keeps them here too for somebody
 * who asks the system for more contrast or for colours of their own.
 *
 * The website says how each part looks, so what is here has to be important.
 * Its rings are known by the names of their classes.
 */
export const WEB_FOCUS = `
@media not (prefers-contrast: more) { @media not (forced-colors: active) {
:root :is(:focus, :focus-visible),
:root :is([class*='focus-visible:outline-'], [class*='focus-visible]:outline-'], [class*='focus-within:outline-']):focus-within { outline: none !important; }

:root :is([class*='focus:ring-'], [class*='focus-visible:ring-']):focus,
:root :is([class*='focus-within:ring-'], [class*='has-focus-visible:ring-'], [class*='focus]:ring-'], [class*='focus-visible]:ring-']):focus-within,
:root [class*='focus]:ring-'] :focus,
:root .peer:focus-visible ~ [class*='peer-focus-visible:ring-'],
:root .group:focus-visible [class*='group-focus-visible:ring-'],
:root [class*='data-focus-modality'][class*=']:ring-'],
:root [class*='focus-visible:after:ring-']:focus-visible::after ${NO_RING}

:root :focus-visible:not(${FIELD}, ${BY_SCRIPT}),
:root label:has(${BOX}, [type='file']:focus-visible),
:root .peer.sr-only:focus-visible + label,
:root .peer:focus-visible ~ [class*='peer-focus-visible:ring-'],
:root .group:focus-visible [class*='group-focus-visible:ring-'] ${tint(14)}
/* Filled with a strong colour, so its words are lighter and have to show more. */
:root :is([class~='bg-primary'], [class~='bg-destructive']):focus-visible ${tint(24)}
/* The system draws the box, and a card or a picture covers what is around it. */
:root ${BOX},
:root :focus-visible > [data-slot='card'],
:root :focus-visible > :is(img, picture, [class~='bg-card']):only-child { filter: invert(14%) !important; }

:root :is(${FIELD}):focus { box-shadow: var(--tw-shadow, none) !important; }
:root :is(${FIELD}, [class*='focus:border-'], [class*='focus-visible:border-']):focus:not([aria-invalid='true']),
:root [class*='focus-within:border-']:focus-within { border-color: color-mix(in srgb, currentColor 35%, transparent) !important; }
} }`;

/** Gives each new page of ours what it needs here. Another website is left alone. */
export function styleWebPage(contents: WebContents): void {
  contents.on('dom-ready', () => {
    if (contents.isDestroyed() || !isFirstPartyUrl(contents.getURL())) return;
    // Without it the page only keeps the rings of the website, and no edge.
    contents.insertCSS(`${WEB_FOCUS}\n${DRAG_EDGE}`).catch(() => {});
  });
}
