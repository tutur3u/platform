/**
 * The window has no bar of its own: its three buttons stand on the page that is
 * at its left edge. That is the sidebar, or the first page and the lock page,
 * which have nothing there.
 */
export const WINDOW_BUTTONS = { x: 14, y: 20 };

/** The strip of the sidebar that they stand in. They don't follow the text size. */
export const TOP_ROOM = 52;

/**
 * Along the top of each page, a thin edge that nobody sees moves the window. It
 * ends above the first controls. Only the page in front counts for the system.
 */
export const DRAG_EDGE = `:root::before { content: ''; position: fixed; inset: 0 0 auto; z-index: 2147483647; height: 8px; app-region: drag; }`;
