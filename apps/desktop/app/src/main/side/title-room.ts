import type { WebContents } from 'electron';
import { keepColours } from '../theme/live-style.ts';
import { keepTopRoom } from '../top-room.ts';
import { onTopRoom } from '../zoom.ts';
import { EXPAND_ROOM } from './expand-view.ts';

/**
 * Whether the title of the app's own pages leaves room for the button that opens
 * the folded sidebar. The button lies over the page in a view of its own.
 */
let isNeeded = false;
const listeners = new Set<() => void>();

export function setTitleRoom(next: boolean): void {
  if (next === isNeeded) return;
  isNeeded = next;
  for (const run of [...listeners]) run();
}

export function onTitleRoom(run: () => void): () => void {
  listeners.add(run);
  return () => listeners.delete(run);
}

/** For a page with a top bar: the height of the row, and room for the button. */
export function keepTitleRoom(
  contents: WebContents,
  style: (zoom: number) => string
): void {
  keepTopRoom(contents);
  keepColours(
    contents,
    () => style(contents.getZoomFactor()),
    (run) => {
      const stops = [onTitleRoom(run), onTopRoom(run)];
      return () => {
        for (const stop of stops) stop();
      };
    }
  );
}

/** The button keeps its size, so a page that is zoomed out leaves it more. */
const room = (zoom: number) => EXPAND_ROOM / Math.min(1, zoom);

/**
 * For the app's own pages. A page with a column of its own has the button over
 * that column, whose content begins under the button.
 */
export const pagesTitleRoom = (zoom = 1): string =>
  isNeeded
    ? `:root [data-app-title] { padding-left: ${room(zoom)}px; }
@media (min-width: 48rem) {
:root [data-sidebar-mode] ~ [data-shell-page] [data-app-title] { padding-left: 1rem; }
:root :is([data-sidebar-rail], [data-sidebar-panel]) { top: ${44 / Math.min(1, zoom)}px; }
}`
    : '';

/** For This Mac. Its top row scrolls in a narrow window, but not under the button. */
export const macTitleRoom = (zoom = 1): string =>
  isNeeded
    ? `:root .top { padding-left: 0; }
:root .top::before { content: ''; position: sticky; left: 0; z-index: 1; flex: none; align-self: stretch; width: ${room(zoom) - 8}px; margin-block: -8px; background: var(--page); }
@media (max-width: 960px) { :root .top > strong { left: ${room(zoom)}px; } }`
    : '';
