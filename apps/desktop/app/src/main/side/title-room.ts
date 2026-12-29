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

/**
 * For the app's own pages. A page with a column of its own has the button over
 * that column, whose content begins under the button.
 */
export const pagesTitleRoom = (): string =>
  isNeeded
    ? `:root [data-app-title] { padding-left: ${EXPAND_ROOM}px; }
@media (min-width: 48rem) {
:root [data-sidebar-mode] ~ [data-shell-page] [data-app-title] { padding-left: 1rem; }
:root :is([data-sidebar-rail], [data-sidebar-panel]) { top: 44px; }
}`
    : '';

/** For This Mac. Its top row scrolls in a narrow window, but not under the button. */
export const macTitleRoom = (): string =>
  isNeeded
    ? `:root .top { padding-left: 0; }
:root .top::before { content: ''; position: sticky; left: 0; z-index: 1; flex: none; align-self: stretch; width: ${EXPAND_ROOM - 8}px; margin-block: -8px; background: var(--page); }
@media (max-width: 960px) { :root .top > strong { left: ${EXPAND_ROOM}px; } }`
    : '';
