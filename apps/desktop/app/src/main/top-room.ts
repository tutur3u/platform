import type { WebContents } from 'electron';
import { keepColours } from './theme/live-style.ts';
import { TOP_ROOM, WINDOW_BUTTONS } from './window-top.ts';
import { onTopRoom, topRoomChanged, zoomChanged } from './zoom.ts';

/**
 * How high the top row of the window is: the strip of the sidebar that holds
 * the window buttons, and the bar of the page beside it. One height for both,
 * so that the lines under them meet at every zoom.
 */
let height = TOP_ROOM;

export const topRoom = (): number => height;

/**
 * Fits the row to the pages that stand in it. It grows with the largest zoom
 * and never shrinks, as the window buttons keep their size.
 */
export function fitTopRoom(...pages: (WebContents | null | undefined)[]): void {
  const factors = pages.map((page) =>
    page && !page.isDestroyed() ? page.getZoomFactor() : 1
  );
  const next = Math.round(TOP_ROOM * Math.max(1, ...factors));
  if (next === height) return;
  height = next;
  topRoomChanged();
}

/** Where the window buttons stand, so that they stay in the middle of the row. */
export const windowButtons = () => ({
  x: WINDOW_BUTTONS.x,
  y: WINDOW_BUTTONS.y + Math.round((height - TOP_ROOM) / 2),
});

/** The row and its line in the pixels of a page at its own zoom. */
export const topRoomStyle = (zoom: number): string =>
  `:root { --top-room: ${height / zoom}px; --top-line: ${1.001 / zoom}px; }`;

/** For each page that draws a part of the row. */
export function keepTopRoom(contents: WebContents): void {
  keepColours(
    contents,
    () => topRoomStyle(contents.getZoomFactor()),
    onTopRoom
  );
  // A page may come with the zoom that it had the last time.
  contents.on('dom-ready', zoomChanged);
}
