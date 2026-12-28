import { useSyncExternalStore } from 'react';
import { preferenceKey, readPreference, writePreference } from '../preferences';

/** expanded: full width. collapsed: an icon rail. hover: an icon rail that opens over the page on hover or focus. */
export type SidebarMode = 'expanded' | 'collapsed' | 'hover';

export interface SidebarLayout {
  mode: SidebarMode;
  /** Width of the open sidebar in CSS pixels. */
  width: number;
}

export const SIDEBAR_MIN = 208;
export const SIDEBAR_MAX = 400;
export const SIDEBAR_DEFAULT = 232;
/**
 * The rail is the open sidebar's icon column and its padding (12 + 8 + 32 + 8 + 12), so icons keep
 * the same horizontal centre when the sidebar collapses.
 */
export const SIDEBAR_RAIL = 72;
const KEY = 'lumen.sidebar';
const MODES: SidebarMode[] = ['expanded', 'collapsed', 'hover'];

export function clampSidebarWidth(width: number) {
  if (!Number.isFinite(width)) return SIDEBAR_DEFAULT;
  return Math.round(Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, width)));
}

/** Reads a stored layout; anything missing or malformed falls back to the default. */
export function parseSidebarLayout(raw: string | null): SidebarLayout {
  const fallback: SidebarLayout = { mode: 'expanded', width: SIDEBAR_DEFAULT };
  if (!raw) return fallback;
  try {
    const value = JSON.parse(raw) as Partial<SidebarLayout> | null;
    if (!value || typeof value !== 'object') return fallback;
    return {
      mode: MODES.includes(value.mode as SidebarMode) ? (value.mode as SidebarMode) : fallback.mode,
      width: typeof value.width === 'number' ? clampSidebarWidth(value.width) : fallback.width,
    };
  } catch {
    return fallback;
  }
}

let current: SidebarLayout | null = null;
/** The rail the button or the shortcut last opened from. Any other change of mode is a new choice and forgets it. */
let rail: SidebarMode = 'collapsed';
const listeners = new Set<() => void>();

function snapshot() {
  current ??= parseSidebarLayout(readPreference(KEY));
  return current;
}

export function setSidebarLayout(next: Partial<SidebarLayout>, persist = true) {
  const base = snapshot();
  const value: SidebarLayout = {
    mode: next.mode && MODES.includes(next.mode) ? next.mode : base.mode,
    width: next.width === undefined ? base.width : clampSidebarWidth(next.width),
  };
  if (value.mode === base.mode && value.width === base.width) return;
  if (value.mode !== base.mode) rail = 'collapsed';
  current = value;
  if (persist) writePreference(KEY, JSON.stringify(value));
  for (const listener of listeners) listener();
}

/** Writes the layout as it stands, after a resize that skipped storage while dragging. */
export function persistSidebarLayout() {
  writePreference(KEY, JSON.stringify(snapshot()));
}

/** One sidebar layout for every page, Chat included, kept across visits. */
export function useSidebarLayout(): SidebarLayout {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    snapshot,
    snapshot
  );
}

/** Keyboard resizing: arrows move 16px, with Shift 64px; Home and End go to the bounds. */
export function sidebarWidthForKey(width: number, key: string, shift: boolean): number | null {
  const step = shift ? 64 : 16;
  if (key === 'ArrowLeft') return clampSidebarWidth(width - step);
  if (key === 'ArrowRight') return clampSidebarWidth(width + step);
  if (key === 'Home') return SIDEBAR_MIN;
  if (key === 'End') return SIDEBAR_MAX;
  return null;
}

/** Dragged this narrow, the sidebar becomes the rail. */
export const SIDEBAR_SNAP = 160;

/** The layout while its edge is dragged by `moved` pixels from where it was. Collapsing keeps the width it had. */
export function sidebarForDrag(start: SidebarLayout, moved: number): SidebarLayout {
  // The panel over the page only changes its width.
  if (start.mode === 'hover') return { mode: 'hover', width: clampSidebarWidth(start.width + moved) };
  const edge = (start.mode === 'expanded' ? start.width : SIDEBAR_RAIL) + moved;
  return edge < SIDEBAR_SNAP ? { mode: 'collapsed', width: start.width } : { mode: 'expanded', width: clampSidebarWidth(edge) };
}

/** What a key does on the sidebar's edge: Enter collapses or expands it, and so do the arrows past its bounds. */
export function sidebarForKey({ mode, width }: SidebarLayout, key: string, shift: boolean): SidebarLayout | null {
  if (mode === 'collapsed') return key === 'Enter' || key === 'ArrowRight' ? { mode: 'expanded', width } : null;
  if (mode === 'expanded' && (key === 'Enter' || (key === 'ArrowLeft' && width === SIDEBAR_MIN))) return { mode: 'collapsed', width };
  const next = sidebarWidthForKey(width, key, shift);
  return next === null ? null : { mode, width: next };
}

/** Between the full sidebar and the rail, as a double click on the edge and the shortcut do. Closing goes back to the rail it opened from. */
export function toggleSidebar() {
  const { mode } = snapshot();
  setSidebarLayout({ mode: mode === 'expanded' ? rail : 'expanded' });
  if (mode !== 'expanded') rail = mode;
}

const RETURN_KEY = preferenceKey('lumen.chatReturn');
const RETURN_DEFAULT = '/explorer';
let returnHref: string | null = null;

/** A route Chat's Back may return to: an in-app path outside Chat. */
export function isReturnTarget(href: unknown): href is string {
  return (
    typeof href === 'string' &&
    href.startsWith('/') &&
    !href.startsWith('//') &&
    href.length <= 2_000 &&
    !/^\/chat(?:[/?#]|$)/.test(href)
  );
}

/** Remembers the latest page outside Chat, for this tab only. */
export function rememberReturn(href: string) {
  if (!isReturnTarget(href)) return;
  returnHref = href;
  try {
    sessionStorage.setItem(RETURN_KEY, href);
  } catch {
    // Kept in memory for this page load.
  }
}

/** Where Chat's Back goes: the last page outside Chat, or Explorer. */
export function chatReturnTarget(): string {
  if (isReturnTarget(returnHref)) return returnHref;
  try {
    const stored = sessionStorage.getItem(RETURN_KEY);
    if (isReturnTarget(stored)) return stored;
  } catch {
    // Storage can be unavailable.
  }
  return RETURN_DEFAULT;
}
