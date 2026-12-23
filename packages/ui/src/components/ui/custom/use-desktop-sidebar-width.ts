'use client';

import {
  SIDEBAR_EXPANDED_MAX_PX,
  SIDEBAR_EXPANDED_MIN_PX,
} from '@tuturuuu/utils/sidebar-layout-preference';
import { useCallback, useState, useSyncExternalStore } from 'react';

const STORAGE_PREFIX = 'desktop-sidebar-width:';
/** Widths set in this window. They also stand in when storage is blocked. */
const chosen = new Map<string, number | null>();
const listeners = new Set<() => void>();

function clamp(width: number) {
  return Math.round(
    Math.min(SIDEBAR_EXPANDED_MAX_PX, Math.max(SIDEBAR_EXPANDED_MIN_PX, width))
  );
}

function readStored(id: string): number | null {
  try {
    const width = Number(localStorage.getItem(STORAGE_PREFIX + id));
    return Number.isFinite(width) && width > 0 ? clamp(width) : null;
  } catch {
    return null;
  }
}

function read(id: string | undefined): number | null {
  if (!id) return null;
  if (!chosen.has(id)) chosen.set(id, readStored(id));
  return chosen.get(id) ?? null;
}

function write(id: string, width: number | null) {
  chosen.set(id, width);
  try {
    if (width === null) localStorage.removeItem(STORAGE_PREFIX + id);
    else localStorage.setItem(STORAGE_PREFIX + id, String(width));
  } catch {
    // Blocked storage: the width lasts until the page reloads.
  }
  for (const listener of listeners) listener();
}

function subscribe(onChange: () => void) {
  // Another window of the same app changed its width.
  const onStorage = (event: StorageEvent) => {
    if (event.key && !event.key.startsWith(STORAGE_PREFIX)) return;
    chosen.clear();
    onChange();
  };
  listeners.add(onChange);
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener('storage', onStorage);
  };
}

/**
 * The sidebar width that the user chose in the desktop app, in pixels, kept
 * per app on this computer. Null means the app's own default. The website's
 * width does not come from here.
 */
export function useDesktopSidebarWidth(id: string | undefined) {
  const stored = useSyncExternalStore(
    subscribe,
    () => read(id),
    () => null
  );
  // While the edge is dragged the width follows the pointer unsaved.
  const [preview, setPreview] = useState<number | null>(null);

  const save = useCallback(
    (width: number | null) => {
      setPreview(null);
      if (id) write(id, width === null ? null : clamp(width));
    },
    [id]
  );
  const drag = useCallback((width: number) => setPreview(clamp(width)), []);

  return { width: preview ?? stored, drag, save };
}
